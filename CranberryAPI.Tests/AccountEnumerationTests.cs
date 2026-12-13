using System.Net;
using System.Net.Http.Json;
using System.Text.RegularExpressions;
using CranberryAPI.Services;
using CranberryAPI.Tests.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace CranberryAPI.Tests;

/// <summary>
/// A stranger must not be able to find out which emails have an account: register, resend-code,
/// verify-email, sign-in and forgot-password answer the same for an address that has one as for one that
/// has none. (How long the answers take is in AccountTimingTests.)
/// </summary>
public class AccountEnumerationTests : IClassFixture<ApiFactory>
{
  private const string VerificationSubject = "Mã xác minh email Unplug";

  private readonly ApiFactory _factory;
  private readonly HttpClient _http;

  public AccountEnumerationTests(ApiFactory factory)
  {
    _factory = factory;
    _http = factory.CreateClient();
  }

  private static string NewName() => "u" + Guid.NewGuid().ToString("N")[..10];

  /// <summary>Status and body, with the address that was asked about blanked out.</summary>
  private static async Task<string> AnswerAsync(HttpResponseMessage res, string email) =>
    $"{(int)res.StatusCode} {(await res.Content.ReadAsStringAsync()).Replace(email, "<email>")}";

  private EnumerationGuard Guard => _factory.Services.GetRequiredService<EnumerationGuard>();

  private async Task WithClockAtAsync(TimeSpan ahead, Func<Task> then)
  {
    Guard.UtcNow = () => DateTime.UtcNow + ahead;
    try
    {
      await then();
    }
    finally
    {
      Guard.UtcNow = () => DateTime.UtcNow;
    }
  }

  // ---------- register ----------

  [Fact]
  public async Task Registering_an_email_that_has_an_account_answers_exactly_like_a_new_one()
  {
    Session owner = await _factory.NewUserAsync(_http);
    string fresh = ApiClient.NewEmail();

    HttpResponseMessage taken = await _http.RegisterAsync(owner.Email, "Str4nger-Passw0rd!");
    HttpResponseMessage created = await _http.RegisterAsync(fresh, "Str4nger-Passw0rd!");

    created.ShouldBe(HttpStatusCode.OK);
    Assert.Equal(await AnswerAsync(created, fresh), await AnswerAsync(taken, owner.Email));
    Assert.Contains("Check your email", await taken.Content.ReadAsStringAsync());
  }

  [Fact]
  public async Task The_owner_is_told_by_email_and_the_account_is_left_exactly_as_it_was()
  {
    Session owner = await _factory.NewUserAsync(_http);
    string before = null;
    await _factory.WithDbAsync(async db =>
    {
      var u = await db.Users.AsNoTracking().SingleAsync(x => x.Id == owner.UserId);
      before = $"{u.UserName}|{u.PasswordHash}|{u.SecurityStamp}|{u.EmailConfirmed}|{u.DetoxStartDate}";
    });
    int mailsBefore = _factory.Email.CountTo(owner.Email);

    // Typed with other capitals, as someone who half remembers their address would.
    (await _http.RegisterAsync(owner.Email.ToUpperInvariant(), "Str4nger-Passw0rd!", userName: NewName())).ShouldBe(HttpStatusCode.OK);

    await _factory.WithDbAsync(async db =>
    {
      Assert.Equal(1, await db.Users.CountAsync(x => x.NormalizedEmail == owner.Email.ToUpperInvariant()));
      var u = await db.Users.AsNoTracking().SingleAsync(x => x.Id == owner.UserId);
      Assert.Equal(before, $"{u.UserName}|{u.PasswordHash}|{u.SecurityStamp}|{u.EmailConfirmed}|{u.DetoxStartDate}");
    });

    // One email, in Vietnamese, that says what to do and carries no code.
    Assert.Equal(mailsBefore + 1, _factory.Email.CountTo(owner.Email));
    SentEmail notice = _factory.Email.To(owner.Email).Last();
    Assert.Equal("Có người vừa thử đăng ký Unplug bằng email này", notice.Subject);
    Assert.Contains("Chào ", notice.Body);
    Assert.Contains("hãy đăng nhập", notice.Body);
    Assert.Contains("Quên mật khẩu?", notice.Body);
    Assert.Contains("không có tài khoản mới nào được tạo", notice.Body);
    Assert.DoesNotMatch(new Regex(@"\b\d{6}\b"), notice.Body);
    Assert.DoesNotContain("Str4nger", notice.Body);

    // The owner's token and password still work; the stranger's password does not.
    (await _http.SendAuthed(HttpMethod.Get, "/api/users/profile", owner.Token)).ShouldBe(HttpStatusCode.OK);
    (await _http.SignInAsync(owner.Email)).ShouldBe(HttpStatusCode.OK);
    (await _http.SignInAsync(owner.Email, "Str4nger-Passw0rd!")).ShouldBe(HttpStatusCode.BadRequest);
  }

