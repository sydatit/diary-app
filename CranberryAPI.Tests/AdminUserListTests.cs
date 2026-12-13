using System.Net;
using System.Text.Json;
using CranberryAPI.Models;
using CranberryAPI.Tests.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace CranberryAPI.Tests;

/// <summary>Own database per test: the list is about every account there is.</summary>
public class AdminUserListTests : IDisposable
{
  private readonly ApiFactory _factory = new();
  private readonly HttpClient _http;

  public AdminUserListTests()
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

  private async Task<JsonElement> ListAsync(Session admin, string query = "")
  {
    HttpResponseMessage res = await _http.SendAuthed(HttpMethod.Get, "/api/admin/users" + query, admin.Token);
    res.ShouldBe(HttpStatusCode.OK);
    return (await res.JsonAsync()).GetProperty("data");
  }

  private static JsonElement Row(JsonElement page, string userId) =>
    page.GetProperty("items").EnumerateArray().Single(u => u.GetProperty("userId").GetString() == userId);

  private Task WriteAsync(Session user, string date, string text) =>
    _http.SendAuthed(HttpMethod.Post, $"/api/users/{user.UserId}/journals", user.Token, new
    {
      date,
      mood = 2,
      urgeLevel = 9,
      pickups = 10,
      stressLevel = 8,
      dayReflection = text,
      gratitude = text,
      win = text,
      improvement = text,
    });

  [Fact]
  public async Task Only_admins_get_the_list()
  {
    Session user = await _factory.NewUserAsync(_http);
    (await _http.SendAuthed(HttpMethod.Get, "/api/admin/users", null)).ShouldBe(HttpStatusCode.Unauthorized);
    (await _http.SendAuthed(HttpMethod.Get, "/api/admin/users", user.Token)).ShouldBe(HttpStatusCode.Forbidden);
  }

  [Fact]
  public async Task Lists_accounts_with_their_entry_count_and_newest_entry_date()
  {
    Session admin = await NewAdminAsync();
    Session writer = await _factory.NewUserAsync(_http);
    Session quiet = await _factory.NewUserAsync(_http);
    await WriteAsync(writer, "2026-11-10", "one");
    await WriteAsync(writer, "2026-12-01", "two");
    await WriteAsync(writer, "2026-11-20", "three");

    JsonElement page = await ListAsync(admin);
    Assert.Equal(3, page.GetProperty("total").GetInt32());

    JsonElement w = Row(page, writer.UserId);
    Assert.Equal(writer.Email, w.GetProperty("email").GetString());
    Assert.True(w.GetProperty("emailConfirmed").GetBoolean());
    Assert.False(w.GetProperty("isAdmin").GetBoolean());
    Assert.Equal(3, w.GetProperty("entryCount").GetInt32());
    Assert.Equal("2026-12-01", w.GetProperty("lastEntryDate").GetString());
    Assert.EndsWith("Z", w.GetProperty("createdAt").GetString());
    Assert.EndsWith("Z", w.GetProperty("lastActiveAt").GetString());
    Assert.Equal(JsonValueKind.Null, w.GetProperty("disabledAt").ValueKind);

    JsonElement q = Row(page, quiet.UserId);
    Assert.Equal(0, q.GetProperty("entryCount").GetInt32());
    Assert.Equal(JsonValueKind.Null, q.GetProperty("lastEntryDate").ValueKind);
    // Signed up but never came back with the token: never seen.
    Assert.Equal(JsonValueKind.Null, q.GetProperty("lastActiveAt").ValueKind);

    Assert.True(Row(page, admin.UserId).GetProperty("isAdmin").GetBoolean());
  }

  [Fact]
  public async Task Shows_unverified_and_locked_accounts_as_such()
  {
    Session admin = await NewAdminAsync();
    string pendingEmail = ApiClient.NewEmail();
    (await _http.RegisterAsync(pendingEmail)).EnsureSuccessStatusCode();
    Session locked = await _factory.NewUserAsync(_http);
    await _factory.WithDbAsync(async db =>
    {
      ApplicationUser user = await db.Users.SingleAsync(u => u.Id == locked.UserId);
      user.DisabledAt = new DateTime(2026, 12, 1, 8, 0, 0, DateTimeKind.Utc);
      await db.SaveChangesAsync();
    });

    JsonElement page = await ListAsync(admin);
    JsonElement pending = page.GetProperty("items").EnumerateArray().Single(u => u.GetProperty("email").GetString() == pendingEmail);
    Assert.False(pending.GetProperty("emailConfirmed").GetBoolean());
    Assert.StartsWith("2026-12-01T08:00:00", Row(page, locked.UserId).GetProperty("disabledAt").GetString());
  }

  [Fact]
  public async Task Searches_by_part_of_the_name_or_email_whatever_the_case()
  {
    Session admin = await NewAdminAsync();
    (await _http.RegisterAsync("lan.tran@example.com", userName: "LanTran")).EnsureSuccessStatusCode();
    (await _http.RegisterAsync("someone@example.com", userName: "BaoNguyen")).EnsureSuccessStatusCode();

    JsonElement byEmail = await ListAsync(admin, "?search=LAN.TR");
    Assert.Equal(1, byEmail.GetProperty("total").GetInt32());
    Assert.Equal("lan.tran@example.com", byEmail.GetProperty("items")[0].GetProperty("email").GetString());

    JsonElement byName = await ListAsync(admin, "?search=baong");
    Assert.Equal("BaoNguyen", byName.GetProperty("items").EnumerateArray().Single().GetProperty("userName").GetString());

    Assert.Equal(0, (await ListAsync(admin, "?search=nobody-like-this")).GetProperty("total").GetInt32());
    // "%" and "_" are looked for as themselves, not as wildcards.
    Assert.Equal(0, (await ListAsync(admin, "?search=%25")).GetProperty("total").GetInt32());
    Assert.Equal(0, (await ListAsync(admin, "?search=l_n")).GetProperty("total").GetInt32());
  }

