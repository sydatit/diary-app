using System.Net;
using System.Text.Json;
using CranberryAPI.Models;
using CranberryAPI.Services;
using CranberryAPI.Tests.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Xunit;

namespace CranberryAPI.Tests;

/// <summary>
/// Deleting an account from the admin area (only after it stayed locked long enough) and the admin log.
/// Own database per test: the log is about everything that happened.
/// </summary>
public class AdminDeleteTests : IDisposable
{
  private const string Secret = "dieu-rieng-tu-khong-ai-duoc-doc-91c2";

  private readonly ApiFactory _factory = new();
  private readonly HttpClient _http;

  public AdminDeleteTests()
  {
    _http = _factory.CreateClient();
  }

  public void Dispose() => _factory.Dispose();

  private async Task<Session> NewAdminAsync()
  {
    Session admin = await _factory.NewUserAsync(_http);
    await _factory.MakeAdminAsync(admin.UserId);
    return admin;
  }

  private Task<HttpResponseMessage> Act(Session by, string userId, string action) =>
    _http.SendAuthed(HttpMethod.Post, $"/api/admin/users/{userId}/{action}", by?.Token);

  private Task<HttpResponseMessage> DeleteAsync(Session by, Session target, string email = null) =>
    _http.SendAuthed(HttpMethod.Post, $"/api/admin/users/{target.UserId}/delete", by?.Token, new { email = email ?? target.Email });

  /// <summary>Pretend the account was locked this many days ago.</summary>
  private Task LockedSinceAsync(Session user, double daysAgo) =>
    _factory.WithDbAsync(async db =>
    {
      (await db.Users.SingleAsync(u => u.Id == user.UserId)).DisabledAt = DateTime.UtcNow.AddDays(-daysAgo);
      await db.SaveChangesAsync();
    });

  private async Task<bool> ExistsAsync(Session user)
  {
    bool exists = false;
    await _factory.WithDbAsync(async db => exists = await db.Users.AnyAsync(u => u.Id == user.UserId));
    return exists;
  }

  private async Task WriteAsync(Session user)
  {
    (await _http.SendAuthed(HttpMethod.Post, $"/api/users/{user.UserId}/journals", user.Token, new
    {
      date = "2026-11-02",
      mood = 2,
      urgeLevel = 9,
      pickups = 10,
      stressLevel = 8,
      dayReflection = Secret,
      gratitude = Secret,
      win = Secret,
      improvement = Secret,
    })).ShouldBe(HttpStatusCode.Created);
    (await _http.SendAuthed(HttpMethod.Put, $"/api/users/{user.UserId}/sleep/2026-11-02", user.Token, new { bedtime = "23:47" })).ShouldBe(HttpStatusCode.OK);
  }

  private async Task<List<JsonElement>> AuditAsync(Session admin, string query = "")
  {
    HttpResponseMessage res = await _http.SendAuthed(HttpMethod.Get, "/api/admin/audit" + query, admin.Token);
    res.ShouldBe(HttpStatusCode.OK);
    return (await res.JsonAsync()).GetProperty("data").GetProperty("items").EnumerateArray().ToList();
  }

  // ---------- Deleting ----------

  [Fact]
  public async Task An_account_that_is_not_locked_cannot_be_deleted()
  {
    Session admin = await NewAdminAsync();
    Session user = await _factory.NewUserAsync(_http);

    HttpResponseMessage res = await DeleteAsync(admin, user);
    res.ShouldBe(HttpStatusCode.Conflict);
    Assert.Equal("NotLocked", await res.CodeAsync());
    Assert.True(await ExistsAsync(user));
  }

  [Fact]
  public async Task An_account_locked_for_less_than_the_wait_cannot_be_deleted()
  {
    Session admin = await NewAdminAsync();
    Session user = await _factory.NewUserAsync(_http);
    await WriteAsync(user);
    (await Act(admin, user.UserId, "lock")).ShouldBe(HttpStatusCode.OK);

    // Just locked.
    HttpResponseMessage res = await DeleteAsync(admin, user);
    res.ShouldBe(HttpStatusCode.Conflict);
    JsonElement body = await res.JsonAsync();
    Assert.Equal("LockedTooRecently", body.GetProperty("code").GetString());
    Assert.Equal(30, body.GetProperty("waitDays").GetInt32());
    Assert.EndsWith("Z", body.GetProperty("deletableAt").GetString());

    // A day short of the 30.
    await LockedSinceAsync(user, 29);
    res = await DeleteAsync(admin, user);
    res.ShouldBe(HttpStatusCode.Conflict);
    Assert.Equal("LockedTooRecently", await res.CodeAsync());

    Assert.True(await ExistsAsync(user));
    await _factory.WithDbAsync(async db => Assert.Equal(1, await db.Journals.CountAsync(j => j.UserId == user.UserId)));
  }

