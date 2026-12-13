using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using CranberryAPI.Services;
using CranberryAPI.Tests.Infrastructure;
using Xunit;
using Xunit.Abstractions;

namespace CranberryAPI.Tests;

/// <summary>
/// How long an answer takes must not say whether the email has an account. Rough measurements, with the
/// real mail queue and a mail server that takes 400 ms per email: before the queue, a known address took
/// that much longer than an unknown one. The limits are loose enough for a busy CI machine and far below
/// the 400 ms that waiting for the email would add.
/// </summary>
public class AccountTimingTests : IClassFixture<QueuedMailApiFactory>
{
  private static readonly TimeSpan MailDelay = TimeSpan.FromMilliseconds(400);
  /// <summary>The medians for "has an account" and "has none" may be this far apart.</summary>
  private const double MaxGapMs = 100;
  private const int Rounds = 12;

  private readonly QueuedMailApiFactory _factory;
  private readonly HttpClient _http;
  private readonly ITestOutputHelper _output;

  public AccountTimingTests(QueuedMailApiFactory factory, ITestOutputHelper output)
  {
    _factory = factory;
    _http = factory.CreateClient();
    _output = output;
  }

  private static async Task<double> TimeAsync(Func<Task<HttpResponseMessage>> call, HttpStatusCode expected)
  {
    var watch = Stopwatch.StartNew();
    HttpResponseMessage res = await call();
    watch.Stop();
    res.ShouldBe(expected);
    return watch.Elapsed.TotalMilliseconds;
  }

  private static double Median(List<double> values)
  {
    List<double> sorted = values.OrderBy(v => v).ToList();
    return (sorted[(sorted.Count - 1) / 2] + sorted[sorted.Count / 2]) / 2;
  }

  /// <summary>Known and unknown addresses in turn, so that a slow moment on the machine hits both alike.</summary>
  private async Task<(double Known, double Unknown)> MeasureAsync(
    Func<string, Task<HttpResponseMessage>> call, HttpStatusCode expected, IReadOnlyList<string> known, IReadOnlyList<string> unknown)
  {
    // Not measured: the first calls pay for JIT and the first database round trips.
    await call(known[0]);
    await call(unknown[0]);

    var knownMs = new List<double>();
    var unknownMs = new List<double>();
    for (int i = 1; i < known.Count; i++)
    {
      knownMs.Add(await TimeAsync(() => call(known[i]), expected));
      unknownMs.Add(await TimeAsync(() => call(unknown[i]), expected));
    }
    (double k, double u) = (Median(knownMs), Median(unknownMs));
    _output.WriteLine($"median: has an account {k:F1} ms, has none {u:F1} ms (gap {Math.Abs(k - u):F1} ms; an email takes {MailDelay.TotalMilliseconds} ms)");
    return (k, u);
  }

  private async Task<List<string>> VerifiedEmailsAsync(int count)
  {
    var emails = new List<string>();
    for (int i = 0; i < count; i++) emails.Add((await _factory.NewUserAsync(_http)).Email);
    return emails;
  }

  private static List<string> UnknownEmails(int count) => Enumerable.Range(0, count).Select(_ => ApiClient.NewEmail()).ToList();

  private async Task WithSlowMailAsync(Func<Task> measure)
  {
    await _factory.MailIdleAsync();
    _factory.Email.Delay = MailDelay;
    try
    {
      await measure();
      await _factory.MailIdleAsync();
    }
    finally
    {
      _factory.Email.Delay = TimeSpan.Zero;
    }
  }

  [Fact]
  public async Task Forgot_password_takes_as_long_for_an_email_with_an_account_as_for_one_without()
  {
    List<string> known = await VerifiedEmailsAsync(Rounds + 1);
    List<string> unknown = UnknownEmails(Rounds + 1);

    await WithSlowMailAsync(async () =>
    {
      (double k, double u) = await MeasureAsync(
        email => _http.PostAsJsonAsync("/api/users/forgot-password", new { email }), HttpStatusCode.OK, known, unknown);

      Assert.True(Math.Abs(k - u) < MaxGapMs, $"known {k:F1} ms vs unknown {u:F1} ms");
      // Neither waited for the email.
      Assert.True(k < MailDelay.TotalMilliseconds / 2, $"known took {k:F1} ms");
    });

    // And the emails did go out, after the answers: a code for every account, nothing for the others.
    Assert.All(known, email => Assert.Equal("Mã đặt lại mật khẩu Unplug", _factory.Email.To(email).Last().Subject));
    Assert.All(unknown, email => Assert.Equal(0, _factory.Email.CountTo(email)));
  }

  [Fact]
  public async Task Register_takes_as_long_for_an_email_that_has_an_account_as_for_a_new_one()
  {
    List<string> known = await VerifiedEmailsAsync(Rounds + 1);
    List<string> unknown = UnknownEmails(Rounds + 1);

    await WithSlowMailAsync(async () =>
    {
      (double k, double u) = await MeasureAsync(email => _http.RegisterAsync(email), HttpStatusCode.OK, known, unknown);

      Assert.True(Math.Abs(k - u) < MaxGapMs, $"known {k:F1} ms vs new {u:F1} ms");
      Assert.True(Math.Max(k, u) < MailDelay.TotalMilliseconds / 2, $"known {k:F1} ms, new {u:F1} ms");
    });

    Assert.All(known, email => Assert.Equal(AccountNoticeService.RegistrationAttemptSubject, _factory.Email.To(email).Last().Subject));
    Assert.All(unknown, email => Assert.Equal("Mã xác minh email Unplug", _factory.Email.To(email).Single().Subject));
  }

  [Fact]
  public async Task A_failed_sign_in_takes_as_long_for_a_wrong_password_as_for_an_email_with_no_account()
  {
    List<string> known = await VerifiedEmailsAsync(Rounds + 1);
    List<string> unknown = UnknownEmails(Rounds + 1);

    (double k, double u) = await MeasureAsync(email => _http.SignInAsync(email, "Wr0ng-password"), HttpStatusCode.BadRequest, known, unknown);
    Assert.True(Math.Abs(k - u) < MaxGapMs, $"known {k:F1} ms vs unknown {u:F1} ms");
  }

  [Fact]
  public async Task The_answer_does_not_wait_for_the_email_but_the_email_still_arrives()
  {
    string email = (await _factory.NewUserAsync(_http)).Email;
    await WithSlowMailAsync(async () =>
    {
      double ms = await TimeAsync(() => _http.PostAsJsonAsync("/api/users/forgot-password", new { email }), HttpStatusCode.OK);
      Assert.True(ms < MailDelay.TotalMilliseconds, $"took {ms:F1} ms");
      Assert.DoesNotContain(_factory.Email.To(email), m => m.Subject == "Mã đặt lại mật khẩu Unplug");
    });
    Assert.Matches(@"^\d{6}$", _factory.Email.LatestCode(email));
  }
}
