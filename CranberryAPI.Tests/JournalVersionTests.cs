using System.Net;
using System.Text.Json;
using CranberryAPI.Models;
using CranberryAPI.Tests.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace CranberryAPI.Tests;

/// <summary>
/// Two devices open on the same entry: the one that saves second is told, instead of silently writing
/// over what the first one saved.
/// </summary>
public class JournalVersionTests : IClassFixture<ApiFactory>
{
  private readonly ApiFactory _factory;
  private readonly HttpClient _http;

  public JournalVersionTests(ApiFactory factory)
  {
    _factory = factory;
    _http = factory.CreateClient();
  }

  private static object Entry(string date, string text, int? version = null) => new
  {
    date,
    mood = 3,
    urgeLevel = 5,
    pickups = 0,
    stressLevel = 4,
    dayReflection = text,
    textFormat = "md",
    version,
  };

  private static string Url(Session s, int? id = null) => $"/api/users/{s.UserId}/journals" + (id.HasValue ? $"/{id}" : "");

  private async Task<JsonElement> CreateAsync(Session s, string date, string text)
  {
    HttpResponseMessage res = await _http.SendAuthed(HttpMethod.Post, Url(s), s.Token, Entry(date, text));
    res.ShouldBe(HttpStatusCode.Created);
    return (await res.JsonAsync()).GetProperty("data");
  }

  private async Task<JsonElement> GetAsync(Session s, int id) =>
    (await (await _http.SendAuthed(HttpMethod.Get, Url(s, id), s.Token)).JsonAsync()).GetProperty("data");

  private Task<HttpResponseMessage> PutAsync(Session s, int id, string text, int? version, string date = "2026-11-01") =>
    _http.SendAuthed(HttpMethod.Put, Url(s, id), s.Token, Entry(date, text, version));

  [Fact]
  public async Task A_new_entry_starts_at_version_0_and_every_read_returns_the_version()
  {
    Session s = await _factory.NewUserAsync(_http);
    JsonElement made = await CreateAsync(s, "2026-11-01", "sáng");
    int id = made.GetProperty("journalId").GetInt32();
    Assert.Equal(0, made.GetProperty("version").GetInt32());

    Assert.Equal(0, (await GetAsync(s, id)).GetProperty("version").GetInt32());
    JsonElement list = (await (await _http.SendAuthed(HttpMethod.Get, Url(s), s.Token)).JsonAsync()).GetProperty("data");
    Assert.Equal(0, list.EnumerateArray().Single().GetProperty("version").GetInt32());
  }

  [Fact]
  public async Task A_save_with_the_current_version_goes_through_and_returns_the_next_one()
  {
    Session s = await _factory.NewUserAsync(_http);
    int id = (await CreateAsync(s, "2026-11-01", "sáng")).GetProperty("journalId").GetInt32();

    HttpResponseMessage res = await PutAsync(s, id, "sáng, trưa", version: 0);
    res.ShouldBe(HttpStatusCode.OK);
    JsonElement saved = (await res.JsonAsync()).GetProperty("data");
    Assert.Equal(1, saved.GetProperty("version").GetInt32());
    Assert.Equal("sáng, trưa", saved.GetProperty("dayReflection").GetString());
    Assert.Equal(1, (await GetAsync(s, id)).GetProperty("version").GetInt32());
  }

  [Fact]
  public async Task One_device_saving_again_and_again_never_conflicts_with_itself()
  {
    Session s = await _factory.NewUserAsync(_http);
    int id = (await CreateAsync(s, "2026-11-01", "a")).GetProperty("journalId").GetInt32();

    int version = 0;
    for (int i = 0; i < 6; i++)
    {
      // The same text twice in a row as well: a save that changes nothing still moves the version on.
      HttpResponseMessage res = await PutAsync(s, id, "a" + new string('b', i / 2), version);
      res.ShouldBe(HttpStatusCode.OK);
      version = (await res.JsonAsync()).GetProperty("data").GetProperty("version").GetInt32();
      Assert.Equal(i + 1, version);
    }
  }

