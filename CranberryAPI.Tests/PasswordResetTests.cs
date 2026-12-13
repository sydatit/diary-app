using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using CranberryAPI.Tests.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace CranberryAPI.Tests;

/// <summary>Forgotten password: a code by email, a new password, and every old session gone.</summary>
public class PasswordResetTests : IClassFixture<ApiFactory>
{
  private const string NewPassword = "N3w-Passw0rd!";

  private readonly ApiFactory _factory;
  private readonly HttpClient _http;

  public PasswordResetTests(ApiFactory factory)
  {
    _factory = factory;
    _http = factory.CreateClient();
  }

  private Task<HttpResponseMessage> ForgotAsync(string email) =>
    _http.PostAsJsonAsync("/api/users/forgot-password", new { email });

  private Task<HttpResponseMessage> ResetAsync(string email, string code, string newPassword = NewPassword) =>
    _http.PostAsJsonAsync("/api/users/reset-password", new { email, code, newPassword });

  private Task<HttpResponseMessage> ProfileAsync(string token) => _http.SendAuthed(HttpMethod.Get, "/api/users/profile", token);

  private static string Other(string code) => code == "000000" ? "111111" : "000000";

  /// <summary>A verified user who has asked for a reset code; returns the code from the fake mailbox.</summary>
  private async Task<(Session User, string Code)> UserWithCodeAsync()
  {
    Session user = await _factory.NewUserAsync(_http);
    (await ForgotAsync(user.Email)).ShouldBe(HttpStatusCode.OK);
    return (user, _factory.Email.LatestCode(user.Email));
  }

  private Task EditUserAsync(string email, Action<CranberryAPI.Models.ApplicationUser> edit) =>
    _factory.WithDbAsync(async db =>
    {
      edit(await db.Users.SingleAsync(u => u.Email == email));
      await db.SaveChangesAsync();
    });

  private static async Task ShouldBeRefusedAsync(HttpResponseMessage res)
  {
    res.ShouldBe(HttpStatusCode.BadRequest);
    Assert.Equal("InvalidOrExpired", await res.CodeAsync());
  }

  [Fact]
  public async Task The_emailed_code_sets_a_new_password_and_kills_every_old_session()
  {
    Session user = await _factory.NewUserAsync(_http);
    string secondDevice = (await (await _http.SignInAsync(user.Email)).JsonAsync()).GetProperty("token").GetString();

    (await ForgotAsync(user.Email)).ShouldBe(HttpStatusCode.OK);
    SentEmail mail = _factory.Email.Sent.Last(m => m.To == user.Email);
    Assert.Equal("Mã đặt lại mật khẩu Unplug", mail.Subject);
    Assert.Contains("Quên mật khẩu?", mail.Body);

    HttpResponseMessage res = await ResetAsync(user.Email, _factory.Email.LatestCode(user.Email));
    res.ShouldBe(HttpStatusCode.OK);
    // Nobody is signed in by this: the new password has to be typed at sign-in.
    Assert.False((await res.JsonAsync()).TryGetProperty("token", out _));

    (await ProfileAsync(user.Token)).ShouldBe(HttpStatusCode.Unauthorized);
    (await ProfileAsync(secondDevice)).ShouldBe(HttpStatusCode.Unauthorized);
    (await _http.SignInAsync(user.Email, user.Password)).ShouldBe(HttpStatusCode.BadRequest);

    HttpResponseMessage signIn = await _http.SignInAsync(user.Email, NewPassword);
    signIn.ShouldBe(HttpStatusCode.OK);
    (await ProfileAsync((await signIn.JsonAsync()).GetProperty("token").GetString())).ShouldBe(HttpStatusCode.OK);
  }

  [Fact]
  public async Task Asking_for_an_unknown_email_answers_exactly_like_a_known_one_and_sends_nothing()
  {
    Session user = await _factory.NewUserAsync(_http);
    string unknown = ApiClient.NewEmail();

    HttpResponseMessage known = await ForgotAsync(user.Email);
    HttpResponseMessage missing = await ForgotAsync(unknown);

    known.ShouldBe(HttpStatusCode.OK);
    missing.ShouldBe(HttpStatusCode.OK);
    Assert.Equal(await known.Content.ReadAsStringAsync(), await missing.Content.ReadAsStringAsync());
    Assert.Equal(0, _factory.Email.CountTo(unknown));
  }