  [Fact]
  public async Task The_notice_is_sent_at_most_once_an_hour_per_address()
  {
    Session owner = await _factory.NewUserAsync(_http);
    Session other = await _factory.NewUserAsync(_http);
    int Notices(string email) => _factory.Email.To(email).Count(m => m.Subject == AccountNoticeService.RegistrationAttemptSubject);

    for (int i = 0; i < 4; i++) (await _http.RegisterAsync(owner.Email)).ShouldBe(HttpStatusCode.OK);
    Assert.Equal(1, Notices(owner.Email));

    // Another address has its own limit.
    (await _http.RegisterAsync(other.Email)).ShouldBe(HttpStatusCode.OK);
    Assert.Equal(1, Notices(other.Email));

    await WithClockAtAsync(TimeSpan.FromMinutes(59), async () =>
    {
      (await _http.RegisterAsync(owner.Email)).ShouldBe(HttpStatusCode.OK);
      Assert.Equal(1, Notices(owner.Email));
    });
    await WithClockAtAsync(TimeSpan.FromMinutes(61), async () =>
    {
      (await _http.RegisterAsync(owner.Email)).ShouldBe(HttpStatusCode.OK);
      (await _http.RegisterAsync(owner.Email)).ShouldBe(HttpStatusCode.OK);
      Assert.Equal(2, Notices(owner.Email));
    });
  }

  [Fact]
  public async Task An_email_still_waiting_for_verification_answers_the_same_too_and_gets_the_notice_not_a_new_code()
  {
    string pending = ApiClient.NewEmail();
    (await _http.RegisterAsync(pending, "Owner-Passw0rd!")).ShouldBe(HttpStatusCode.OK);
    string fresh = ApiClient.NewEmail();

    // At once (inside the resend wait) and with another password: the answer is still the one a new address gets.
    HttpResponseMessage again = await _http.RegisterAsync(pending, "Str4nger-Passw0rd!");
    HttpResponseMessage created = await _http.RegisterAsync(fresh, "Str4nger-Passw0rd!");
    Assert.Equal(await AnswerAsync(created, fresh), await AnswerAsync(again, pending));

    Assert.Equal(new[] { VerificationSubject, AccountNoticeService.RegistrationAttemptSubject }, _factory.Email.To(pending).Select(m => m.Subject));
  }

  [Theory]
  [InlineData("weak", null)]                 // breaks the password rules
  [InlineData("Str4nger-Passw0rd!", "bad name!")] // characters a user name cannot have
  public async Task A_refused_password_or_user_name_is_refused_the_same_way_whatever_the_email(string password, string userName)
  {
    Session owner = await _factory.NewUserAsync(_http);
    string pending = ApiClient.NewEmail();
    (await _http.RegisterAsync(pending, "Owner-Passw0rd!")).ShouldBe(HttpStatusCode.OK);
    string fresh = ApiClient.NewEmail();
    int mails = _factory.Email.Sent.Count;

    HttpResponseMessage forNew = await _http.RegisterAsync(fresh, password, userName ?? NewName());
    forNew.ShouldBe(HttpStatusCode.BadRequest);
    string expected = await AnswerAsync(forNew, fresh);
    Assert.Equal(expected, await AnswerAsync(await _http.RegisterAsync(owner.Email, password, userName ?? NewName()), owner.Email));
    Assert.Equal(expected, await AnswerAsync(await _http.RegisterAsync(pending, password, userName ?? NewName()), pending));

    // Nothing was created and nobody was emailed.
    Assert.Equal(mails, _factory.Email.Sent.Count);
    await _factory.WithDbAsync(async db => Assert.False(await db.Users.AnyAsync(u => u.Email == fresh)));
  }

  [Fact]
  public async Task A_user_name_that_is_taken_is_refused_the_same_way_whatever_the_email()
  {
    Session owner = await _factory.NewUserAsync(_http);
    string takenName = NewName();
    Session nameHolder = null;
    {
      string email = ApiClient.NewEmail();
      (await _http.RegisterAsync(email, userName: takenName)).ShouldBe(HttpStatusCode.OK);
      var res = await _http.VerifyAsync(email, _factory.Email.LatestCode(email));
      nameHolder = new Session(email, ApiClient.Password, (await res.JsonAsync()).GetProperty("userId").GetString(), null);
    }
    string fresh = ApiClient.NewEmail();
    int ownerMails = _factory.Email.CountTo(owner.Email);

    HttpResponseMessage forNew = await _http.RegisterAsync(fresh, userName: takenName);
    forNew.ShouldBe(HttpStatusCode.BadRequest);
    Assert.Contains("DuplicateUserName", await forNew.Content.ReadAsStringAsync());

    // For an address with an account the answer is the same, also when the name is that account's own.
    Assert.Equal(await AnswerAsync(forNew, fresh), await AnswerAsync(await _http.RegisterAsync(owner.Email, userName: takenName), owner.Email));
    Assert.Equal(await AnswerAsync(forNew, fresh), await AnswerAsync(await _http.RegisterAsync(nameHolder.Email, "Str4nger-Passw0rd!", takenName), nameHolder.Email));
    Assert.Equal(ownerMails, _factory.Email.CountTo(owner.Email));
  }