  [Fact]
  public async Task The_device_that_saves_second_gets_409_with_the_entry_as_it_is_now_and_nothing_is_lost()
  {
    Session s = await _factory.NewUserAsync(_http);
    int id = (await CreateAsync(s, "2026-11-01", "bản gốc")).GetProperty("journalId").GetInt32();
    // Both devices opened the entry at version 0.
    (await PutAsync(s, id, "viết trên điện thoại", version: 0)).ShouldBe(HttpStatusCode.OK);

    HttpResponseMessage res = await PutAsync(s, id, "viết trên máy tính", version: 0);
    res.ShouldBe(HttpStatusCode.Conflict);
    JsonElement body = await res.JsonAsync();
    Assert.Equal("VersionConflict", body.GetProperty("code").GetString());
    JsonElement theirs = body.GetProperty("data");
    Assert.Equal("viết trên điện thoại", theirs.GetProperty("dayReflection").GetString());
    Assert.Equal(1, theirs.GetProperty("version").GetInt32());
    Assert.Equal(id, theirs.GetProperty("journalId").GetInt32());

    // The server still has the first device's words, untouched.
    JsonElement now = await GetAsync(s, id);
    Assert.Equal("viết trên điện thoại", now.GetProperty("dayReflection").GetString());
    Assert.Equal(1, now.GetProperty("version").GetInt32());

    // "Use the version on this device": the same words again, on top of the version just shown.
    (await PutAsync(s, id, "viết trên máy tính", version: 1)).ShouldBe(HttpStatusCode.OK);
    now = await GetAsync(s, id);
    Assert.Equal("viết trên máy tính", now.GetProperty("dayReflection").GetString());
    Assert.Equal(2, now.GetProperty("version").GetInt32());
  }

  [Fact]
  public async Task A_version_from_the_future_is_a_conflict_too()
  {
    Session s = await _factory.NewUserAsync(_http);
    int id = (await CreateAsync(s, "2026-11-01", "bản gốc")).GetProperty("journalId").GetInt32();
    (await PutAsync(s, id, "x", version: 7)).ShouldBe(HttpStatusCode.Conflict);
    Assert.Equal("bản gốc", (await GetAsync(s, id)).GetProperty("dayReflection").GetString());
  }

  [Fact]
  public async Task An_older_web_app_that_sends_no_version_still_saves_and_moves_the_version_on()
  {
    Session s = await _factory.NewUserAsync(_http);
    int id = (await CreateAsync(s, "2026-11-01", "bản gốc")).GetProperty("journalId").GetInt32();
    (await PutAsync(s, id, "máy mới", version: 0)).ShouldBe(HttpStatusCode.OK);

    // Exactly what the app from before this change sends: no "version" at all.
    HttpResponseMessage res = await _http.SendAuthed(HttpMethod.Put, Url(s, id), s.Token, ApiClient.Journal("2026-11-01", mood: 5));
    res.ShouldBe(HttpStatusCode.OK);
    JsonElement now = await GetAsync(s, id);
    Assert.Equal(5, now.GetProperty("mood").GetInt32());
    Assert.Equal(2, now.GetProperty("version").GetInt32());

    // So a newer app that had the entry open notices the old app's save.
    (await PutAsync(s, id, "máy mới, viết tiếp", version: 1)).ShouldBe(HttpStatusCode.Conflict);
  }

  [Fact]
  public async Task A_stale_version_is_refused_before_anything_else_is_looked_at()
  {
    Session s = await _factory.NewUserAsync(_http);
    await CreateAsync(s, "2026-11-02", "ngày khác");
    int id = (await CreateAsync(s, "2026-11-01", "bản gốc")).GetProperty("journalId").GetInt32();
    (await PutAsync(s, id, "sửa", version: 0)).ShouldBe(HttpStatusCode.OK);

    // Stale and moving onto a taken date: the answer is the version conflict (with the entry to show).
    HttpResponseMessage res = await PutAsync(s, id, "sửa nữa", version: 0, date: "2026-11-02");
    res.ShouldBe(HttpStatusCode.Conflict);
    Assert.Equal("VersionConflict", await res.CodeAsync());

    // With the right version the date clash is reported as before, and the version does not move.
    res = await PutAsync(s, id, "sửa nữa", version: 1, date: "2026-11-02");
    res.ShouldBe(HttpStatusCode.Conflict);
    Assert.Equal("DuplicateDate", await res.CodeAsync());
    Assert.Equal(1, (await GetAsync(s, id)).GetProperty("version").GetInt32());
  }

