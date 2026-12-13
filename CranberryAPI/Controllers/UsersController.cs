using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using System.IdentityModel.Tokens.Jwt;
using System.Net.Mail;
using System.Security.Claims;
using System.Text;
using CranberryAPI.Auth;
using CranberryAPI.Models;
using CranberryAPI.Services;
using CranberryAPI.Wrappers;

namespace CranberryAPI.Controllers;

[Route("api/[controller]")]
[ApiController]
public class UsersController : ControllerBase
{
  private readonly CranberryAPIContext _db;
  private readonly UserManager<ApplicationUser> _userManager;
  private readonly IVerificationService _verification;
  private readonly IPasswordResetService _passwordReset;
  private readonly IConfiguration _configuration;
  private readonly ILogger<UsersController> _logger;

  public UsersController(
    CranberryAPIContext db,
    UserManager<ApplicationUser> userManager,
    IVerificationService verification,
    IPasswordResetService passwordReset,
    IConfiguration configuration,
    ILogger<UsersController> logger)
  {
    _db = db;
    _userManager = userManager;
    _verification = verification;
    _passwordReset = passwordReset;
    _configuration = configuration;
    _logger = logger;
  }

  private string CurrentUserId => User.FindFirst("userId")?.Value;

  public const string SecurityStampClaim = "stamp";

  // ## # # # # # # # # # # # # # # ##
  // # USER AUTHENTICATION ENDPOINTS #
  // ## # # # # # # # # # # # # # # ##

  // POST: api/users/register
  // Creates an inactive account and emails a 6-digit verification code.
  // Re-registering an email that was never verified updates that pending account and sends a new code.
  [HttpPost("register")]
  public async Task<IActionResult> Register([FromBody] RegisterDto dto)
  {
    string email = dto.Email.Trim();
    ApplicationUser user = await _userManager.FindByEmailAsync(email);

    if (user != null && user.EmailConfirmed)
    {
      return BadRequest(new { status = "Error", message = "Email is already registered." });
    }

    if (user != null)
    {
      int wait = _verification.CooldownRemaining(user);
      if (wait > 0)
      {
        return StatusCode(429, new { status = "Error", message = $"Please wait {wait}s before requesting a new code.", retryAfter = wait });
      }

      // Pending account. Never change its password here: the code goes to the owner's inbox, so whoever
      // re-registered with a new password would get the account once the owner verifies.
      // Only the person who knows the original password may update the details and get a new code.
      if (!await _userManager.CheckPasswordAsync(user, dto.Password))
      {
        return BadRequest(new
        {
          status = "Error",
          code = "PendingVerification",
          message = "This email is waiting for verification. Check your inbox, or register again with the password you used before."
        });
      }

      IdentityResult nameResult = await _userManager.SetUserNameAsync(user, dto.UserName.Trim());
      if (!nameResult.Succeeded) return BadRequest(nameResult.Errors);

      ApplyHabits(user, dto.DetoxStartDate, dto.BaselinePickups, dto.DailyPickupGoal);
      await _userManager.UpdateAsync(user);
    }
    else
    {
      user = new ApplicationUser
      {
        Email = email,
        UserName = dto.UserName.Trim(),
        EmailConfirmed = false,
        CreatedAt = DateTime.UtcNow,
      };
      ApplyHabits(user, dto.DetoxStartDate, dto.BaselinePickups, dto.DailyPickupGoal);

      IdentityResult result = await _userManager.CreateAsync(user, dto.Password);
      if (!result.Succeeded) return BadRequest(result.Errors);
    }

    IActionResult sendError = await TrySendCode(user);
    if (sendError != null) return sendError;

    return Ok(new { status = "Success", message = $"We sent a verification code to {email}.", email });
  }

