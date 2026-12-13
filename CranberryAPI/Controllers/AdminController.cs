using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using CranberryAPI.Auth;
using CranberryAPI.Models;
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

  public AdminController(CranberryAPIContext db)
  {
    _db = db;
  }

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

  // The database hands times back without a zone; they are stored as UTC, so say so in the JSON ("...Z").
  private static DateTime? Utc(DateTime? value) => value.HasValue ? DateTime.SpecifyKind(value.Value, DateTimeKind.Utc) : null;
}
