using System.Net;
using CranberryAPI.Models;
using CranberryAPI.Services;
using CranberryAPI.Tests.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace CranberryAPI.Tests;

public class AccountBookkeepingTests : IClassFixture<ApiFactory>
{
  private readonly ApiFactory _factory;
  private readonly HttpClient _http;

  public AccountBookkeepingTests(ApiFactory factory)
  {
    _factory = factory;
    _http = factory.CreateClient();
  }

  private async Task<ApplicationUser> UserAsync(string id)
  {
    ApplicationUser user = null;
    await _factory.WithDbAsync(async db => user = await db.Users.AsNoTracking().SingleAsync(u => u.Id == id));
    return user;
  }

  private Task<HttpResponseMessage> ProfileAsync(Session s) => _http.SendAuthed(HttpMethod.Get, "/api/users/profile", s.Token);

  [Fact]
  public async Task Registering_records_when_the_account_was_made()
  {
    DateTime before = DateTime.UtcNow.AddSeconds(-1);
    Session s = await _factory.NewUserAsync(_http);

    ApplicationUser user = await UserAsync(s.UserId);
    Assert.NotNull(user.CreatedAt);
    Assert.InRange(user.CreatedAt.Value, before, DateTime.UtcNow.AddSeconds(1));
    Assert.Null(user.DisabledAt);
    Assert.False(user.MustChangePassword);
  }

  [Fact]
  public async Task An_authenticated_request_records_activity()
  {
    Session s = await _factory.NewUserAsync(_http);
    Assert.Null((await UserAsync(s.UserId)).LastActiveAt);

    DateTime before = DateTime.UtcNow.AddSeconds(-1);
    (await ProfileAsync(s)).ShouldBe(HttpStatusCode.OK);

    DateTime? seen = (await UserAsync(s.UserId)).LastActiveAt;
    Assert.NotNull(seen);
    Assert.InRange(seen.Value, before, DateTime.UtcNow.AddSeconds(1));
  }

  [Fact]
  public async Task Activity_is_written_at_most_once_per_interval()
  {
    Session s = await _factory.NewUserAsync(_http);
    (await ProfileAsync(s)).ShouldBe(HttpStatusCode.OK);
    DateTime first = (await UserAsync(s.UserId)).LastActiveAt.Value;

    await Task.Delay(30);
    (await ProfileAsync(s)).ShouldBe(HttpStatusCode.OK);
    Assert.Equal(first, (await UserAsync(s.UserId)).LastActiveAt.Value);

    // Once the stored time is older than the interval, the next request refreshes it.
    DateTime stale = DateTime.UtcNow - ActivityTracker.WriteInterval - TimeSpan.FromMinutes(1);
    await _factory.WithDbAsync(async db =>
    {
      ApplicationUser user = await db.Users.SingleAsync(u => u.Id == s.UserId);
      user.LastActiveAt = stale;
      await db.SaveChangesAsync();
    });
    (await ProfileAsync(s)).ShouldBe(HttpStatusCode.OK);
    Assert.True((await UserAsync(s.UserId)).LastActiveAt.Value > stale.AddMinutes(30));
  }

  [Fact]
  public async Task A_rejected_token_records_nothing()
  {
    Session s = await _factory.NewUserAsync(_http);
    (await _http.SendAuthed(HttpMethod.Get, "/api/users/profile", ApiFactory.MintToken(s.UserId, "wrong-stamp"))).ShouldBe(HttpStatusCode.Unauthorized);
    Assert.Null((await UserAsync(s.UserId)).LastActiveAt);
  }

  [Fact]
  public async Task The_profile_does_not_leak_bookkeeping_fields()
  {
    Session s = await _factory.NewUserAsync(_http);
    string body = await (await ProfileAsync(s)).Content.ReadAsStringAsync();
    Assert.DoesNotContain("lastActiveAt", body, StringComparison.OrdinalIgnoreCase);
    Assert.DoesNotContain("mustChangePassword", body, StringComparison.OrdinalIgnoreCase);
    Assert.DoesNotContain("disabledAt", body, StringComparison.OrdinalIgnoreCase);
  }
}