  [Fact]
  public async Task Pages_through_the_accounts_newest_first()
  {
    Session admin = await NewAdminAsync();
    var created = new List<string> { admin.UserId };
    for (int i = 0; i < 4; i++)
    {
      await Task.Delay(15);
      created.Add((await _factory.NewUserAsync(_http)).UserId);
    }
    created.Reverse();

    JsonElement first = await ListAsync(admin, "?page=1&pageSize=2");
    JsonElement second = await ListAsync(admin, "?page=2&pageSize=2");
    JsonElement third = await ListAsync(admin, "?page=3&pageSize=2");
    Assert.Equal(5, first.GetProperty("total").GetInt32());
    Assert.Equal(2, first.GetProperty("pageSize").GetInt32());

    var seen = new[] { first, second, third }
      .SelectMany(p => p.GetProperty("items").EnumerateArray())
      .Select(u => u.GetProperty("userId").GetString())
      .ToList();
    Assert.Equal(created, seen);

    Assert.Empty((await ListAsync(admin, "?page=9&pageSize=2")).GetProperty("items").EnumerateArray());
    // Silly sizes are brought back into range instead of failing or dumping everything.
    Assert.Equal(100, (await ListAsync(admin, "?pageSize=100000")).GetProperty("pageSize").GetInt32());
    Assert.Equal(1, (await ListAsync(admin, "?pageSize=0&page=-3")).GetProperty("pageSize").GetInt32());
  }

  // ---------- Privacy: an admin must not be able to read what users wrote ----------

  [Fact]
  public async Task The_list_never_contains_what_a_user_wrote_or_how_they_felt()
  {
    const string secret = "bi-mat-chi-minh-toi-biet-7f3a";
    Session admin = await NewAdminAsync();
    Session writer = await _factory.NewUserAsync(_http);
    await WriteAsync(writer, "2026-12-02", secret);
    (await _http.SendAuthed(HttpMethod.Put, $"/api/users/{writer.UserId}/sleep/2026-12-02", writer.Token, new { bedtime = "23:47" })).ShouldBe(HttpStatusCode.OK);

    foreach (string query in new[] { "", "?search=" + secret, "?search=" + writer.Email, "?pageSize=100" })
    {
      HttpResponseMessage res = await _http.SendAuthed(HttpMethod.Get, "/api/admin/users" + query, admin.Token);
      res.ShouldBe(HttpStatusCode.OK);
      string body = await res.Content.ReadAsStringAsync();
      Assert.DoesNotContain(secret, body);
      Assert.DoesNotContain("23:47", body);
      foreach (string field in new[] { "dayReflection", "gratitude", "win\"", "improvement", "mood", "urgeLevel", "stressLevel", "bedtime", "passwordHash", "securityStamp", "emailCode" })
      {
        Assert.DoesNotContain(field, body, StringComparison.OrdinalIgnoreCase);
      }
    }

    // Journal text is not something the search looks at.
    Assert.Equal(0, (await ListAsync(admin, "?search=" + secret)).GetProperty("total").GetInt32());
  }

  [Fact]
  public async Task A_user_row_has_exactly_the_approved_fields()
  {
    Session admin = await NewAdminAsync();
    JsonElement row = Row(await ListAsync(admin), admin.UserId);

    string[] fields = row.EnumerateObject().Select(p => p.Name).OrderBy(n => n, StringComparer.Ordinal).ToArray();
    Assert.Equal(
      new[] { "createdAt", "deletableAt", "disabledAt", "email", "emailConfirmed", "entryCount", "isAdmin", "lastActiveAt", "lastEntryDate", "userId", "userName" },
      fields);
  }

  [Fact]
  public async Task Being_admin_opens_no_door_to_another_users_journal()
  {
    Session admin = await NewAdminAsync();
    Session writer = await _factory.NewUserAsync(_http);
    HttpResponseMessage created = await _http.SendAuthed(HttpMethod.Post, $"/api/users/{writer.UserId}/journals", writer.Token, ApiClient.Journal("2026-12-03"));
    int id = (await created.JsonAsync()).GetProperty("data").GetProperty("journalId").GetInt32();
    string user = $"/api/users/{writer.UserId}";

    foreach ((HttpMethod method, string url, object body) in new (HttpMethod, string, object)[]
    {
      (HttpMethod.Get, user, null),
      (HttpMethod.Get, $"{user}/journals", null),
      (HttpMethod.Get, $"{user}/journals/{id}", null),
      (HttpMethod.Put, $"{user}/journals/{id}", ApiClient.Journal("2026-12-03", mood: 1)),
      (HttpMethod.Delete, $"{user}/journals/{id}", null),
      (HttpMethod.Get, $"{user}/sleep", null),
    })
    {
      // Refused exactly as for any other stranger (404 or 403, depending on the endpoint).
      HttpResponseMessage res = await _http.SendAuthed(method, url, admin.Token, body);
      Assert.True(res.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.Forbidden, $"{method} {url} gave {(int)res.StatusCode}");
      Assert.DoesNotContain("A calm day", await res.Content.ReadAsStringAsync());
    }

    await _factory.WithDbAsync(async db => Assert.Equal(1, await db.Journals.CountAsync(j => j.UserId == writer.UserId)));
  }
}
