using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Identity;
using CranberryAPI.Models;

namespace CranberryAPI.Auth;

public static class Roles
{
  public const string Admin = "Admin";
}

public static class Policies
{
  /// <summary>Signed in, and an admin right now according to the database.</summary>
  public const string Admin = "Admin";
}

public class AdminRequirement : IAuthorizationRequirement { }

/// <summary>
/// Looks the role up on every request instead of trusting a claim in the token: tokens live for weeks,
/// and taking the role away has to work at once.
/// </summary>
public class AdminRequirementHandler : AuthorizationHandler<AdminRequirement>
{
  private readonly UserManager<ApplicationUser> _userManager;

  public AdminRequirementHandler(UserManager<ApplicationUser> userManager)
  {
    _userManager = userManager;
  }

  protected override async Task HandleRequirementAsync(AuthorizationHandlerContext context, AdminRequirement requirement)
  {
    string userId = context.User.FindFirst("userId")?.Value;
    if (string.IsNullOrEmpty(userId)) return;

    ApplicationUser user = await _userManager.FindByIdAsync(userId);
    if (user != null && await _userManager.IsInRoleAsync(user, Roles.Admin)) context.Succeed(requirement);
  }
}