  // POST: api/users/verify-email
  [HttpPost("verify-email")]
  public async Task<IActionResult> VerifyEmail([FromBody] VerifyEmailDto dto)
  {
    ApplicationUser user = await _userManager.FindByEmailAsync(dto.Email.Trim());
    if (user == null)
    {
      return BadRequest(new { status = "Error", code = "Invalid", message = "That code isn't right. Please check and try again." });
    }

    VerifyResult result = await _verification.VerifyAsync(user, dto.Code);
    switch (result)
    {
      case VerifyResult.Success:
        // The email is verified either way, but a locked account gets no token.
        if (user.DisabledAt != null) return AccountDisabled();
        return Ok(new { status = "Success", message = "Email verified.", token = await CreateTokenAsync(user), userId = user.Id });
      case VerifyResult.AlreadyVerified:
        // Never hand out a token here: the code was not checked.
        return BadRequest(new { status = "Error", code = "AlreadyVerified", message = "This email is already verified. Please sign in." });
      case VerifyResult.Expired:
        return BadRequest(new { status = "Error", code = "Expired", message = "This code has expired. Request a new one." });
      case VerifyResult.TooManyAttempts:
        return BadRequest(new { status = "Error", code = "TooManyAttempts", message = "Too many incorrect attempts. Request a new code." });
      default:
        return BadRequest(new { status = "Error", code = "Invalid", message = "That code isn't right. Please check and try again." });
    }
  }

  // POST: api/users/resend-code
  [HttpPost("resend-code")]
  public async Task<IActionResult> ResendCode([FromBody] ResendCodeDto dto)
  {
    var ok = new { status = "Success", message = "If that email is waiting for verification, a new code is on its way." };
    ApplicationUser user = await _userManager.FindByEmailAsync(dto.Email.Trim());
    if (user == null || user.EmailConfirmed) return Ok(ok);

    int wait = _verification.CooldownRemaining(user);
    if (wait > 0)
    {
      return StatusCode(429, new { status = "Error", message = $"Please wait {wait}s before requesting a new code.", retryAfter = wait });
    }

    IActionResult sendError = await TrySendCode(user);
    return sendError ?? Ok(ok);
  }

  // POST: api/users/signin
  [HttpPost("signin")]
  public async Task<IActionResult> SignIn(SignInDto userInfo)
  {
    ApplicationUser user = await _userManager.FindByEmailAsync(userInfo.Email.Trim());

    // Too many wrong passwords: refuse for a while, even the right one (Identity lockout: 5 tries, 5 minutes).
    if (user != null && await _userManager.IsLockedOutAsync(user))
    {
      return LockedOut(user);
    }

    if (user != null && !await _userManager.CheckPasswordAsync(user, userInfo.Password))
    {
      await _userManager.AccessFailedAsync(user);
      if (await _userManager.IsLockedOutAsync(user)) return LockedOut(user);
      user = null;
    }

    if (user != null)
    {
      await _userManager.ResetAccessFailedCountAsync(user);

      if (!user.EmailConfirmed)
      {
        return StatusCode(403, new
        {
          status = "Error",
          code = "EmailNotConfirmed",
          message = "Please verify your email before signing in.",
          email = user.Email
        });
      }

      // Said only to someone who gave the right password, so it tells a stranger nothing about the account.
      if (user.DisabledAt != null) return AccountDisabled();

      return Ok(new { status = "Success", message = $"{userInfo.Email} signed in.", token = await CreateTokenAsync(user), userId = user.Id });
    }

    return BadRequest(new { status = "Error", message = "Unable to sign in." });
  }

  // POST: api/users/signout-all
  // Revokes every token issued to this user, on all devices (including this one).
  [HttpPost("signout-all")]
  [Authorize]
  public async Task<IActionResult> SignOutEverywhere()
  {
    ApplicationUser user = await _userManager.FindByIdAsync(CurrentUserId);
    if (user == null) return NotFound();

    IdentityResult result = await _userManager.UpdateSecurityStampAsync(user);
    return result.Succeeded ? NoContent() : BadRequest(result.Errors);
  }

