using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using CranberryAPI.Models;

namespace CranberryAPI.Services;

public interface IPasswordResetService
{
  /// <summary>Seconds until a new reset code may be sent (0 = allowed now).</summary>
  int CooldownRemaining(ApplicationUser user);
  /// <summary>Saves a new code (replacing any earlier one) and emails it.</summary>
  Task IssueCodeAsync(ApplicationUser user);
  /// <summary>
  /// Sets the new password if the code is right. False for every reason it is not done (wrong code,
  /// expired, too many tries, no code asked for, locked account): the caller must not tell them apart
  /// to a stranger.
  /// </summary>
  Task<bool> ResetAsync(ApplicationUser user, string code, string newPassword);
}

/// <summary>
/// Forgotten password, built like the email verification: a 6-digit code by email, stored hashed,
/// good for 15 minutes and 5 tries, and a minute between two emails.
/// </summary>
public class PasswordResetService : IPasswordResetService
{
  public const int CodeLifetimeMinutes = 15;
  public const int ResendCooldownSeconds = 60;
  public const int MaxAttempts = 5;

  private readonly UserManager<ApplicationUser> _userManager;
  private readonly IEmailService _email;
  private readonly CranberryAPIContext _db;

  public PasswordResetService(UserManager<ApplicationUser> userManager, IEmailService email, CranberryAPIContext db)
  {
    _userManager = userManager;
    _email = email;
    _db = db;
  }

  public int CooldownRemaining(ApplicationUser user)
  {
    if (user.PasswordResetSentAt == null) return 0;
    var remaining = ResendCooldownSeconds - (DateTime.UtcNow - user.PasswordResetSentAt.Value).TotalSeconds;
    return remaining > 0 ? (int)Math.Ceiling(remaining) : 0;
  }

  public async Task IssueCodeAsync(ApplicationUser user)
  {
    string code = RandomNumberGenerator.GetInt32(0, 1_000_000).ToString("D6");

    user.PasswordResetCodeHash = Hash(user.Id, code);
    user.PasswordResetExpiresAt = DateTime.UtcNow.AddMinutes(CodeLifetimeMinutes);
    user.PasswordResetSentAt = DateTime.UtcNow;
    user.PasswordResetAttempts = 0;
    // Don't email a code that wasn't saved: it could never be used.
    EnsureSaved(await _userManager.UpdateAsync(user));

    await _email.SendAsync(user.Email, "Mã đặt lại mật khẩu Unplug", PlainBody(user.UserName, code), HtmlBody(user.UserName, code));
  }

  public async Task<bool> ResetAsync(ApplicationUser user, string code, string newPassword)
  {
    if (user.DisabledAt != null) return false;
    if (user.PasswordResetCodeHash == null || user.PasswordResetExpiresAt == null) return false;
    if (DateTime.UtcNow > user.PasswordResetExpiresAt.Value) return false;

    // Count the attempt in the database before looking at the code, in one statement, so guesses sent
    // in parallel can't all read the same count and slip past the limit.
    int counted = await _db.Database.ExecuteSqlInterpolatedAsync(
      $"UPDATE AspNetUsers SET PasswordResetAttempts = PasswordResetAttempts + 1 WHERE Id = {user.Id} AND PasswordResetAttempts < {MaxAttempts}");
    if (counted == 0) return false;

    byte[] expected = Encoding.ASCII.GetBytes(user.PasswordResetCodeHash);
    byte[] actual = Encoding.ASCII.GetBytes(Hash(user.Id, code ?? ""));
    if (!CryptographicOperations.FixedTimeEquals(expected, actual)) return false;

    user.PasswordHash = _userManager.PasswordHasher.HashPassword(user, newPassword);
    user.PasswordResetCodeHash = null;
    user.PasswordResetExpiresAt = null;
    user.PasswordResetAttempts = 0;
    // The code came by email, so the address is theirs: an account that was still waiting for its
    // verification code is verified by this too.
    user.EmailConfirmed = true;
    user.EmailCodeHash = null;
    user.EmailCodeExpiresAt = null;
    user.EmailCodeAttempts = 0;
    // They chose this password themselves, and the wrong guesses at the old one no longer count.
    user.MustChangePassword = false;
    user.AccessFailedCount = 0;
    user.LockoutEnd = null;
    // One save for all of the above, with a new stamp: every token handed out before stops working.
    EnsureSaved(await _userManager.UpdateSecurityStampAsync(user));
    return true;
  }

  private static void EnsureSaved(IdentityResult result)
  {
    if (!result.Succeeded)
    {
      throw new InvalidOperationException("Could not save the password reset state: " +
        string.Join("; ", result.Errors.Select(e => e.Code)));
    }
  }

  // "reset:" keeps these apart from the email verification hashes: the same six digits give another hash.
  private static string Hash(string userId, string code)
  {
    byte[] bytes = SHA256.HashData(Encoding.UTF8.GetBytes($"reset:{userId}:{code}"));
    return Convert.ToHexString(bytes);
  }

  private static string PlainBody(string name, string code) =>
$@"Chào {name},

Mã đặt lại mật khẩu Unplug của bạn là: {code}

Mở Unplug, ở màn đăng nhập chọn ""Quên mật khẩu?"" rồi ""Tôi đã có mã"", nhập mã này và mật khẩu mới.

Mã hết hạn sau {CodeLifetimeMinutes} phút. Nếu bạn không yêu cầu đặt lại mật khẩu, hãy bỏ qua thư này: mật khẩu của bạn vẫn như cũ.

— Unplug";

  // Same sheet as the verification email.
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
        <tr><td style=""font-size:15px;line-height:1.6;padding-bottom:20px"">Chào {safeName},<br>Dùng mã này để đặt mật khẩu mới cho tài khoản Unplug của bạn.</td></tr>
        <tr><td align=""center"" style=""padding:8px 0 24px"">
          <div style=""display:inline-block;background:#eaf3f0;border-radius:12px;padding:16px 28px;font-size:32px;font-weight:600;letter-spacing:4px;color:#2f6f62;font-family:Menlo,Consolas,monospace"">{spaced}</div>
        </td></tr>
        <tr><td style=""font-size:14px;line-height:1.6;padding-bottom:16px"">Mở Unplug, ở màn đăng nhập chọn <strong>Quên mật khẩu?</strong> rồi <strong>Tôi đã có mã</strong>, nhập mã này và mật khẩu mới.</td></tr>
        <tr><td style=""font-size:13px;line-height:1.6;color:#958a7f"">Mã hết hạn sau {CodeLifetimeMinutes} phút. Nếu bạn không yêu cầu đặt lại mật khẩu, hãy bỏ qua thư này: mật khẩu của bạn vẫn như cũ.</td></tr>
      </table>
    </td></tr>
  </table>
</body></html>";
  }
}
