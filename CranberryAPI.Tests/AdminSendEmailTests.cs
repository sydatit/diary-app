using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using CranberryAPI.Models;
using CranberryAPI.Tests.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace CranberryAPI.Tests;

/// <summary>
/// The two emails an admin can have sent to an account: a password reset code and the verification code.
/// The code goes to the account's mailbox; the admin never gets to see it.
/// </summary>
public class AdminSendEmailTests : IClassFixture<ApiFactory>
{
  private const string Reset = "send-password-reset";
  private const string Verification = "resend-verification";

  private readonly ApiFactory _factory;
  private readonly HttpClient _http;

  public AdminSendEmailTests(ApiFactory factory)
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

  private Task EditUserAsync(string email, Action<ApplicationUser> edit) =>
    _factory.WithDbAsync(async db =>
    {
      edit(await db.Users.SingleAsync(u => u.Email == email));
      await db.SaveChangesAsync();
    });

  /// <summary>Registered, not verified, and the wait since the registration email is over.</summary>
  private async Task<(string Email, string UserId)> NewUnverifiedAsync()
  {
    string email = ApiClient.NewEmail();
    (await _http.RegisterAsync(email)).EnsureSuccessStatusCode();
    await EditUserAsync(email, u => u.EmailCodeSentAt = DateTime.UtcNow.AddMinutes(-2));
    string id = null;
    await _factory.WithDbAsync(async db => id = (await db.Users.AsNoTracking().SingleAsync(u => u.Email == email)).Id);
    return (email, id);
  }

  private async Task<JsonElement> NewestLogLineAsync(Session admin)
  {
    HttpResponseMessage res = await _http.SendAuthed(HttpMethod.Get, "/api/admin/audit", admin.Token);
    res.ShouldBe(HttpStatusCode.OK);
    return (await res.JsonAsync()).GetProperty("data").GetProperty("items")[0];
  }

  /// <summary>Everything the admin can read after the fact: the user list and the log.</summary>
  private async Task<string> EverythingTheAdminSeesAsync(Session admin)
  {
    string users = await (await _http.SendAuthed(HttpMethod.Get, "/api/admin/users?pageSize=100", admin.Token)).Content.ReadAsStringAsync();
    string log = await (await _http.SendAuthed(HttpMethod.Get, "/api/admin/audit?pageSize=100", admin.Token)).Content.ReadAsStringAsync();
    return users + log;
  }

  [Fact]
  public async Task Sending_a_password_reset_puts_the_code_in_the_users_mailbox_and_nowhere_the_admin_can_see()
  {
    Session admin = await NewAdminAsync();
    Session user = await _factory.NewUserAsync(_http);
    int before = _factory.Email.CountTo(user.Email);

    HttpResponseMessage res = await Act(admin, user.UserId, Reset);
    res.ShouldBe(HttpStatusCode.OK);

    Assert.Equal(before + 1, _factory.Email.CountTo(user.Email));
    Assert.Equal(0, _factory.Email.Sent.Count(m => m.To == admin.Email && m.Subject.Contains("đặt lại")));
    string code = _factory.Email.LatestCode(user.Email);
    Assert.Matches(@"^\d{6}$", code);
    Assert.DoesNotContain(code, await res.Content.ReadAsStringAsync());
    Assert.DoesNotContain(code, await EverythingTheAdminSeesAsync(admin));

    JsonElement line = await NewestLogLineAsync(admin);
    Assert.Equal("SendPasswordReset", line.GetProperty("action").GetString());
    Assert.Equal(admin.Email, line.GetProperty("actorEmail").GetString());
    Assert.Equal(user.Email, line.GetProperty("targetEmail").GetString());

    // Nothing has changed for the user until they use the code themselves.
    (await _http.SendAuthed(HttpMethod.Get, "/api/users/profile", user.Token)).ShouldBe(HttpStatusCode.OK);
    (await _http.PostAsJsonAsync("/api/users/reset-password", new { email = user.Email, code, newPassword = "N3w-Passw0rd!" })).ShouldBe(HttpStatusCode.OK);
    (await _http.SignInAsync(user.Email, "N3w-Passw0rd!")).ShouldBe(HttpStatusCode.OK);
  }

  [Fact]
  public async Task A_second_password_reset_right_away_is_refused_and_sends_nothing()
  {
    Session admin = await NewAdminAsync();
    Session user = await _factory.NewUserAsync(_http);
    (await Act(admin, user.UserId, Reset)).ShouldBe(HttpStatusCode.OK);
    int sent = _factory.Email.CountTo(user.Email);

    HttpResponseMessage res = await Act(admin, user.UserId, Reset);
    res.ShouldBe((HttpStatusCode)429);
    JsonElement body = await res.JsonAsync();
    Assert.Equal("TooSoon", body.GetProperty("code").GetString());
    Assert.True(body.GetProperty("retryAfter").GetInt32() > 0);
    Assert.Equal(sent, _factory.Email.CountTo(user.Email));
  }