  // POST: api/users/change-password
  // Needs the current password. Every other session is signed out; this one gets a fresh token back.
  [HttpPost("change-password")]
  [Authorize]
  public async Task<IActionResult> ChangePassword([FromBody] ChangePasswordDto dto)
  {
    ApplicationUser user = await _userManager.FindByIdAsync(CurrentUserId);
    if (user == null) return NotFound();

    if (!await _userManager.CheckPasswordAsync(user, dto.CurrentPassword))
    {
      return BadRequest(new { status = "Error", code = "WrongPassword", message = "The current password is not right." });
    }
    if (dto.NewPassword == dto.CurrentPassword)
    {
      return BadRequest(new { status = "Error", code = "SamePassword", message = "The new password must be different from the current one." });
    }

    // Checks the new password against the password rules, and changes the security stamp (revoking all tokens).
    IdentityResult result = await _userManager.ChangePasswordAsync(user, dto.CurrentPassword, dto.NewPassword);
    if (!result.Succeeded) return BadRequest(result.Errors);

    if (user.MustChangePassword)
    {
      user.MustChangePassword = false;
      IdentityResult saved = await _userManager.UpdateAsync(user);
      if (!saved.Succeeded) return BadRequest(saved.Errors);
    }

    return Ok(new { status = "Success", message = "Password changed.", token = await CreateTokenAsync(user), userId = user.Id });
  }

  // POST: api/users/forgot-password   { "email": "..." }
  // Emails a 6-digit code for choosing a new password. The answer is the same whatever the email:
  // no account, a locked account, a code sent a moment ago, an email that could not be sent. A stranger
  // must not learn from here whether an address has an account.
  [HttpPost("forgot-password")]
  public async Task<IActionResult> ForgotPassword([FromBody] ForgotPasswordDto dto)
  {
    var ok = new { status = "Success", message = "If that email has an account, a code to reset the password is on its way." };

    ApplicationUser user = await _userManager.FindByEmailAsync(dto.Email.Trim());
    // A locked account stays locked: no new password, so no code either.
    if (user == null || user.DisabledAt != null) return Ok(ok);
    // Asked again too soon: the code already sent stays the good one.
    if (_passwordReset.CooldownRemaining(user) > 0) return Ok(ok);

    try
    {
      await _passwordReset.IssueCodeAsync(user);
    }
    catch (Exception ex) when (ex is SmtpException || ex is InvalidOperationException)
    {
      _logger.LogError(ex, "Failed to send a password reset code to {Email}", user.Email);
    }
    return Ok(ok);
  }

  // POST: api/users/reset-password   { "email": "...", "code": "123456", "newPassword": "..." }
  // Sets the new password and signs the account out everywhere. No token comes back: the user signs in
  // with the new password. Every refusal about the code is the same "InvalidOrExpired", for the same
  // reason as above.
  [HttpPost("reset-password")]
  public async Task<IActionResult> ResetPassword([FromBody] ResetPasswordDto dto)
  {
    ApplicationUser user = await _userManager.FindByEmailAsync(dto.Email.Trim());

    // The password rules first, the same way whether or not there is an account: a password that is
    // too weak says nothing about the email, and does not use up one of the tries at the code.
    var errors = new List<IdentityError>();
    foreach (IPasswordValidator<ApplicationUser> validator in _userManager.PasswordValidators)
    {
      IdentityResult check = await validator.ValidateAsync(_userManager, user ?? new ApplicationUser(), dto.NewPassword);
      if (!check.Succeeded) errors.AddRange(check.Errors);
    }
    if (errors.Count > 0) return BadRequest(errors);

    if (user == null || !await _passwordReset.ResetAsync(user, dto.Code, dto.NewPassword))
    {
      return BadRequest(new
      {
        status = "Error",
        code = "InvalidOrExpired",
        message = "That code isn't right or has expired. Request a new one and try again."
      });
    }

    return Ok(new { status = "Success", message = "Password changed. Sign in with the new password." });
  }

  private IActionResult AccountDisabled() =>
    StatusCode(403, new { status = "Error", code = "AccountDisabled", message = "This account has been locked. Please contact the administrator." });

  private IActionResult LockedOut(ApplicationUser user)
  {
    int retryAfter = user.LockoutEnd.HasValue
      ? Math.Max(1, (int)Math.Ceiling((user.LockoutEnd.Value - DateTimeOffset.UtcNow).TotalSeconds))
      : 60;
    return StatusCode(429, new
    {
      status = "Error",
      code = "LockedOut",
      message = "Too many failed sign-in attempts. Please try again later.",
      retryAfter
    });
  }

  private async Task<IActionResult> TrySendCode(ApplicationUser user)
  {
    try
    {
      await _verification.IssueCodeAsync(user);
      return null;
    }
    catch (Exception ex) when (ex is SmtpException || ex is InvalidOperationException)
    {
      _logger.LogError(ex, "Failed to send verification code to {Email}", user.Email);
      return StatusCode(502, new { status = "Error", message = "We couldn't send the verification email. Please try again in a moment." });
    }
  }