  [Fact]
  public async Task An_account_locked_long_enough_is_deleted_with_its_journal_and_sleep_logs()
  {
    Session admin = await NewAdminAsync();
    Session user = await _factory.NewUserAsync(_http);
    Session bystander = await _factory.NewUserAsync(_http);
    await WriteAsync(user);
    await WriteAsync(bystander);
    (await Act(admin, user.UserId, "lock")).ShouldBe(HttpStatusCode.OK);
    await LockedSinceAsync(user, 30.01);

    (await DeleteAsync(admin, user)).ShouldBe(HttpStatusCode.NoContent);

    Assert.False(await ExistsAsync(user));
    await _factory.WithDbAsync(async db =>
    {
      Assert.Equal(0, await db.Journals.CountAsync(j => j.UserId == user.UserId));
      Assert.Equal(0, await db.SleepLogs.CountAsync(s => s.UserId == user.UserId));
      // Nobody else's data went with it.
      Assert.Equal(1, await db.Journals.CountAsync(j => j.UserId == bystander.UserId));
      Assert.Equal(1, await db.SleepLogs.CountAsync(s => s.UserId == bystander.UserId));
    });
    (await _http.SignInAsync(user.Email, user.Password)).ShouldBe(HttpStatusCode.BadRequest);
    // Gone from the list; asking again is a 404.
    (await DeleteAsync(admin, user)).ShouldBe(HttpStatusCode.NotFound);
  }

  [Fact]
  public async Task Unlocking_and_locking_again_starts_the_wait_over()
  {
    Session admin = await NewAdminAsync();
    Session user = await _factory.NewUserAsync(_http);
    (await Act(admin, user.UserId, "lock")).ShouldBe(HttpStatusCode.OK);
    await LockedSinceAsync(user, 45);

    (await Act(admin, user.UserId, "unlock")).ShouldBe(HttpStatusCode.OK);
    HttpResponseMessage res = await DeleteAsync(admin, user);
    res.ShouldBe(HttpStatusCode.Conflict);
    Assert.Equal("NotLocked", await res.CodeAsync());

    (await Act(admin, user.UserId, "lock")).ShouldBe(HttpStatusCode.OK);
    res = await DeleteAsync(admin, user);
    res.ShouldBe(HttpStatusCode.Conflict);
    Assert.Equal("LockedTooRecently", await res.CodeAsync());
    Assert.True(await ExistsAsync(user));
  }

  [Fact]
  public async Task The_email_has_to_be_typed_again_and_match()
  {
    Session admin = await NewAdminAsync();
    Session user = await _factory.NewUserAsync(_http);
    await LockedSinceAsync(user, 31);

    HttpResponseMessage res = await DeleteAsync(admin, user, "someone-else@example.com");
    res.ShouldBe(HttpStatusCode.BadRequest);
    Assert.Equal("EmailMismatch", await res.CodeAsync());
    (await _http.SendAuthed(HttpMethod.Post, $"/api/admin/users/{user.UserId}/delete", admin.Token, new { })).ShouldBe(HttpStatusCode.BadRequest);
    (await _http.SendAuthed(HttpMethod.Post, $"/api/admin/users/{user.UserId}/delete", admin.Token)).StatusCode
      .ShouldBeOneOf(HttpStatusCode.BadRequest, HttpStatusCode.UnsupportedMediaType);
    Assert.True(await ExistsAsync(user));

    // Case and stray spaces do not matter.
    (await DeleteAsync(admin, user, "  " + user.Email.ToUpperInvariant() + " ")).ShouldBe(HttpStatusCode.NoContent);
    Assert.False(await ExistsAsync(user));
  }

  [Fact]
  public async Task An_admin_cannot_delete_themself_so_the_last_admin_always_remains()
  {
    Session admin = await NewAdminAsync();
    HttpResponseMessage res = await DeleteAsync(admin, admin);
    res.ShouldBe(HttpStatusCode.BadRequest);
    Assert.Equal("CannotDeleteSelf", await res.CodeAsync());
    Assert.True(await ExistsAsync(admin));
  }

