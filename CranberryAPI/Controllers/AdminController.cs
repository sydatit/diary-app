using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using System.Net.Mail;
using CranberryAPI.Auth;
using CranberryAPI.Models;
using CranberryAPI.Services;
using CranberryAPI.Wrappers;

namespace CranberryAPI.Controllers;

/// <summary>
/// Admin-only endpoints. Nothing here may ever return what a user wrote in their journal:
/// admins manage accounts, they do not read diaries.
/// </summary>
[Route("api/admin")]
[ApiController]
[Authorize(Policy = Policies.Admin)]
public class AdminController : ControllerBase
{
  public const int DefaultPageSize = 20;
  public const int MaxPageSize = 100;

  private readonly CranberryAPIContext _db;
  private readonly UserManager<ApplicationUser> _userManager;

  private readonly IConfiguration _configuration;
  private readonly IVerificationService _verification;
  private readonly IPasswordResetService _passwordReset;
  private readonly ILogger<AdminController> _logger;

  public AdminController(
    CranberryAPIContext db,
    UserManager<ApplicationUser> userManager,
    IConfiguration configuration,
    IVerificationService verification,
    IPasswordResetService passwordReset,
    ILogger<AdminController> logger)
  {
    _db = db;
    _userManager = userManager;
    _configuration = configuration;
    _verification = verification;
    _passwordReset = passwordReset;
    _logger = logger;
  }

  private string CurrentUserId => User.FindFirst("userId")?.Value;

  // GET: api/admin/status
  // Lets the web app (and the tests) check that the caller is let into the admin area.
  [HttpGet("status")]
  public IActionResult Status() => Ok(new { status = "ok" });

  // GET: api/admin/users?search=&page=1&pageSize=20
  // Newest accounts first. `search` matches part of the user name or the email.
  [HttpGet("users")]
  public async Task<ActionResult> ListUsers([FromQuery] string search = null, [FromQuery] int page = 1, [FromQuery] int pageSize = DefaultPageSize)
  {
    page = Math.Max(1, page);
    pageSize = Math.Clamp(pageSize, 1, MaxPageSize);

    IQueryable<ApplicationUser> query = _db.Users.AsNoTracking();
    string term = search?.Trim().ToUpperInvariant();
    if (!string.IsNullOrEmpty(term))
    {
      // Only ever the name and the email: journal text is not searchable from here.
      query = query.Where(u => u.NormalizedUserName.Contains(term) || u.NormalizedEmail.Contains(term));
    }

    int total = await query.CountAsync();

    // Accounts older than CreatedAt (null) go last; the email makes the order stable.
    var users = await query
      .OrderBy(u => u.CreatedAt == null)
      .ThenByDescending(u => u.CreatedAt)
      .ThenBy(u => u.NormalizedEmail)
      .Skip((page - 1) * pageSize)
      .Take(pageSize)
      .Select(u => new { u.Id, u.UserName, u.Email, u.EmailConfirmed, u.CreatedAt, u.LastActiveAt, u.DisabledAt })
      .ToListAsync();

    List<string> ids = users.Select(u => u.Id).ToList();

    // Per user: how many entries, and the date of the newest. The entries themselves are never loaded.
    var journals = await _db.Journals
      .Where(j => ids.Contains(j.UserId))
      .GroupBy(j => j.UserId)
      .Select(g => new { UserId = g.Key, Count = g.Count(), Last = g.Max(j => j.Date) })
      .ToDictionaryAsync(g => g.UserId);

    string adminRoleId = await _db.Roles.Where(r => r.Name == Roles.Admin).Select(r => r.Id).FirstOrDefaultAsync();
    HashSet<string> admins = adminRoleId == null
      ? new HashSet<string>()
      : (await _db.UserRoles.Where(ur => ur.RoleId == adminRoleId && ids.Contains(ur.UserId)).Select(ur => ur.UserId).ToListAsync()).ToHashSet();

    int waitDays = AdminSettings.DeleteAfterLockedDays(_configuration);
    var items = users.Select(u => new AdminUserDto
    {
      UserId = u.Id,
      UserName = u.UserName,
      Email = u.Email,
      EmailConfirmed = u.EmailConfirmed,
      IsAdmin = admins.Contains(u.Id),
      CreatedAt = Utc(u.CreatedAt),
      LastActiveAt = Utc(u.LastActiveAt),
      DisabledAt = Utc(u.DisabledAt),
      DeletableAt = Utc(u.DisabledAt?.AddDays(waitDays)),
      EntryCount = journals.TryGetValue(u.Id, out var j) ? j.Count : 0,
      LastEntryDate = journals.TryGetValue(u.Id, out var last) ? last.Last : null,
    }).ToList();

    return Ok(new Response<AdminUserPage>
    {
      Status = "Success",
      Message = "Users retrieved successfully.",
      Data = new AdminUserPage { Items = items, Total = total, Page = page, PageSize = pageSize }
    });
  }