  private static void ApplyHabits(ApplicationUser user, string startDate, int? baseline, int? goal)
  {
    if (!string.IsNullOrWhiteSpace(startDate)) user.DetoxStartDate = startDate;
    if (baseline.HasValue && baseline.Value > 0) user.BaselinePickups = baseline.Value;
    if (goal.HasValue && goal.Value > 0) user.DailyPickupGoal = goal.Value;
  }

  // Generate a user's Token
  private async Task<string> CreateTokenAsync(ApplicationUser user)
  {
    // The stamp ties the token to the user's current sessions; changing it revokes every token.
    if (string.IsNullOrEmpty(user.SecurityStamp)) await _userManager.UpdateSecurityStampAsync(user);

    List<Claim> authClaims = new List<Claim>
    {
      new Claim("userId", user.Id),
      new Claim("userName", user.UserName),
      new Claim(SecurityStampClaim, user.SecurityStamp)
    };

    SymmetricSecurityKey authSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(_configuration["JWT:Secret"]));

    // How long a sign-in lasts; override with JWT__ExpiryDays. Defaults to 30 days.
    double expiryDays = double.TryParse(_configuration["JWT:ExpiryDays"], out var d) && d > 0 ? d : 30;

    JwtSecurityToken token = new JwtSecurityToken(
      issuer: _configuration["JWT:ValidIssuer"],
      audience: _configuration["JWT:ValidAudience"],
      expires: DateTime.UtcNow.AddDays(expiryDays),
      claims: authClaims,
      signingCredentials: new SigningCredentials(authSigningKey, SecurityAlgorithms.HmacSha256)
    );

