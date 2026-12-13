using System.Net;
using System.Text.Json;
using CranberryAPI.Models;
using CranberryAPI.Tests.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace CranberryAPI.Tests;

/// <summary>Locking, unlocking and signing an account out everywhere, from the admin area.</summary>
public class AdminLockTests : IClassFixture<ApiFactory>
{
  private readonly ApiFactory _factory;
  private readonly HttpClient _http;

  public AdminLockTests(ApiFactory factory)
  {
    _factory = factory;
    _http = factory.CreateClient();
  }

  private async Task<Session> NewAdminAsync()
  {
    Session admin = await _factory.NewUserAsync(_http);
    await _factory.MakeAdminAsync(admin.UserId);
    return admin;
  }

  private Task<HttpResponseMessage> Act(Session by, string userId, string action) =>
    _http.SendAuthed(HttpMethod.Post, $"/api/admin/users/{userId}/{action}", by?.Token);

  private Task<HttpResponseMessage> ProfileAsync(string token) => _http.SendAuthed(HttpMethod.Get, "/api/users/profile", token);

  private async Task<DateTime?> DisabledAtAsync(string userId)
  {
    DateTime? value = null;
    await _factory.WithDbAsync(async db => value = (await db.Users.AsNoTracking().SingleAsync(u => u.Id == userId)).DisabledAt);
    return value;
  }

  [Fact]
  public async Task A_locked_account_cannot_sign_in_and_its_tokens_stop_working()
  {
    Session admin = await NewAdminAsync();
    Session user = await _factory.NewUserAsync(_http);
    (await ProfileAsync(user.Token)).ShouldBe(HttpStatusCode.OK);

    HttpResponseMessage locked = await Act(admin, user.UserId, "lock");
    locked.ShouldBe(HttpStatusCode.OK);
    Assert.EndsWith("Z", (await locked.JsonAsync()).GetProperty("disabledAt").GetString());

    // The token it already had: refused everywhere.
    (await ProfileAsync(user.Token)).ShouldBe(HttpStatusCode.Unauthorized);
    (await _http.SendAuthed(HttpMethod.Get, $"/api/users/{user.UserId}/journals", user.Token)).ShouldBe(HttpStatusCode.Unauthorized);
    (await _http.SendAuthed(HttpMethod.Post, "/api/users/change-password", user.Token, new { currentPassword = user.Password, newPassword = "Another-Passw0rd" }))
      .ShouldBe(HttpStatusCode.Unauthorized);

    // Signing in with the right password: refused, with a reason of its own.
    HttpResponseMessage signIn = await _http.SignInAsync(user.Email, user.Password);
    signIn.ShouldBe(HttpStatusCode.Forbidden);
    JsonElement body = await signIn.JsonAsync();
    Assert.Equal("AccountDisabled", body.GetProperty("code").GetString());
    Assert.False(body.TryGetProperty("token", out _));
  }

  [Fact]
  public async Task A_wrong_password_does_not_reveal_that_the_account_is_locked()
  {
    Session admin = await NewAdminAsync();
    Session user = await _factory.NewUserAsync(_http);
    (await Act(admin, user.UserId, "lock")).ShouldBe(HttpStatusCode.OK);

    HttpResponseMessage signIn = await _http.SignInAsync(user.Email, "not-the-password");
    signIn.ShouldBe(HttpStatusCode.BadRequest);
    Assert.Null(await signIn.CodeAsync());
  }

  [Fact]
  public async Task A_token_minted_while_locked_is_refused_even_with_the_current_stamp()
  {
    Session admin = await NewAdminAsync();
    Session user = await _factory.NewUserAsync(_http);
    (await Act(admin, user.UserId, "lock")).ShouldBe(HttpStatusCode.OK);

    string stamp = null;
    await _factory.WithDbAsync(async db => stamp = (await db.Users.AsNoTracking().SingleAsync(u => u.Id == user.UserId)).SecurityStamp);
    (await ProfileAsync(ApiFactory.MintToken(user.UserId, stamp))).ShouldBe(HttpStatusCode.Unauthorized);
  }

  [Fact]
  public async Task Unlocking_lets_the_account_sign_in_again_but_old_tokens_stay_dead()
  {
    Session admin = await NewAdminAsync();
    Session user = await _factory.NewUserAsync(_http);
    (await Act(admin, user.UserId, "lock")).ShouldBe(HttpStatusCode.OK);

    (await Act(admin, user.UserId, "unlock")).ShouldBe(HttpStatusCode.OK);
    Assert.Null(await DisabledAtAsync(user.UserId));

    (await ProfileAsync(user.Token)).ShouldBe(HttpStatusCode.Unauthorized);
    HttpResponseMessage signIn = await _http.SignInAsync(user.Email, user.Password);
    signIn.ShouldBe(HttpStatusCode.OK);
    (await ProfileAsync((await signIn.JsonAsync()).GetProperty("token").GetString())).ShouldBe(HttpStatusCode.OK);

    // Unlocking an account that is not locked changes nothing and is not an error.
    (await Act(admin, user.UserId, "unlock")).ShouldBe(HttpStatusCode.OK);
  }