  [Fact]
  public async Task A_locked_account_is_not_sent_a_password_reset()
  {
    Session admin = await NewAdminAsync();
    Session user = await _factory.NewUserAsync(_http);
    (await Act(admin, user.UserId, "lock")).ShouldBe(HttpStatusCode.OK);
    int sent = _factory.Email.CountTo(user.Email);

    HttpResponseMessage res = await Act(admin, user.UserId, Reset);
    res.ShouldBe(HttpStatusCode.Conflict);
    Assert.Equal("AccountLocked", await res.CodeAsync());
    Assert.Equal(sent, _factory.Email.CountTo(user.Email));
    Assert.Equal("LockUser", (await NewestLogLineAsync(admin)).GetProperty("action").GetString());
  }

  [Fact]
  public async Task Resending_the_verification_code_puts_it_in_the_users_mailbox_and_nowhere_the_admin_can_see()
  {
    Session admin = await NewAdminAsync();
    (string email, string userId) = await NewUnverifiedAsync();
    string first = _factory.Email.LatestCode(email);

    HttpResponseMessage res = await Act(admin, userId, Verification);
    res.ShouldBe(HttpStatusCode.OK);

    Assert.Equal(2, _factory.Email.CountTo(email));
    string code = _factory.Email.LatestCode(email);
    Assert.DoesNotContain(code, await res.Content.ReadAsStringAsync());
    Assert.DoesNotContain(code, await EverythingTheAdminSeesAsync(admin));

    JsonElement line = await NewestLogLineAsync(admin);
    Assert.Equal("ResendVerification", line.GetProperty("action").GetString());
    Assert.Equal(email, line.GetProperty("targetEmail").GetString());

    // The admin did not verify the account: only the code from the email does.
    (await _http.SignInAsync(email)).ShouldBe(HttpStatusCode.Forbidden);
    if (first != code) Assert.Equal("Invalid", await (await _http.VerifyAsync(email, first)).CodeAsync());
    (await _http.VerifyAsync(email, code)).ShouldBe(HttpStatusCode.OK);
  }

  [Fact]
  public async Task A_verified_account_is_not_sent_a_verification_code()
  {
    Session admin = await NewAdminAsync();
    Session user = await _factory.NewUserAsync(_http);
    int sent = _factory.Email.CountTo(user.Email);

    HttpResponseMessage res = await Act(admin, user.UserId, Verification);
    res.ShouldBe(HttpStatusCode.Conflict);
    Assert.Equal("AlreadyVerified", await res.CodeAsync());
    Assert.Equal(sent, _factory.Email.CountTo(user.Email));
  }

  [Fact]
  public async Task A_verification_code_right_after_another_is_refused_and_sends_nothing()
  {
    Session admin = await NewAdminAsync();
    string email = ApiClient.NewEmail();
    (await _http.RegisterAsync(email)).EnsureSuccessStatusCode();
    string userId = null;
    await _factory.WithDbAsync(async db => userId = (await db.Users.AsNoTracking().SingleAsync(u => u.Email == email)).Id);

    HttpResponseMessage res = await Act(admin, userId, Verification);
    res.ShouldBe((HttpStatusCode)429);
    Assert.Equal("TooSoon", await res.CodeAsync());
    Assert.Equal(1, _factory.Email.CountTo(email));
  }

  [Theory]
  [InlineData(Reset)]
  [InlineData(Verification)]
  public async Task Only_admins_may_have_these_emails_sent(string action)
  {
    Session user = await _factory.NewUserAsync(_http);
    (string email, string victimId) = await NewUnverifiedAsync();
    int sent = _factory.Email.CountTo(email);

    (await Act(null, victimId, action)).ShouldBe(HttpStatusCode.Unauthorized);
    (await Act(user, victimId, action)).ShouldBe(HttpStatusCode.Forbidden);
    (await Act(user, user.UserId, action)).ShouldBe(HttpStatusCode.Forbidden);

    Assert.Equal(sent, _factory.Email.CountTo(email));
  }

  [Theory]
  [InlineData(Reset)]
  [InlineData(Verification)]
  public async Task An_unknown_account_is_a_404(string action)
  {
    Session admin = await NewAdminAsync();
    HttpResponseMessage res = await Act(admin, "no-such-user", action);
    res.ShouldBe(HttpStatusCode.NotFound);
    Assert.Equal("UserNotFound", await res.CodeAsync());
  }
}