  [Fact]
  public async Task A_mail_server_that_is_down_does_not_change_any_of_these_answers()
  {
    Session owner = await _factory.NewUserAsync(_http);
    string fresh = ApiClient.NewEmail();
    _factory.Email.Down = true;
    try
    {
      HttpResponseMessage created = await _http.RegisterAsync(fresh);
      HttpResponseMessage taken = await _http.RegisterAsync(owner.Email);
      created.ShouldBe(HttpStatusCode.OK);
      Assert.Equal(await AnswerAsync(created, fresh), await AnswerAsync(taken, owner.Email));

      (await _http.PostAsJsonAsync("/api/users/forgot-password", new { email = owner.Email })).ShouldBe(HttpStatusCode.OK);
      (await _http.PostAsJsonAsync("/api/users/forgot-password", new { email = ApiClient.NewEmail() })).ShouldBe(HttpStatusCode.OK);
    }
    finally
    {
      _factory.Email.Down = false;
    }

    // The new account exists and can ask for its code again once the mail server is back.
    await _factory.WithDbAsync(async db =>
    {
      var user = await db.Users.SingleAsync(u => u.Email == fresh);
      user.EmailCodeSentAt = DateTime.UtcNow.AddMinutes(-2);
      await db.SaveChangesAsync();
    });
    (await _http.PostAsJsonAsync("/api/users/resend-code", new { email = fresh })).ShouldBe(HttpStatusCode.OK);
    (await _http.VerifyAsync(fresh, _factory.Email.LatestCode(fresh))).ShouldBe(HttpStatusCode.OK);
  }

  [Fact]
  public async Task The_owner_of_a_pending_account_can_still_register_again_with_their_password_to_get_a_new_code()
  {
    string email = ApiClient.NewEmail();
    (await _http.RegisterAsync(email)).ShouldBe(HttpStatusCode.OK);
    await _factory.WithDbAsync(async db =>
    {
      var user = await db.Users.SingleAsync(u => u.Email == email);
      user.EmailCodeSentAt = DateTime.UtcNow.AddMinutes(-2);
      await db.SaveChangesAsync();
    });

    (await _http.RegisterAsync(email)).ShouldBe(HttpStatusCode.OK);
    Assert.Equal(new[] { VerificationSubject, VerificationSubject }, _factory.Email.To(email).Select(m => m.Subject));
    (await _http.VerifyAsync(email, _factory.Email.LatestCode(email))).ShouldBe(HttpStatusCode.OK);
  }

  // ---------- resend-code and verify-email ----------

  [Fact]
  public async Task Resend_code_answers_the_same_for_no_account_a_verified_one_and_one_that_just_got_a_code()
  {
    Session verified = await _factory.NewUserAsync(_http);
    string pending = ApiClient.NewEmail();
    (await _http.RegisterAsync(pending)).ShouldBe(HttpStatusCode.OK);
    string unknown = ApiClient.NewEmail();
    int mails = _factory.Email.Sent.Count;

    async Task<string> Resend(string email) => await AnswerAsync(await _http.PostAsJsonAsync("/api/users/resend-code", new { email }), email);

    string expected = await Resend(unknown);
    Assert.StartsWith("200 ", expected);
    // Twice each: the second time must not differ either.
    foreach (string email in new[] { verified.Email, pending, unknown, verified.Email, pending })
    {
      Assert.Equal(expected, await Resend(email));
    }
    Assert.Equal(mails, _factory.Email.Sent.Count);
  }

  [Fact]
  public async Task Verify_email_answers_the_same_for_no_account_and_for_an_account_that_is_already_verified()
  {
    Session verified = await _factory.NewUserAsync(_http);
    string unknown = ApiClient.NewEmail();

    HttpResponseMessage known = await _http.VerifyAsync(verified.Email, "123456");
    HttpResponseMessage missing = await _http.VerifyAsync(unknown, "123456");

    known.ShouldBe(HttpStatusCode.BadRequest);
    Assert.Equal("Invalid", await known.CodeAsync());
    Assert.Equal(await AnswerAsync(missing, unknown), await AnswerAsync(known, verified.Email));
    Assert.DoesNotContain("token", await known.Content.ReadAsStringAsync());
  }