  [Fact]
  public async Task Locking_twice_keeps_the_day_it_was_first_locked()
  {
    Session admin = await NewAdminAsync();
    Session user = await _factory.NewUserAsync(_http);
    (await Act(admin, user.UserId, "lock")).ShouldBe(HttpStatusCode.OK);
    var first = new DateTime(2026, 11, 1, 8, 0, 0, DateTimeKind.Utc);
    await _factory.WithDbAsync(async db =>
    {
      (await db.Users.SingleAsync(u => u.Id == user.UserId)).DisabledAt = first;
      await db.SaveChangesAsync();
    });

    (await Act(admin, user.UserId, "lock")).ShouldBe(HttpStatusCode.OK);
    Assert.Equal(first, await DisabledAtAsync(user.UserId));
  }

  [Fact]
  public async Task An_admin_cannot_lock_their_own_account()
  {
    Session admin = await NewAdminAsync();

    HttpResponseMessage res = await Act(admin, admin.UserId, "lock");
    res.ShouldBe(HttpStatusCode.BadRequest);
    Assert.Equal("CannotLockSelf", await res.CodeAsync());
    Assert.Null(await DisabledAtAsync(admin.UserId));
    (await ProfileAsync(admin.Token)).ShouldBe(HttpStatusCode.OK);
  }

  [Fact]
  public async Task A_locked_admin_can_no_longer_act_as_admin()
  {
    Session admin = await NewAdminAsync();
    Session other = await NewAdminAsync();
    (await Act(admin, other.UserId, "lock")).ShouldBe(HttpStatusCode.OK);

    (await _http.SendAuthed(HttpMethod.Get, "/api/admin/users", other.Token)).ShouldBe(HttpStatusCode.Unauthorized);
    (await Act(other, admin.UserId, "lock")).ShouldBe(HttpStatusCode.Unauthorized);
    Assert.Null(await DisabledAtAsync(admin.UserId));
  }

  [Fact]
  public async Task Signing_a_user_out_everywhere_kills_their_tokens_but_not_their_account()
  {
    Session admin = await NewAdminAsync();
    Session user = await _factory.NewUserAsync(_http);
    string secondDevice = (await (await _http.SignInAsync(user.Email, user.Password)).JsonAsync()).GetProperty("token").GetString();

    (await Act(admin, user.UserId, "signout")).ShouldBe(HttpStatusCode.OK);

    (await ProfileAsync(user.Token)).ShouldBe(HttpStatusCode.Unauthorized);
    (await ProfileAsync(secondDevice)).ShouldBe(HttpStatusCode.Unauthorized);
    Assert.Null(await DisabledAtAsync(user.UserId));
    (await _http.SignInAsync(user.Email, user.Password)).ShouldBe(HttpStatusCode.OK);
    // The admin's own session is untouched.
    (await ProfileAsync(admin.Token)).ShouldBe(HttpStatusCode.OK);
  }

  [Theory]
  [InlineData("lock")]
  [InlineData("unlock")]
  [InlineData("signout")]
  public async Task Only_admins_may_do_any_of_it(string action)
  {
    Session user = await _factory.NewUserAsync(_http);
    Session victim = await _factory.NewUserAsync(_http);

    (await Act(null, victim.UserId, action)).ShouldBe(HttpStatusCode.Unauthorized);
    (await Act(user, victim.UserId, action)).ShouldBe(HttpStatusCode.Forbidden);
    // Not even on oneself.
    (await Act(user, user.UserId, action)).ShouldBe(HttpStatusCode.Forbidden);

    Assert.Null(await DisabledAtAsync(victim.UserId));
    (await ProfileAsync(victim.Token)).ShouldBe(HttpStatusCode.OK);
  }

  [Theory]
  [InlineData("lock")]
  [InlineData("unlock")]
  [InlineData("signout")]
  public async Task An_unknown_account_is_a_404(string action)
  {
    Session admin = await NewAdminAsync();
    HttpResponseMessage res = await Act(admin, "no-such-user", action);
    res.ShouldBe(HttpStatusCode.NotFound);
    Assert.Equal("UserNotFound", await res.CodeAsync());
  }

  [Fact]
  public async Task Verifying_the_email_of_a_locked_account_gives_no_token()
  {
    Session admin = await NewAdminAsync();
    string email = ApiClient.NewEmail();
    (await _http.RegisterAsync(email)).EnsureSuccessStatusCode();
    string userId = null;
    await _factory.WithDbAsync(async db => userId = (await db.Users.AsNoTracking().SingleAsync(u => u.Email == email)).Id);
    (await Act(admin, userId, "lock")).ShouldBe(HttpStatusCode.OK);

    HttpResponseMessage res = await _http.VerifyAsync(email, _factory.Email.LatestCode(email));
    res.ShouldBe(HttpStatusCode.Forbidden);
    JsonElement body = await res.JsonAsync();
    Assert.Equal("AccountDisabled", body.GetProperty("code").GetString());
    Assert.False(body.TryGetProperty("token", out _));
  }
}