  // POST: api/admin/users/{id}/lock
  // The account can no longer sign in, and every token it holds stops working at once.
  // Nobody locks themself: with the "admins only" rule above, that also means the last working admin
  // can never be locked (whoever asks is a working admin, and is not the target).
  [HttpPost("users/{id}/lock")]
  public async Task<IActionResult> LockUser(string id)
  {
    ApplicationUser user = await _userManager.FindByIdAsync(id);
    if (user == null) return UserNotFound();
    if (user.Id == CurrentUserId)
    {
      return BadRequest(new { status = "Error", code = "CannotLockSelf", message = "You cannot lock your own account." });
    }

    // Already locked: keep the day it was locked on. The wait before deletion counts from that day,
    // and asking twice must not start it again.
    if (user.DisabledAt == null)
    {
      user.DisabledAt = DateTime.UtcNow;
      await LogAsync(AdminActions.LockUser, user);
      // Saves the user (the lock included) with a new stamp, which is what revokes the tokens.
      IdentityResult result = await _userManager.UpdateSecurityStampAsync(user);
      if (!result.Succeeded) return BadRequest(result.Errors);
    }

    return Ok(new { status = "Success", message = "Account locked.", disabledAt = Utc(user.DisabledAt) });
  }

  // POST: api/admin/users/{id}/unlock
  // The account can sign in again. Tokens from before the lock stay dead.
  [HttpPost("users/{id}/unlock")]
  public async Task<IActionResult> UnlockUser(string id)
  {
    ApplicationUser user = await _userManager.FindByIdAsync(id);
    if (user == null) return UserNotFound();

    if (user.DisabledAt != null)
    {
      user.DisabledAt = null;
      await LogAsync(AdminActions.UnlockUser, user);
      IdentityResult result = await _userManager.UpdateAsync(user);
      if (!result.Succeeded) return BadRequest(result.Errors);
    }

    return Ok(new { status = "Success", message = "Account unlocked." });
  }

  // POST: api/admin/users/{id}/signout
  // Signs the account out on every device: all its tokens stop working. It can sign in again.
  [HttpPost("users/{id}/signout")]
  public async Task<IActionResult> SignOutUser(string id)
  {
    ApplicationUser user = await _userManager.FindByIdAsync(id);
    if (user == null) return UserNotFound();

    await LogAsync(AdminActions.SignOutUser, user);
    IdentityResult result = await _userManager.UpdateSecurityStampAsync(user);
    if (!result.Succeeded) return BadRequest(result.Errors);

    return Ok(new { status = "Success", message = "Signed out on every device." });
  }

  // POST: api/admin/users/{id}/delete   { "email": "<the account's email, typed again>" }
  // Deletes the account with its journal and sleep logs, for good. Only an account that has been locked
  // for the whole waiting period (Admin__DeleteAfterLockedDays, 30 by default) without a break:
  // unlocking clears the lock day, so locking again starts the wait over.
  // Nobody deletes themself, so the admin who asks always remains: the last admin cannot be deleted.
  [HttpPost("users/{id}/delete")]
  public async Task<IActionResult> DeleteUser(string id, [FromBody] AdminDeleteUserDto dto)
  {
    ApplicationUser user = await _userManager.FindByIdAsync(id);
    if (user == null) return UserNotFound();
    if (user.Id == CurrentUserId)
    {
      return BadRequest(new { status = "Error", code = "CannotDeleteSelf", message = "You cannot delete your own account from here." });
    }
    if (user.DisabledAt == null)
    {
      return Conflict(new { status = "Error", code = "NotLocked", message = "Lock the account first. It can be deleted once it has stayed locked long enough." });
    }

    int waitDays = AdminSettings.DeleteAfterLockedDays(_configuration);
    DateTime deletableAt = DateTime.SpecifyKind(user.DisabledAt.Value, DateTimeKind.Utc).AddDays(waitDays);
    if (DateTime.UtcNow < deletableAt)
    {
      return Conflict(new
      {
        status = "Error",
        code = "LockedTooRecently",
        message = $"An account can be deleted only after it has been locked for {waitDays} days.",
        deletableAt,
        waitDays
      });
    }
    if (!string.Equals(dto.Email?.Trim(), user.Email, StringComparison.OrdinalIgnoreCase))
    {
      return BadRequest(new { status = "Error", code = "EmailMismatch", message = "That is not this account's email." });
    }

    await LogAsync(AdminActions.DeleteUser, user);
    IdentityResult result = await AccountRemover.DeleteAsync(_db, _userManager, user);
    return result.Succeeded ? NoContent() : BadRequest(result.Errors);
  }