  // ---------- sign-in ----------

  [Fact]
  public async Task Sign_in_says_the_same_for_a_wrong_password_and_for_an_email_with_no_account()
  {
    Session user = await _factory.NewUserAsync(_http);
    string unknown = ApiClient.NewEmail();

    HttpResponseMessage wrong = await _http.SignInAsync(user.Email, "Wr0ng-password");
    HttpResponseMessage missing = await _http.SignInAsync(unknown, "Wr0ng-password");

    wrong.ShouldBe(HttpStatusCode.BadRequest);
    Assert.Equal(await AnswerAsync(missing, unknown), await AnswerAsync(wrong, user.Email));
    string body = await wrong.Content.ReadAsStringAsync();
    Assert.Contains("Unable to sign in.", body);
    Assert.DoesNotContain("password", body, StringComparison.OrdinalIgnoreCase);
    Assert.DoesNotContain("code", body);
  }

  [Fact]
  public async Task Wrong_passwords_lock_an_email_with_no_account_just_like_one_that_has_an_account()
  {
    Session user = await _factory.NewUserAsync(_http);
    string unknown = ApiClient.NewEmail();

    // Try by try: the same status for both, and the lock arrives on the same try.
    var statuses = new List<(HttpStatusCode Known, HttpStatusCode Unknown)>();
    for (int i = 0; i < 7; i++)
    {
      statuses.Add(((await _http.SignInAsync(user.Email, "Wr0ng-password")).StatusCode, (await _http.SignInAsync(unknown, "Wr0ng-password")).StatusCode));
    }
    Assert.All(statuses, s => Assert.Equal(s.Known, s.Unknown));
    Assert.Equal(Enumerable.Repeat(HttpStatusCode.BadRequest, 4), statuses.Take(4).Select(s => s.Known));
    Assert.Equal(Enumerable.Repeat((HttpStatusCode)429, 3), statuses.Skip(4).Select(s => s.Known));

    HttpResponseMessage known = await _http.SignInAsync(user.Email);
    HttpResponseMessage missing = await _http.SignInAsync(unknown.ToUpperInvariant());
    Assert.Equal("LockedOut", await known.CodeAsync());
    Assert.Equal("LockedOut", await missing.CodeAsync());
    int a = (await known.JsonAsync()).GetProperty("retryAfter").GetInt32();
    int b = (await missing.JsonAsync()).GetProperty("retryAfter").GetInt32();
    Assert.InRange(a, 290, 300);
    Assert.InRange(b, 290, 300);
    Assert.Equal((await known.JsonAsync()).GetProperty("message").GetString(), (await missing.JsonAsync()).GetProperty("message").GetString());

    // No account came into being for the address that has none.
    await _factory.WithDbAsync(async db => Assert.False(await db.Users.AnyAsync(u => u.Email == unknown)));
  }

  [Fact]
  public async Task The_lock_on_an_email_with_no_account_ends_after_five_minutes_and_starts_counting_afresh()
  {
    string unknown = ApiClient.NewEmail();
    for (int i = 0; i < 5; i++) await _http.SignInAsync(unknown, "Wr0ng-password");
    (await _http.SignInAsync(unknown, "Wr0ng-password")).ShouldBe((HttpStatusCode)429);

    await WithClockAtAsync(TimeSpan.FromMinutes(4), async () =>
      (await _http.SignInAsync(unknown, "Wr0ng-password")).ShouldBe((HttpStatusCode)429));
    await WithClockAtAsync(TimeSpan.FromMinutes(5) + TimeSpan.FromSeconds(2), async () =>
    {
      for (int i = 0; i < 4; i++) (await _http.SignInAsync(unknown, "Wr0ng-password")).ShouldBe(HttpStatusCode.BadRequest);
      (await _http.SignInAsync(unknown, "Wr0ng-password")).ShouldBe((HttpStatusCode)429);
    });
  }

  [Fact]
  public async Task Registering_an_address_that_was_locked_as_unknown_works_and_can_sign_in()
  {
    string email = ApiClient.NewEmail();
    for (int i = 0; i < 6; i++) await _http.SignInAsync(email, "Wr0ng-password");

    (await _http.RegisterAsync(email)).ShouldBe(HttpStatusCode.OK);
    (await _http.VerifyAsync(email, _factory.Email.LatestCode(email))).ShouldBe(HttpStatusCode.OK);
    (await _http.SignInAsync(email)).ShouldBe(HttpStatusCode.OK);
  }
}
