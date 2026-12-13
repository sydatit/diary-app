using Microsoft.AspNetCore.Authorization;

namespace CranberryAPI.Auth;

/// <summary>
/// While an account still has the password it was created with (the seeded admin), every signed-in call is
/// refused except the few needed to get out of that state: read the profile, change the password, sign out.
/// </summary>
public class PasswordChangeGate
{
  /// <summary>Set on the request by the token check when the signed-in user must change their password.</summary>
  public const string ItemKey = "MustChangePassword";
  public const string ErrorCode = "PasswordChangeRequired";

  private static readonly (string Method, string Path)[] Allowed =
  {
    ("GET", "/api/users/profile"),
    ("POST", "/api/users/change-password"),
    ("POST", "/api/users/signout-all"),
  };

  private readonly RequestDelegate _next;

  public PasswordChangeGate(RequestDelegate next)
  {
    _next = next;
  }

  public async Task InvokeAsync(HttpContext context)
  {
    bool mustChange = context.Items.ContainsKey(ItemKey);
    // Only endpoints that need a sign-in are closed; the public ones (sign in, register, health) carry no account data.
    bool needsSignIn = context.GetEndpoint()?.Metadata.GetMetadata<IAuthorizeData>() != null;
    bool allowed = Allowed.Any(a =>
      HttpMethods.Equals(context.Request.Method, a.Method) &&
      string.Equals(context.Request.Path.Value?.TrimEnd('/'), a.Path, StringComparison.OrdinalIgnoreCase));

    if (mustChange && needsSignIn && !allowed)
    {
      context.Response.StatusCode = StatusCodes.Status403Forbidden;
      await context.Response.WriteAsJsonAsync(new
      {
        status = "Error",
        code = ErrorCode,
        message = "Please choose a new password before going on."
      });
      return;
    }

    await _next(context);
  }
}
