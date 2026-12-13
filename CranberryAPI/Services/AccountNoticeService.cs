using CranberryAPI.Models;

namespace CranberryAPI.Services;

public interface IAccountNoticeService
{
  /// <summary>
  /// Tells the owner of an account that someone tried to register with their email. The person at the
  /// register form is told nothing: they see the same "check your email" as for a new address.
  /// </summary>
  Task SendRegistrationAttemptAsync(ApplicationUser user);
}

/// <summary>In Vietnamese and on the same sheet as the verification and password reset emails.</summary>
public class AccountNoticeService : IAccountNoticeService
{
  public const string RegistrationAttemptSubject = "Có người vừa thử đăng ký Unplug bằng email này";

  private readonly IEmailService _email;

  public AccountNoticeService(IEmailService email)
  {
    _email = email;
  }

  public Task SendRegistrationAttemptAsync(ApplicationUser user) =>
    _email.SendAsync(user.Email, RegistrationAttemptSubject, PlainBody(user.UserName), HtmlBody(user.UserName));

  private static string PlainBody(string name) =>
$@"Chào {name},

Có người vừa thử tạo tài khoản Unplug bằng địa chỉ email này. Email này đã có tài khoản rồi, nên không có tài khoản mới nào được tạo.

Nếu là bạn: hãy đăng nhập như bình thường. Nếu không nhớ mật khẩu, ở màn đăng nhập chọn ""Quên mật khẩu?"" để đặt mật khẩu mới.

Nếu không phải bạn: bạn không cần làm gì cả. Tài khoản và mật khẩu của bạn vẫn như cũ.

— Unplug";

  private static string HtmlBody(string name)
  {
    string safeName = System.Net.WebUtility.HtmlEncode(name);
    return $@"<!doctype html>
<html lang=""vi""><body style=""margin:0;background:#f6f3ee;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#2a2420"">
  <table role=""presentation"" width=""100%"" cellpadding=""0"" cellspacing=""0"" style=""padding:40px 16px"">
    <tr><td align=""center"">
      <table role=""presentation"" width=""100%"" cellpadding=""0"" cellspacing=""0"" style=""max-width:460px;background:#ffffff;border:1px solid #ebe4d9;border-radius:16px;padding:36px 32px"">
        <tr><td style=""font-family:Georgia,serif;font-size:22px;font-weight:600;color:#2f6f62;padding-bottom:24px"">Unplug</td></tr>
        <tr><td style=""font-size:15px;line-height:1.6;padding-bottom:16px"">Chào {safeName},<br>Có người vừa thử tạo tài khoản Unplug bằng địa chỉ email này. Email này đã có tài khoản rồi, nên không có tài khoản mới nào được tạo.</td></tr>
        <tr><td style=""font-size:14px;line-height:1.6;padding-bottom:16px""><strong>Nếu là bạn:</strong> hãy đăng nhập như bình thường. Nếu không nhớ mật khẩu, ở màn đăng nhập chọn <strong>Quên mật khẩu?</strong> để đặt mật khẩu mới.</td></tr>
        <tr><td style=""font-size:13px;line-height:1.6;color:#958a7f""><strong>Nếu không phải bạn:</strong> bạn không cần làm gì cả. Tài khoản và mật khẩu của bạn vẫn như cũ.</td></tr>
      </table>
    </td></tr>
  </table>
</body></html>";
  }
}