  [Fact]
  public async Task Only_admins_may_delete_or_read_the_log()
  {
    Session user = await _factory.NewUserAsync(_http);
    Session victim = await _factory.NewUserAsync(_http);
    await LockedSinceAsync(victim, 31);

    (await DeleteAsync(null, victim)).ShouldBe(HttpStatusCode.Unauthorized);
    (await DeleteAsync(user, victim)).ShouldBe(HttpStatusCode.Forbidden);
    Assert.True(await ExistsAsync(victim));

    (await _http.SendAuthed(HttpMethod.Get, "/api/admin/audit", null)).ShouldBe(HttpStatusCode.Unauthorized);
    (await _http.SendAuthed(HttpMethod.Get, "/api/admin/audit", user.Token)).ShouldBe(HttpStatusCode.Forbidden);
  }

  [Fact]
  public async Task A_users_own_account_deletion_still_works_and_is_not_an_admin_act()
  {
    Session admin = await NewAdminAsync();
    Session user = await _factory.NewUserAsync(_http);
    await WriteAsync(user);

    (await _http.SendAuthed(HttpMethod.Delete, $"/api/users/{user.UserId}", user.Token)).ShouldBe(HttpStatusCode.NoContent);
    Assert.False(await ExistsAsync(user));
    await _factory.WithDbAsync(async db => Assert.Equal(0, await db.Journals.CountAsync(j => j.UserId == user.UserId)));
    Assert.Empty(await AuditAsync(admin));
  }

  // ---------- The wait is a setting ----------

  [Theory]
  [InlineData(null, 30)]
  [InlineData("", 30)]
  [InlineData("7", 7)]
  [InlineData("90", 90)]
  [InlineData("0", 30)]
  [InlineData("-5", 30)]
  [InlineData("soon", 30)]
  [InlineData("1.5", 30)]
  public void The_wait_comes_from_the_environment_and_a_bad_value_means_the_default(string value, int expected)
  {
    var settings = new Dictionary<string, string>();
    if (value != null) settings["Admin:DeleteAfterLockedDays"] = value;
    IConfiguration configuration = new ConfigurationBuilder().AddInMemoryCollection(settings).Build();
    Assert.Equal(expected, AdminSettings.DeleteAfterLockedDays(configuration));
  }

  [Fact]
  public async Task The_list_says_from_when_a_locked_account_may_be_deleted()
  {
    Session admin = await NewAdminAsync();
    Session user = await _factory.NewUserAsync(_http);
    await _factory.WithDbAsync(async db =>
    {
      (await db.Users.SingleAsync(u => u.Id == user.UserId)).DisabledAt = new DateTime(2026, 12, 1, 8, 0, 0, DateTimeKind.Utc);
      await db.SaveChangesAsync();
    });

    JsonElement page = (await (await _http.SendAuthed(HttpMethod.Get, "/api/admin/users", admin.Token)).JsonAsync()).GetProperty("data");
    JsonElement Row(string id) => page.GetProperty("items").EnumerateArray().Single(u => u.GetProperty("userId").GetString() == id);
    Assert.Equal("2026-12-31T08:00:00Z", Row(user.UserId).GetProperty("deletableAt").GetString());
    Assert.Equal(JsonValueKind.Null, Row(admin.UserId).GetProperty("deletableAt").ValueKind);
  }

  // ---------- The admin log ----------

  [Fact]
  public async Task Every_admin_act_leaves_a_line_saying_who_did_what_to_whom_and_when()
  {
    Session admin = await NewAdminAsync();
    Session user = await _factory.NewUserAsync(_http);
    DateTime before = DateTime.UtcNow.AddSeconds(-1);

    (await Act(admin, user.UserId, "signout")).ShouldBe(HttpStatusCode.OK);
    (await Act(admin, user.UserId, "lock")).ShouldBe(HttpStatusCode.OK);
    (await Act(admin, user.UserId, "unlock")).ShouldBe(HttpStatusCode.OK);
    (await Act(admin, user.UserId, "lock")).ShouldBe(HttpStatusCode.OK);
    await LockedSinceAsync(user, 31);
    (await DeleteAsync(admin, user)).ShouldBe(HttpStatusCode.NoContent);

    List<JsonElement> log = await AuditAsync(admin);
    // Newest first.
    Assert.Equal(new[] { "DeleteUser", "LockUser", "UnlockUser", "LockUser", "SignOutUser" }, log.Select(l => l.GetProperty("action").GetString()));
    foreach (JsonElement line in log)
    {
      Assert.Equal(admin.Email, line.GetProperty("actorEmail").GetString());
      // Still names the account after it was deleted.
      Assert.Equal(user.Email, line.GetProperty("targetEmail").GetString());
      Assert.EndsWith("Z", line.GetProperty("at").GetString());
      Assert.InRange(line.GetProperty("at").GetDateTime().ToUniversalTime(), before, DateTime.UtcNow.AddSeconds(1));
    }
  }