  // POST: api/admin/users/{id}/send-password-reset
  // Emails the account a code for choosing a new password: the same email and the same code as
  // "forgot password" on the sign-in screen. The admin never sets a password and never sees the code:
  // it goes to the account's inbox and nowhere else, and nothing about it is in the answer.
  [HttpPost("users/{id}/send-password-reset")]
  public async Task<IActionResult> SendPasswordReset(string id)
  {
    ApplicationUser user = await _userManager.FindByIdAsync(id);
    if (user == null) return UserNotFound();
    if (user.DisabledAt != null)
    {
      return Conflict(new { status = "Error", code = "AccountLocked", message = "This account is locked. Unlock it before sending a password reset." });
    }

    int wait = _passwordReset.CooldownRemaining(user);
    if (wait > 0) return TooSoon(wait);

    await LogAsync(AdminActions.SendPasswordReset, user);
    return await SendAsync(() => _passwordReset.IssueCodeAsync(user), user, "Password reset email sent.");
  }

  // POST: api/admin/users/{id}/resend-verification
  // For an account that registered and never verified its email: sends the verification code again.
  // As above, the code is only in the email.
  [HttpPost("users/{id}/resend-verification")]
  public async Task<IActionResult> ResendVerification(string id)
  {
    ApplicationUser user = await _userManager.FindByIdAsync(id);
    if (user == null) return UserNotFound();
    if (user.EmailConfirmed)
    {
      return Conflict(new { status = "Error", code = "AlreadyVerified", message = "This email is already verified." });
    }

    int wait = _verification.CooldownRemaining(user);
    if (wait > 0) return TooSoon(wait);

    await LogAsync(AdminActions.ResendVerification, user);
    return await SendAsync(() => _verification.IssueCodeAsync(user), user, "Verification code sent.");
  }

  private ObjectResult TooSoon(int wait) =>
    StatusCode(429, new { status = "Error", code = "TooSoon", message = $"A code was sent a moment ago. Please wait {wait}s before sending another.", retryAfter = wait });

  /// <summary>Issues the code (which saves it together with the log line) and emails it.</summary>
  private async Task<IActionResult> SendAsync(Func<Task> issue, ApplicationUser user, string done)
  {
    try
    {
      await issue();
    }
    catch (Exception ex) when (ex is SmtpException || ex is InvalidOperationException)
    {
      _logger.LogError(ex, "Admin action: failed to send an email to {Email}", user.Email);
      return StatusCode(502, new { status = "Error", code = "EmailNotSent", message = "The email could not be sent. Please try again in a moment." });
    }
    return Ok(new { status = "Success", message = done });
  }

  // GET: api/admin/audit?page=1&pageSize=20
  // What admins did, newest first.
  [HttpGet("audit")]
  public async Task<ActionResult> ListAudit([FromQuery] int page = 1, [FromQuery] int pageSize = DefaultPageSize)
  {
    page = Math.Max(1, page);
    pageSize = Math.Clamp(pageSize, 1, MaxPageSize);

    int total = await _db.AdminAuditLogs.CountAsync();
    var rows = await _db.AdminAuditLogs.AsNoTracking()
      .OrderByDescending(a => a.At)
      .ThenByDescending(a => a.AdminAuditLogId)
      .Skip((page - 1) * pageSize)
      .Take(pageSize)
      .ToListAsync();

    var items = rows.Select(a => new AdminAuditDto
    {
      Id = a.AdminAuditLogId,
      At = DateTime.SpecifyKind(a.At, DateTimeKind.Utc),
      Action = a.Action,
      ActorEmail = a.ActorEmail,
      TargetEmail = a.TargetEmail,
    }).ToList();

    return Ok(new Response<AdminAuditPage>
    {
      Status = "Success",
      Message = "Admin log retrieved successfully.",
      Data = new AdminAuditPage { Items = items, Total = total, Page = page, PageSize = pageSize }
    });
  }

  /// <summary>
  /// Puts a line in the admin log. It is only added here: it is written by the same save as the change
  /// it describes, so there is never a change without its line nor a line without its change.
  /// </summary>
  private async Task LogAsync(string action, ApplicationUser target)
  {
    ApplicationUser actor = await _userManager.FindByIdAsync(CurrentUserId);
    _db.AdminAuditLogs.Add(new AdminAuditLog
    {
      At = DateTime.UtcNow,
      Action = action,
      ActorId = actor?.Id ?? CurrentUserId,
      ActorEmail = actor?.Email,
      TargetId = target.Id,
      TargetEmail = target.Email,
    });
  }

  private NotFoundObjectResult UserNotFound() =>
    NotFound(new { status = "Error", code = "UserNotFound", message = "There is no such account." });

  // The database hands times back without a zone; they are stored as UTC, so say so in the JSON ("...Z").
  private static DateTime? Utc(DateTime? value) => value.HasValue ? DateTime.SpecifyKind(value.Value, DateTimeKind.Utc) : null;
}
