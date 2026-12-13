using System.Collections.Concurrent;
using System.Text.RegularExpressions;
using CranberryAPI.Services;

namespace CranberryAPI.Tests.Infrastructure;

public record SentEmail(string To, string Subject, string Body);

public class FakeEmailService : IEmailService
{
  public ConcurrentQueue<SentEmail> Sent { get; } = new();

  /// <summary>How long "sending" takes, like a real mail server would (tests of response times set this).</summary>
  public TimeSpan Delay { get; set; } = TimeSpan.Zero;
  /// <summary>The mail server is down: every send throws what SmtpClient would.</summary>
  public bool Down { get; set; }

  public async Task SendAsync(string to, string subject, string body, string htmlBody = null)
  {
    if (Delay > TimeSpan.Zero) await Task.Delay(Delay);
    if (Down) throw new System.Net.Mail.SmtpException("The fake mail server is down.");
    Sent.Enqueue(new SentEmail(to, subject, body));
  }

  public IEnumerable<SentEmail> To(string to) => Sent.Where(m => m.To.Equals(to, StringComparison.OrdinalIgnoreCase));

  /// <summary>The 6-digit code in the newest email to this address.</summary>
  public string LatestCode(string to)
  {
    SentEmail mail = Sent.LastOrDefault(m => m.To.Equals(to, StringComparison.OrdinalIgnoreCase))
      ?? throw new InvalidOperationException($"No email was sent to {to}.");
    return Regex.Match(mail.Body, @"\b\d{6}\b").Value;
  }

  public int CountTo(string to) => Sent.Count(m => m.To.Equals(to, StringComparison.OrdinalIgnoreCase));
}
