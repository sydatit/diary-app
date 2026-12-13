using System.Collections.Concurrent;
using Microsoft.AspNetCore.Identity;
using CranberryAPI.Models;

namespace CranberryAPI.Services;

/// <summary>
/// What the sign-in and register endpoints need so that an email with no account behaves, seen from
/// outside, like one that has an account: the same work on the password, the same lockout after too many
/// wrong ones, and a limit on the "someone tried to register" notice. Kept in memory: it is lost on a
/// restart, which costs a stranger's lockout and nothing else.
/// </summary>
public class EnumerationGuard
{
  /// <summary>At most one "someone tried to register with this email" notice per address in this long.</summary>
  public static readonly TimeSpan NoticeEvery = TimeSpan.FromHours(1);
  /// <summary>Wrong passwords for an email with no account are forgotten after this long without a new one.</summary>
  public static readonly TimeSpan ForgetFailuresAfter = TimeSpan.FromDays(1);
  private const int PruneAbove = 20_000;

  private sealed class Attempts
  {
    public int Failures;
    public DateTime LockedUntil;
    public DateTime Touched;
  }

  private readonly ConcurrentDictionary<string, Attempts> _signIns = new();
  private readonly ConcurrentDictionary<string, DateTime> _notices = new();
  private readonly ApplicationUser _nobody = new() { UserName = "nobody" };
  private string _dummyHash;

  /// <summary>The clock; tests move it.</summary>
  public Func<DateTime> UtcNow { get; set; } = () => DateTime.UtcNow;

  private static string Key(string email) => (email ?? "").Trim().ToUpperInvariant();

  /// <summary>
  /// Checks the password against a hash that nothing matches: the same work as for a real account,
  /// so that the answer for an unknown email does not come back noticeably faster.
  /// </summary>
  public void SpendPasswordCheck(IPasswordHasher<ApplicationUser> hasher, string password)
  {
    _dummyHash ??= hasher.HashPassword(_nobody, Guid.NewGuid().ToString("N"));
    hasher.VerifyHashedPassword(_nobody, _dummyHash, password ?? "");
  }

  /// <summary>Seconds this email (which has no account) is still "locked out" for; 0 when it is not.</summary>
  public int LockedOutFor(string email)
  {
    if (!_signIns.TryGetValue(Key(email), out Attempts a)) return 0;
    lock (a) return Remaining(a.LockedUntil);
  }

  /// <summary>
  /// A wrong password for an email with no account. Counts like Identity counts for a real one: the
  /// `maxFailures`-th locks it for `lockout`. Returns the seconds it is now locked for, 0 when it is not.
  /// </summary>
  public int RecordFailure(string email, int maxFailures, TimeSpan lockout)
  {
    DateTime now = UtcNow();
    if (_signIns.Count > PruneAbove) Prune(now);

    Attempts a = _signIns.GetOrAdd(Key(email), _ => new Attempts());
    lock (a)
    {
      if (now - a.Touched > ForgetFailuresAfter) a.Failures = 0;
      a.Touched = now;
      if (++a.Failures < maxFailures) return 0;
      a.Failures = 0;
      a.LockedUntil = now + lockout;
      return Remaining(a.LockedUntil);
    }
  }

  /// <summary>Whether a registration notice may go to this address now; if so, the next one has to wait.</summary>
  public bool TryNotice(string email)
  {
    DateTime now = UtcNow();
    if (_notices.Count > PruneAbove)
    {
      foreach (KeyValuePair<string, DateTime> n in _notices)
      {
        if (now - n.Value >= NoticeEvery) _notices.TryRemove(n);
      }
    }

    string key = Key(email);
    while (true)
    {
      if (!_notices.TryGetValue(key, out DateTime last))
      {
        if (_notices.TryAdd(key, now)) return true;
        continue;
      }
      if (now - last < NoticeEvery) return false;
      if (_notices.TryUpdate(key, now, last)) return true;
    }
  }

  private int Remaining(DateTime until)
  {
    double seconds = (until - UtcNow()).TotalSeconds;
    return seconds > 0 ? Math.Max(1, (int)Math.Ceiling(seconds)) : 0;
  }

  private void Prune(DateTime now)
  {
    foreach (KeyValuePair<string, Attempts> entry in _signIns)
    {
      Attempts a = entry.Value;
      bool stale;
      lock (a) stale = a.LockedUntil <= now && now - a.Touched > ForgetFailuresAfter;
      if (stale) _signIns.TryRemove(entry);
    }
  }
}