  [Fact]
  public async Task Two_saves_sent_at_the_same_moment_with_the_same_version_one_wins_and_the_other_is_409()
  {
    Session s = await _factory.NewUserAsync(_http);
    int id = (await CreateAsync(s, "2026-11-01", "bản gốc")).GetProperty("journalId").GetInt32();

    for (int round = 0; round < 5; round++)
    {
      int version = (await GetAsync(s, id)).GetProperty("version").GetInt32();
      HttpResponseMessage[] both = await Task.WhenAll(
        PutAsync(s, id, $"máy A lượt {round}", version),
        PutAsync(s, id, $"máy B lượt {round}", version));

      Assert.Equal(1, both.Count(r => r.StatusCode == HttpStatusCode.OK));
      HttpResponseMessage lost = both.Single(r => r.StatusCode != HttpStatusCode.OK);
      lost.ShouldBe(HttpStatusCode.Conflict);
      Assert.Equal("VersionConflict", await lost.CodeAsync());

      // The loser is shown what the winner wrote.
      string won = (await both.Single(r => r.StatusCode == HttpStatusCode.OK).JsonAsync()).GetProperty("data").GetProperty("dayReflection").GetString();
      Assert.Equal(won, (await lost.JsonAsync()).GetProperty("data").GetProperty("dayReflection").GetString());
      Assert.Equal(version + 1, (await GetAsync(s, id)).GetProperty("version").GetInt32());
    }
  }

  [Fact]
  public async Task A_row_written_before_the_column_existed_is_version_0_and_can_be_saved()
  {
    Session s = await _factory.NewUserAsync(_http);
    // The way the migration leaves old rows: nothing names Version, the column default fills it in.
    await _factory.WithDbAsync(db => db.Database.ExecuteSqlInterpolatedAsync(
      $"INSERT INTO Journals (Date, Mood, UrgeLevel, Pickups, DayReflection, UserId) VALUES ({"2026-11-01"}, {3}, {5}, {0}, {"viết từ trước"}, {s.UserId})"));
    int id = 0;
    await _factory.WithDbAsync(async db => id = (await db.Journals.SingleAsync(j => j.UserId == s.UserId)).JournalId);

    Assert.Equal(0, (await GetAsync(s, id)).GetProperty("version").GetInt32());
    (await PutAsync(s, id, "viết từ trước, sửa sau", version: 0)).ShouldBe(HttpStatusCode.OK);
  }

  [Fact]
  public async Task Someone_else_cannot_learn_an_entry_through_a_conflict()
  {
    Session owner = await _factory.NewUserAsync(_http);
    Session other = await _factory.NewUserAsync(_http);
    int id = (await CreateAsync(owner, "2026-11-01", "riêng tư")).GetProperty("journalId").GetInt32();

    HttpResponseMessage res = await _http.SendAuthed(HttpMethod.Put, Url(other, id), other.Token, Entry("2026-11-01", "x", version: 9));
    res.ShouldBe(HttpStatusCode.NotFound);
    Assert.DoesNotContain("riêng tư", await res.Content.ReadAsStringAsync());
  }

  [Fact]
  public async Task A_negative_version_is_400()
  {
    Session s = await _factory.NewUserAsync(_http);
    int id = (await CreateAsync(s, "2026-11-01", "a")).GetProperty("journalId").GetInt32();
    (await PutAsync(s, id, "b", version: -1)).ShouldBe(HttpStatusCode.BadRequest);
  }
}