  [Fact]
  public async Task Resetting_an_unknown_email_answers_exactly_like_a_wrong_code()
  {
    (Session user, string code) = await UserWithCodeAsync();

    HttpResponseMessage wrong = await ResetAsync(user.Email, Other(code));
    HttpResponseMessage missing = await ResetAsync(ApiClient.NewEmail(), "123456");

    await ShouldBeRefusedAsync(wrong);
    await ShouldBeRefusedAsync(missing);
    Assert.Equal(await wrong.Content.ReadAsStringAsync(), await missing.Content.ReadAsStringAsync());
  }

  [Fact]
  public async Task A_wrong_code_changes_nothing()
  {
    (Session user, string code) = await UserWithCodeAsync();

    await ShouldBeRefusedAsync(await ResetAsync(user.Email, Other(code)));

    (await ProfileAsync(user.Token)).ShouldBe(HttpStatusCode.OK);
    (await _http.SignInAsync(user.Email, user.Password)).ShouldBe(HttpStatusCode.OK);
    (await _http.SignInAsync(user.Email, NewPassword)).ShouldBe(HttpStatusCode.BadRequest);
  }

  [Fact]
  public async Task An_expired_code_is_refused()
  {
    (Session user, string code) = await UserWithCodeAsync();
    await EditUserAsync(user.Email, u => u.PasswordResetExpiresAt = DateTime.UtcNow.AddMinutes(-1));

    await ShouldBeRefusedAsync(await ResetAsync(user.Email, code));
    (await _http.SignInAsync(user.Email, user.Password)).ShouldBe(HttpStatusCode.OK);
  }

  [Fact]
  public async Task Five_wrong_codes_lock_the_code_even_for_the_right_one()
  {
    (Session user, string code) = await UserWithCodeAsync();

    for (int i = 0; i < 5; i++) await ShouldBeRefusedAsync(await ResetAsync(user.Email, Other(code)));

    await ShouldBeRefusedAsync(await ResetAsync(user.Email, code));
    (await _http.SignInAsync(user.Email, user.Password)).ShouldBe(HttpStatusCode.OK);
  }

  [Fact]
  public async Task Asking_again_too_soon_sends_no_second_email_and_says_nothing_about_it()
  {
    (Session user, string code) = await UserWithCodeAsync();
    int sent = _factory.Email.CountTo(user.Email);

    HttpResponseMessage again = await ForgotAsync(user.Email);
    again.ShouldBe(HttpStatusCode.OK);
    Assert.False((await again.JsonAsync()).TryGetProperty("retryAfter", out _));
    Assert.Equal(sent, _factory.Email.CountTo(user.Email));

    // The code from the first email is still the good one.
    (await ResetAsync(user.Email, code)).ShouldBe(HttpStatusCode.OK);
  }

  [Fact]
  public async Task Asking_again_after_the_wait_sends_a_new_code_and_the_old_one_is_dead()
  {
    (Session user, string first) = await UserWithCodeAsync();
    int sent = _factory.Email.CountTo(user.Email);
    await EditUserAsync(user.Email, u => u.PasswordResetSentAt = DateTime.UtcNow.AddMinutes(-2));

    (await ForgotAsync(user.Email)).ShouldBe(HttpStatusCode.OK);
    Assert.Equal(sent + 1, _factory.Email.CountTo(user.Email));
    string second = _factory.Email.LatestCode(user.Email);

    if (first != second) await ShouldBeRefusedAsync(await ResetAsync(user.Email, first));
    (await ResetAsync(user.Email, second)).ShouldBe(HttpStatusCode.OK);
  }

  [Fact]
  public async Task A_code_works_once()
  {
    (Session user, string code) = await UserWithCodeAsync();
    (await ResetAsync(user.Email, code)).ShouldBe(HttpStatusCode.OK);

    await ShouldBeRefusedAsync(await ResetAsync(user.Email, code, "An0ther-Passw0rd!"));
    (await _http.SignInAsync(user.Email, NewPassword)).ShouldBe(HttpStatusCode.OK);
  }

  [Fact]
  public async Task A_locked_account_gets_no_code_and_the_same_answer()
  {
    Session user = await _factory.NewUserAsync(_http);
    HttpResponseMessage normal = await ForgotAsync((await _factory.NewUserAsync(_http)).Email);
    int sent = _factory.Email.CountTo(user.Email);
    await EditUserAsync(user.Email, u => u.DisabledAt = DateTime.UtcNow);

    HttpResponseMessage res = await ForgotAsync(user.Email);
    res.ShouldBe(HttpStatusCode.OK);
    Assert.Equal(await normal.Content.ReadAsStringAsync(), await res.Content.ReadAsStringAsync());
    Assert.Equal(sent, _factory.Email.CountTo(user.Email));
  }