  [Fact]
  public async Task Acts_that_were_refused_or_changed_nothing_leave_no_line()
  {
    Session admin = await NewAdminAsync();
    Session user = await _factory.NewUserAsync(_http);
    Session stranger = await _factory.NewUserAsync(_http);

    (await Act(admin, admin.UserId, "lock")).ShouldBe(HttpStatusCode.BadRequest);     // oneself
    (await Act(stranger, user.UserId, "lock")).ShouldBe(HttpStatusCode.Forbidden);    // not an admin
    (await Act(admin, "no-such-user", "lock")).ShouldBe(HttpStatusCode.NotFound);
    (await Act(admin, user.UserId, "unlock")).ShouldBe(HttpStatusCode.OK);            // was not locked
    (await DeleteAsync(admin, user)).ShouldBe(HttpStatusCode.Conflict);               // not locked
    Assert.Empty(await AuditAsync(admin));

    (await Act(admin, user.UserId, "lock")).ShouldBe(HttpStatusCode.OK);
    (await Act(admin, user.UserId, "lock")).ShouldBe(HttpStatusCode.OK);              // already locked
    (await DeleteAsync(admin, user)).ShouldBe(HttpStatusCode.Conflict);               // too recent
    Assert.Single(await AuditAsync(admin));
  }

  [Fact]
  public async Task The_log_never_holds_what_a_user_wrote_or_how_they_felt()
  {
    Session admin = await NewAdminAsync();
    Session user = await _factory.NewUserAsync(_http);
    await WriteAsync(user);
    (await Act(admin, user.UserId, "lock")).ShouldBe(HttpStatusCode.OK);
    await LockedSinceAsync(user, 31);
    (await DeleteAsync(admin, user)).ShouldBe(HttpStatusCode.NoContent);

    string body = await (await _http.SendAuthed(HttpMethod.Get, "/api/admin/audit?pageSize=100", admin.Token)).Content.ReadAsStringAsync();
    Assert.DoesNotContain(Secret, body);
    Assert.DoesNotContain("23:47", body);
    foreach (string field in new[] { "dayReflection", "gratitude", "win\"", "improvement", "mood", "urgeLevel", "stressLevel", "bedtime", "passwordHash", "securityStamp" })
    {
      Assert.DoesNotContain(field, body, StringComparison.OrdinalIgnoreCase);
    }

    // A line has exactly these fields; adding one means deciding it is safe to show.
    JsonElement line = (await AuditAsync(admin))[0];
    Assert.Equal(
      new[] { "action", "actorEmail", "at", "id", "targetEmail" },
      line.EnumerateObject().Select(p => p.Name).OrderBy(n => n, StringComparer.Ordinal).ToArray());

    // And in the table itself: only who, what, whom, when.
    await _factory.WithDbAsync(async db =>
    {
      foreach (AdminAuditLog row in await db.AdminAuditLogs.AsNoTracking().ToListAsync())
      {
        string all = string.Join("|", row.Action, row.ActorId, row.ActorEmail, row.TargetId, row.TargetEmail);
        Assert.DoesNotContain(Secret, all);
      }
    });
  }

  [Fact]
  public async Task The_log_is_paged()
  {
    Session admin = await NewAdminAsync();
    Session user = await _factory.NewUserAsync(_http);
    for (int i = 0; i < 5; i++) (await Act(admin, user.UserId, "signout")).ShouldBe(HttpStatusCode.OK);

    HttpResponseMessage res = await _http.SendAuthed(HttpMethod.Get, "/api/admin/audit?page=2&pageSize=2", admin.Token);
    JsonElement data = (await res.JsonAsync()).GetProperty("data");
    Assert.Equal(5, data.GetProperty("total").GetInt32());
    Assert.Equal(2, data.GetProperty("page").GetInt32());
    Assert.Equal(2, data.GetProperty("items").GetArrayLength());
    Assert.Single(await AuditAsync(admin, "?page=3&pageSize=2"));
    Assert.Equal(100, (await (await _http.SendAuthed(HttpMethod.Get, "/api/admin/audit?pageSize=99999", admin.Token)).JsonAsync()).GetProperty("data").GetProperty("pageSize").GetInt32());
  }
}

internal static class StatusAssert
{
  public static void ShouldBeOneOf(this HttpStatusCode actual, params HttpStatusCode[] expected) => Assert.Contains(actual, expected);
}