    return new JwtSecurityTokenHandler().WriteToken(token);
  }

  // ## # # # # # # # # # # ##
  // #  USER CRUD ENDPOINTS  #
  // ## # # # # # # # # # # ##

  // GET: api/users/{id}
  [HttpGet("{id}")]
  [Authorize]
  public async Task<ActionResult> GetUserData(string id)
  {
    ApplicationUser user = await _userManager.FindByIdAsync(id);
    if (user == null || CurrentUserId != id) return NotFound();

    return Ok(new Response<UserProfileDto>
    {
      Status = "Success",
      Message = "User info retrieved successfully.",
      Data = UserProfileDto.From(user, await _userManager.IsInRoleAsync(user, Roles.Admin))
    });
  }

  // GET: api/users/profile
  [HttpGet("profile")]
  [Authorize]
  public async Task<ActionResult> GetUserProfile()
  {
    ApplicationUser user = await _userManager.FindByIdAsync(CurrentUserId);
    if (user == null) return NotFound();
    return Ok(UserProfileDto.From(user, await _userManager.IsInRoleAsync(user, Roles.Admin)));
  }

  // PUT: api/users/{id}
  [HttpPut("{id}")]
  [Authorize]
  public async Task<IActionResult> UpdateUser(string id, [FromBody] UpdateUserDto userModel)
  {
    ApplicationUser user = await _userManager.FindByIdAsync(id);
    if (user == null || CurrentUserId != id) return NotFound();

    // Fields left out of the request body are not changed.
    ApplyHabits(user, userModel.DetoxStartDate, userModel.BaselinePickups, userModel.DailyPickupGoal);

    IdentityResult result = await _userManager.UpdateAsync(user);
    return result.Succeeded ? NoContent() : BadRequest(result.Errors);
  }

  // DELETE: api/users/{id}
  [HttpDelete("{id}")]
  [Authorize]
  public async Task<IActionResult> DeleteUser(string id)
  {
    if (CurrentUserId != id) return NotFound();

    ApplicationUser user = await _userManager.FindByIdAsync(id);
    if (user == null) return NotFound();

    IdentityResult result = await AccountRemover.DeleteAsync(_db, _userManager, user);
    return result.Succeeded ? NoContent() : BadRequest(result.Errors);
  }

  // ## # # # # # # # # # # # ##
  // # USER JOURNAL ENDPOINTS  #
  // ## # # # # # # # # # # # ##

  // GET: api/users/{id}/journals
  [HttpGet("{id}/journals")]
  [Authorize]
  public async Task<ActionResult<IEnumerable<Journal>>> GetUserJournals(string id)
  {
    if (CurrentUserId != id) return NotFound();

    List<Journal> userJournals = await _db.Journals
      .Where(j => j.UserId == id)
      .OrderByDescending(j => j.Date)
      .ToListAsync();

    return Ok(new Response<List<Journal>>
    {
      Status = "Success",
      Message = "Journals retrieved successfully.",
      Data = userJournals
    });
  }

  // GET: api/users/{id}/journals/{journalId}
  [HttpGet("{id}/journals/{journalId}")]
  [Authorize]
  public async Task<IActionResult> GetUserJournal(string id, int journalId)
  {
    if (CurrentUserId != id) return NotFound();

    Journal journal = await _db.Journals.FirstOrDefaultAsync(j => j.JournalId == journalId && j.UserId == id);
    if (journal == null) return NotFound();

    return Ok(new Response<Journal>
    {
      Status = "Success",
      Message = "Journal retrieved successfully.",
      Data = journal
    });
  }

  // POST: api/users/{id}/journals
  [HttpPost("{id}/journals")]
  [Authorize]
  public async Task<ActionResult<Journal>> PostJournal(string id, [FromBody] JournalInputDto input)
  {
    if (CurrentUserId != id) return Forbid();

    if (await _db.Journals.AnyAsync(j => j.UserId == id && j.Date == input.Date))
    {
      return DuplicateDate();
    }

    Journal journal = new Journal { UserId = id };
    Apply(journal, input);
    _db.Journals.Add(journal);

    try
    {
      await _db.SaveChangesAsync();
    }
    catch (DbUpdateException)
    {
      return DuplicateDate();
    }

    var response = new Response<Journal>
    {
      Status = "Success",
      Message = "Journal created successfully.",
      Data = journal
    };
    return CreatedAtAction(nameof(GetUserJournal), new { id, journalId = journal.JournalId }, response);
  }

  // PUT: api/users/{id}/journals/{journalId}
  // The body may carry "version": the entry's version as this device last saw it. If the entry has been
  // saved from somewhere else since, nothing is written and the answer is 409 "VersionConflict" with the
  // entry as it is now. Every save that goes through raises the version by one and returns the entry.
  // Without "version" (web apps from before it existed) the save goes through as it always did.
  [HttpPut("{id}/journals/{journalId}")]
  [Authorize]
  public async Task<ActionResult> UpdateJournal(string id, int journalId, [FromBody] JournalInputDto input)
  {
    if (CurrentUserId != id) return Forbid();

    // Tried again only when another save slipped in between this one's read and its write, and only for
    // a client that sent no version: one that did is told about the conflict instead.
    for (int attempt = 0; ; attempt++)
    {
      Journal journal = await _db.Journals.FirstOrDefaultAsync(j => j.JournalId == journalId && j.UserId == id);
      if (journal == null) return NotFound();

      if (input.Version.HasValue && input.Version.Value != journal.Version) return VersionConflict(journal);

      if (input.Date != journal.Date &&
          await _db.Journals.AnyAsync(j => j.UserId == id && j.Date == input.Date && j.JournalId != journalId))
      {
        return DuplicateDate();
      }

      Apply(journal, input);
      journal.Version++;

      try
      {
        // Version is a concurrency token: the UPDATE only matches the row if it still has the version read above.
        await _db.SaveChangesAsync();
      }
      catch (DbUpdateConcurrencyException)
      {
        _db.Entry(journal).State = EntityState.Detached;
        if (!input.Version.HasValue && attempt < 2) continue;

        Journal current = await _db.Journals.AsNoTracking().FirstOrDefaultAsync(j => j.JournalId == journalId && j.UserId == id);
        return current == null ? NotFound() : VersionConflict(current);
      }
      catch (DbUpdateException)
      {
        return DuplicateDate();
      }

      return Ok(new Response<Journal>
      {
        Status = "Success",
        Message = "Journal updated successfully.",
        Data = journal
      });
    }
  }

  // DELETE: api/users/{id}/journals/{journalId}
  [HttpDelete("{id}/journals/{journalId}")]
  [Authorize]
  public async Task<IActionResult> DeleteJournal(string id, int journalId)
  {
    if (CurrentUserId != id) return NotFound();

    Journal journal = await _db.Journals.FirstOrDefaultAsync(j => j.JournalId == journalId && j.UserId == id);
    if (journal == null) return NotFound();

    _db.Journals.Remove(journal);
    await _db.SaveChangesAsync();
    return NoContent();
  }

  // ## # # # # # # # # # # ##
  // # USER SLEEP ENDPOINTS  #
  // ## # # # # # # # # # # ##

  // GET: api/users/{id}/sleep
  [HttpGet("{id}/sleep")]
  [Authorize]
  public async Task<IActionResult> GetSleepLogs(string id)
  {
    if (CurrentUserId != id) return NotFound();

    List<SleepLog> logs = await _db.SleepLogs
      .Where(s => s.UserId == id)
      .OrderByDescending(s => s.Date)
      .ToListAsync();

    return Ok(new Response<List<SleepLog>>
    {
      Status = "Success",
      Message = "Sleep logs retrieved successfully.",
      Data = logs
    });
  }

  // PUT: api/users/{id}/sleep/{date}
  // Records (or replaces) the bedtime of the night that closes {date}. The client picks the date and the
  // time, because only it knows the user's time zone.
  [HttpPut("{id}/sleep/{date}")]
  [Authorize]
  public async Task<IActionResult> PutSleepLog(string id, string date, [FromBody] SleepInputDto input)
  {
    if (CurrentUserId != id) return Forbid();
    if (!IsIsoDate(date)) return BadRequest(new { status = "Error", message = "Date must be in YYYY-MM-DD format." });

    SleepLog log = await _db.SleepLogs.FirstOrDefaultAsync(s => s.UserId == id && s.Date == date);
    if (log == null)
    {
      log = new SleepLog { UserId = id, Date = date };
      _db.SleepLogs.Add(log);
    }
    log.Bedtime = input.Bedtime;

    try
    {
      await _db.SaveChangesAsync();
    }
    catch (DbUpdateException)
    {
      // Two taps raced to create the same night: keep the row that won and store this time on it.
      _db.Entry(log).State = EntityState.Detached;
      log = await _db.SleepLogs.FirstOrDefaultAsync(s => s.UserId == id && s.Date == date);
      if (log == null) throw;
      log.Bedtime = input.Bedtime;
      await _db.SaveChangesAsync();
    }

    return Ok(new Response<SleepLog>
    {
      Status = "Success",
      Message = "Bedtime saved.",
      Data = log
    });
  }

  // DELETE: api/users/{id}/sleep/{date}
  [HttpDelete("{id}/sleep/{date}")]
  [Authorize]
  public async Task<IActionResult> DeleteSleepLog(string id, string date)
  {
    if (CurrentUserId != id) return NotFound();

    SleepLog log = await _db.SleepLogs.FirstOrDefaultAsync(s => s.UserId == id && s.Date == date);
    if (log == null) return NotFound();

    _db.SleepLogs.Remove(log);
    await _db.SaveChangesAsync();
    return NoContent();
  }

  private static bool IsIsoDate(string value) =>
    DateOnly.TryParseExact(value, "yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None, out _);

  private ObjectResult DuplicateDate() =>
    Conflict(new { status = "Error", code = "DuplicateDate", message = "You already have an entry for this date." });

  private ObjectResult VersionConflict(Journal current) =>
    Conflict(new
    {
      status = "Error",
      code = "VersionConflict",
      message = "This entry was changed on another device.",
      data = current
    });

  private static void Apply(Journal journal, JournalInputDto input)
  {
    journal.Date = input.Date;
    journal.Mood = input.Mood;
    journal.UrgeLevel = input.UrgeLevel;
    journal.Pickups = input.Pickups;
    journal.StressLevel = input.StressLevel;
    journal.DayReflection = input.DayReflection?.Trim();
    journal.Gratitude = input.Gratitude?.Trim();
    journal.Win = input.Win?.Trim();
    journal.Improvement = input.Improvement?.Trim();
    if (input.TextFormat != null) journal.TextFormat = input.TextFormat;
  }
}