  [Fact]
  public async Task A_code_sent_before_the_account_was_locked_no_longer_works()
  {
    (Session user, string code) = await UserWithCodeAsync();
    await EditUserAsync(user.Email, u => u.DisabledAt = DateTime.UtcNow);

    await ShouldBeRefusedAsync(await ResetAsync(user.Email, code));

    // Unlocked again: the old password is still the password.
    await EditUserAsync(user.Email, u => u.DisabledAt = null);
    (await _http.SignInAsync(user.Email, user.Password)).ShouldBe(HttpStatusCode.OK);
  }

  [Fact]
  public async Task A_weak_password_is_refused_the_same_way_for_any_email_and_does_not_use_up_a_try()
  {
    (Session user, string code) = await UserWithCodeAsync();

    HttpResponseMessage unknown = await ResetAsync(ApiClient.NewEmail(), "123456", "weak");
    unknown.ShouldBe(HttpStatusCode.BadRequest);
    Assert.Equal(JsonValueKind.Array, (await unknown.JsonAsync()).ValueKind);

    for (int i = 0; i < 6; i++)
    {
      HttpResponseMessage weak = await ResetAsync(user.Email, code, "weak");
      weak.ShouldBe(HttpStatusCode.BadRequest);
      Assert.Equal(await unknown.Content.ReadAsStringAsync(), await weak.Content.ReadAsStringAsync());
    }

    (await ResetAsync(user.Email, code)).ShouldBe(HttpStatusCode.OK);
  }

  [Fact]
  public async Task The_email_verification_code_is_not_a_reset_code()
  {
    string email = ApiClient.NewEmail();
    (await _http.RegisterAsync(email)).ShouldBe(HttpStatusCode.OK);
    string verification = _factory.Email.LatestCode(email);
    (await ForgotAsync(email)).ShouldBe(HttpStatusCode.OK);
    string reset = _factory.Email.LatestCode(email);

    if (verification != reset)
    {
      await ShouldBeRefusedAsync(await ResetAsync(email, verification));
      Assert.Equal("Invalid", await (await _http.VerifyAsync(email, reset)).CodeAsync());
    }
  }

  [Fact]
  public async Task Resetting_the_password_of_an_unverified_account_also_verifies_its_email()
  {
    string email = ApiClient.NewEmail();
    (await _http.RegisterAsync(email)).ShouldBe(HttpStatusCode.OK);
    (await ForgotAsync(email)).ShouldBe(HttpStatusCode.OK);

    (await ResetAsync(email, _factory.Email.LatestCode(email))).ShouldBe(HttpStatusCode.OK);

    (await _http.SignInAsync(email, NewPassword)).ShouldBe(HttpStatusCode.OK);
  }

  [Fact]
  public async Task Resetting_clears_a_wrong_password_lockout_and_the_must_change_flag()
  {
    Session user = await _factory.NewUserAsync(_http);
    await EditUserAsync(user.Email, u => u.MustChangePassword = true);
    for (int i = 0; i < 5; i++) await _http.SignInAsync(user.Email, "Wr0ng-password");
    (await _http.SignInAsync(user.Email, user.Password)).ShouldBe((HttpStatusCode)429);

    (await ForgotAsync(user.Email)).ShouldBe(HttpStatusCode.OK);
    (await ResetAsync(user.Email, _factory.Email.LatestCode(user.Email))).ShouldBe(HttpStatusCode.OK);

    HttpResponseMessage signIn = await _http.SignInAsync(user.Email, NewPassword);
    signIn.ShouldBe(HttpStatusCode.OK);
    string token = (await signIn.JsonAsync()).GetProperty("token").GetString();
    (await _http.SendAuthed(HttpMethod.Get, $"/api/users/{user.UserId}/journals", token)).ShouldBe(HttpStatusCode.OK);
  }

  [Theory]
  [InlineData("12345")]
  [InlineData("abcdef")]
  [InlineData("")]
  public async Task A_code_that_is_not_six_digits_is_a_400(string code)
  {
    (await ResetAsync(ApiClient.NewEmail(), code)).ShouldBe(HttpStatusCode.BadRequest);
  }
}
