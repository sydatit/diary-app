using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using CranberryAPI.Models;

namespace CranberryAPI.Services;

public enum VerifyResult { Success, Invalid, Expired, TooManyAttempts, AlreadyVerified }

public interface IVerificationService
{
  /// <summary>Seconds until a new code may be sent (0 = allowed now).</summary>
  int CooldownRemaining(ApplicationUser user);
  Task IssueCodeAsync(ApplicationUser user);
  Task<VerifyResult> VerifyAsync(ApplicationUser user, string code);
}

public class VerificationService : IVerificationService
{
  public const int CodeLifetimeMinutes = 15;
  public const int ResendCooldownSeconds = 60;
  public const int MaxAttempts = 5;

  private readonly UserManager<ApplicationUser> _userManager;
  private readonly IEmailService _email;
  private readonly CranberryAPIContext _db;

  public VerificationService(UserManager<ApplicationUser> userManager, IEmailService email, CranberryAPIContext db)
  {
    _userManager = userManager;
    _email = email;
    _db = db;
  }

  public int CooldownRemaining(ApplicationUser user)
  {
    if (user.EmailCodeSentAt == null) return 0;
    var remaining = ResendCooldownSeconds - (DateTime.UtcNow - user.EmailCodeSentAt.Value).TotalSeconds;
    return remaining > 0 ? (int)Math.Ceiling(remaining) : 0;
  }

  public async Task IssueCodeAsync(ApplicationUser user)
  {
    string code = RandomNumberGenerator.GetInt32(0, 1_000_000).ToString("D6");

    user.EmailCodeHash = Hash(user.Id, code);
    user.EmailCodeExpiresAt = DateTime.UtcNow.AddMinutes(CodeLifetimeMinutes);
    user.EmailCodeSentAt = DateTime.UtcNow;
    user.EmailCodeAttempts = 0;
    // Don't email a code that wasn't saved: it could never be verified.
    EnsureSaved(await _userManager.UpdateAsync(user));

    await _email.SendAsync(user.Email, "Mã xác minh email Unplug", PlainBody(user.UserName, code), HtmlBody(user.UserName, code));
  }

  public async Task<VerifyResult> VerifyAsync(ApplicationUser user, string code)
  {
    if (user.EmailConfirmed) return VerifyResult.AlreadyVerified;
    if (user.EmailCodeHash == null || user.EmailCodeExpiresAt == null) return VerifyResult.Expired;
    if (DateTime.UtcNow > user.EmailCodeExpiresAt.Value) return VerifyResult.Expired;

    // Count the attempt in the database before looking at the code, in one statement, so guesses sent
    // in parallel can't all read the same count and slip past the limit.
    int counted = await _db.Database.ExecuteSqlInterpolatedAsync(
      $"UPDATE AspNetUsers SET EmailCodeAttempts = EmailCodeAttempts + 1 WHERE Id = {user.Id} AND EmailCodeAttempts < {MaxAttempts}");
    if (counted == 0) return VerifyResult.TooManyAttempts;

    byte[] expected = Encoding.ASCII.GetBytes(user.EmailCodeHash);
    byte[] actual = Encoding.ASCII.GetBytes(Hash(user.Id, code ?? ""));
    if (!CryptographicOperations.FixedTimeEquals(expected, actual))
    {
      int attempts = await _db.Users.Where(u => u.Id == user.Id).Select(u => u.EmailCodeAttempts).SingleAsync();
      return attempts >= MaxAttempts ? VerifyResult.TooManyAttempts : VerifyResult.Invalid;
    }

    user.EmailConfirmed = true;
    user.EmailCodeHash = null;
    user.EmailCodeExpiresAt = null;
    user.EmailCodeAttempts = 0;
    // Only report success (and hand out a token) once the confirmation is really saved.
    EnsureSaved(await _userManager.UpdateAsync(user));
    return VerifyResult.Success;
  }

  private static void EnsureSaved(IdentityResult result)
  {
    if (!result.Succeeded)
    {
      throw new InvalidOperationException("Could not save the verification state: " +
        string.Join("; ", result.Errors.Select(e => e.Code)));
    }
  }

  private static string Hash(string userId, string code)
  {
    byte[] bytes = SHA256.HashData(Encoding.UTF8.GetBytes($"{userId}:{code}"));
    return Convert.ToHexString(bytes);
  }

  // In Vietnamese, like the password reset email (PasswordResetService): the two are one family.
  private static string PlainBody(string name, string code) =>
$@"Chào {name},

Mã xác minh email Unplug của bạn là: {code}

Nhập mã này ở màn xác minh email trong Unplug để kích hoạt tài khoản.

Mã hết hạn sau {CodeLifetimeMinutes} phút. Nếu bạn không tạo tài khoản Unplug, hãy bỏ qua thư này.

— Unplug";

  private static string HtmlBody(string name, string code)
  {
    string safeName = System.Net.WebUtility.HtmlEncode(name);
    string spaced = string.Join("&nbsp;", code.ToCharArray());
    return $@"<!doctype html>
<html lang=""vi""><body style=""margin:0;background:#f6f3ee;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#2a2420"">
  <table role=""presentation"" width=""100%"" cellpadding=""0"" cellspacing=""0"" style=""padding:40px 16px"">
    <tr><td align=""center"">
      <table role=""presentation"" width=""100%"" cellpadding=""0"" cellspacing=""0"" style=""max-width:460px;background:#ffffff;border:1px solid #ebe4d9;border-radius:16px;padding:36px 32px"">
        <tr><td style=""font-family:Georgia,serif;font-size:22px;font-weight:600;color:#2f6f62;padding-bottom:24px"">Unplug</td></tr>
        <tr><td style=""font-size:15px;line-height:1.6;padding-bottom:20px"">Chào {safeName},<br>Dùng mã này để xác minh email và kích hoạt tài khoản Unplug của bạn.</td></tr>
        <tr><td align=""center"" style=""padding:8px 0 24px"">
          <div style=""display:inline-block;background:#eaf3f0;border-radius:12px;padding:16px 28px;font-size:32px;font-weight:600;letter-spacing:4px;color:#2f6f62;font-family:Menlo,Consolas,monospace"">{spaced}</div>
        </td></tr>
        <tr><td style=""font-size:13px;line-height:1.6;color:#958a7f"">Mã hết hạn sau {CodeLifetimeMinutes} phút. Nếu bạn không tạo tài khoản Unplug, hãy bỏ qua thư này.</td></tr>
      </table>
    </td></tr>
  </table>
</body></html>";
  }
}
