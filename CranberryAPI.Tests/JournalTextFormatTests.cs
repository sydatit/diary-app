using System.Net;
using System.Text.Json;
using CranberryAPI.Models;
using CranberryAPI.Tests.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace CranberryAPI.Tests;

/// <summary>Each entry says whether its texts are plain (old text boxes) or Markdown (rich editor).</summary>
public class JournalTextFormatTests : IClassFixture<ApiFactory>
{
  private readonly ApiFactory _factory;
  private readonly HttpClient _http;

  public JournalTextFormatTests(ApiFactory factory)
  {
    _factory = factory;
    _http = factory.CreateClient();
  }

  private static object Entry(string date, string text, string textFormat) => new
  {
    date,
    mood = 3,
    urgeLevel = 5,
    pickups = 0,
    stressLevel = 4,
    dayReflection = text,
    gratitude = text,
    textFormat,
  };

  private async Task<int> CreateAsync(Session s, object body)
  {
    HttpResponseMessage res = await _http.SendAuthed(HttpMethod.Post, $"/api/users/{s.UserId}/journals", s.Token, body);
    res.ShouldBe(HttpStatusCode.Created);
    return (await res.JsonAsync()).GetProperty("data").GetProperty("journalId").GetInt32();
  }

  private async Task<JsonElement> GetAsync(Session s, int id) =>
    (await (await _http.SendAuthed(HttpMethod.Get, $"/api/users/{s.UserId}/journals/{id}", s.Token)).JsonAsync()).GetProperty("data");

  [Fact]
  public async Task A_row_written_before_the_column_existed_reads_as_plain()
  {
    Session s = await _factory.NewUserAsync(_http);
    // The way the migration leaves old rows: nothing names TextFormat, the column default fills it in.
    await _factory.WithDbAsync(db => db.Database.ExecuteSqlInterpolatedAsync(
      $"INSERT INTO Journals (Date, Mood, UrgeLevel, Pickups, DayReflection, UserId) VALUES ({"2026-10-01"}, {3}, {5}, {0}, {"- viết từ trước *khi* có cột"}, {s.UserId})"));

    JsonElement list = (await (await _http.SendAuthed(HttpMethod.Get, $"/api/users/{s.UserId}/journals", s.Token)).JsonAsync()).GetProperty("data");
    JsonElement old = list.EnumerateArray().Single();
    Assert.Equal("plain", old.GetProperty("textFormat").GetString());
    Assert.Equal("- viết từ trước *khi* có cột", old.GetProperty("dayReflection").GetString());
  }

  [Fact]
  public async Task An_entry_saved_without_a_format_is_plain()
  {
    Session s = await _factory.NewUserAsync(_http);
    int id = await CreateAsync(s, ApiClient.Journal("2026-10-02"));
    Assert.Equal("plain", (await GetAsync(s, id)).GetProperty("textFormat").GetString());
  }

  [Fact]
  public async Task Markdown_is_stored_and_read_back_exactly()
  {
    const string md = "# Hôm nay\n\n- **đi bộ** 30 phút\n- [x] gọi cho mẹ\n\n> Biết ơn vì _trời đẹp_ ~~mưa~~";
    Session s = await _factory.NewUserAsync(_http);
    int id = await CreateAsync(s, Entry("2026-10-03", md, "md"));

    JsonElement got = await GetAsync(s, id);
    Assert.Equal("md", got.GetProperty("textFormat").GetString());
    Assert.Equal(md, got.GetProperty("dayReflection").GetString());
    Assert.Equal(md, got.GetProperty("gratitude").GetString());
  }

  [Fact]
  public async Task Saving_a_plain_entry_from_the_rich_editor_turns_it_into_markdown()
  {
    Session s = await _factory.NewUserAsync(_http);
    int id = await CreateAsync(s, Entry("2026-10-04", "dòng 1\ndòng 2", "plain"));

    (await _http.SendAuthed(HttpMethod.Put, $"/api/users/{s.UserId}/journals/{id}", s.Token, Entry("2026-10-04", "dòng 1\n\ndòng 2", "md"))).ShouldBe(HttpStatusCode.NoContent);

    JsonElement got = await GetAsync(s, id);
    Assert.Equal("md", got.GetProperty("textFormat").GetString());
    Assert.Equal("dòng 1\n\ndòng 2", got.GetProperty("dayReflection").GetString());
  }

  [Fact]
  public async Task An_older_web_app_that_sends_no_format_does_not_change_the_format_of_an_entry()
  {
    Session s = await _factory.NewUserAsync(_http);
    int id = await CreateAsync(s, Entry("2026-10-05", "**đậm**", "md"));

    (await _http.SendAuthed(HttpMethod.Put, $"/api/users/{s.UserId}/journals/{id}", s.Token, ApiClient.Journal("2026-10-05", mood: 5))).ShouldBe(HttpStatusCode.NoContent);

    JsonElement got = await GetAsync(s, id);
    Assert.Equal("md", got.GetProperty("textFormat").GetString());
    Assert.Equal(5, got.GetProperty("mood").GetInt32());
  }

  [Theory]
  [InlineData("html")]
  [InlineData("MD")]
  [InlineData("")]
  [InlineData(" md")]
  [InlineData("markdown")]
  public async Task An_unknown_format_is_refused_and_nothing_is_saved(string format)
  {
    Session s = await _factory.NewUserAsync(_http);
    (await _http.SendAuthed(HttpMethod.Post, $"/api/users/{s.UserId}/journals", s.Token, Entry("2026-10-06", "x", format))).ShouldBe(HttpStatusCode.BadRequest);

    int id = await CreateAsync(s, Entry("2026-10-07", "giữ nguyên", "plain"));
    (await _http.SendAuthed(HttpMethod.Put, $"/api/users/{s.UserId}/journals/{id}", s.Token, Entry("2026-10-07", "đổi", format))).ShouldBe(HttpStatusCode.BadRequest);

    JsonElement got = await GetAsync(s, id);
    Assert.Equal("plain", got.GetProperty("textFormat").GetString());
    Assert.Equal("giữ nguyên", got.GetProperty("dayReflection").GetString());
    await _factory.WithDbAsync(async db => Assert.Equal(1, await db.Journals.CountAsync(j => j.UserId == s.UserId)));
  }

  [Fact]
  public async Task Texts_may_be_longer_than_before_to_leave_room_for_markdown_marks()
  {
    Session s = await _factory.NewUserAsync(_http);
    // Over the old limits (4000 / 2000), inside the new ones.
    var roomy = new { date = "2026-10-08", mood = 3, urgeLevel = 5, pickups = 0, dayReflection = new string('a', JournalInputDto.MaxDayReflection), gratitude = new string('b', JournalInputDto.MaxShortText), textFormat = "md" };
    int id = await CreateAsync(s, roomy);
    Assert.Equal(JournalInputDto.MaxDayReflection, (await GetAsync(s, id)).GetProperty("dayReflection").GetString().Length);

    var tooLong = new { date = "2026-10-09", mood = 3, urgeLevel = 5, pickups = 0, win = new string('c', JournalInputDto.MaxShortText + 1), textFormat = "md" };
    (await _http.SendAuthed(HttpMethod.Post, $"/api/users/{s.UserId}/journals", s.Token, tooLong)).ShouldBe(HttpStatusCode.BadRequest);
  }
}
