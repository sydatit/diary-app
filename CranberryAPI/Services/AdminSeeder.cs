using Microsoft.AspNetCore.Identity;
using CranberryAPI.Auth;
using CranberryAPI.Models;

namespace CranberryAPI.Services;

public enum AdminSeedResult { AlreadyHasAdmin, NotConfigured, Created, Promoted, SkippedUnverifiedAccount, Failed }

/// <summary>
/// Makes sure the Admin role exists and, when there is no admin at all, creates the first one from
/// Admin__Email and Admin__InitialPassword (server environment, never the repository).
/// </summary>
public static class AdminSeeder
{
  public static async Task<AdminSeedResult> SeedAsync(IServiceProvider services, string email, string initialPassword)
  {
    var roles = services.GetRequiredService<RoleManager<IdentityRole>>();
    var users = services.GetRequiredService<UserManager<ApplicationUser>>();
    ILogger log = services.GetRequiredService<ILoggerFactory>().CreateLogger(typeof(AdminSeeder));

    if (!await roles.RoleExistsAsync(Roles.Admin))
    {
      IdentityResult made = await roles.CreateAsync(new IdentityRole(Roles.Admin));
      if (!made.Succeeded) return Fail(log, "create the Admin role", made);
    }

    // Once there is an admin the variables are ignored, so changing them later cannot mint another one.
    if ((await users.GetUsersInRoleAsync(Roles.Admin)).Count > 0) return AdminSeedResult.AlreadyHasAdmin;

    email = email?.Trim();
    if (string.IsNullOrEmpty(email) || string.IsNullOrEmpty(initialPassword))
    {
      log.LogWarning("There is no admin account, and Admin__Email / Admin__InitialPassword are not both set, so none was created.");
      return AdminSeedResult.NotConfigured;
    }

    ApplicationUser user = await users.FindByEmailAsync(email);
    if (user != null)
    {
      // Somebody already registered with this address. Their password is theirs: leave it alone.
      // Only an owner who proved the address (verified the email) is made admin.
      if (!user.EmailConfirmed)
      {
        log.LogWarning("The account for the admin email is not verified yet, so it was not made admin.");
        return AdminSeedResult.SkippedUnverifiedAccount;
      }
      IdentityResult promoted = await users.AddToRoleAsync(user, Roles.Admin);
      if (!promoted.Succeeded) return Fail(log, "make the existing account admin", promoted);
      log.LogWarning("The existing account for the admin email is now admin. Its password was not changed.");
      return AdminSeedResult.Promoted;
    }

    user = new ApplicationUser
    {
      Email = email,
      UserName = await FreeUserNameAsync(users),
      EmailConfirmed = true,
      CreatedAt = DateTime.UtcNow,
      MustChangePassword = true,
    };
    // Hashed directly: the starting password is a throwaway that need not meet the password rules.
    // The one the admin picks at first sign-in does.
    user.PasswordHash = users.PasswordHasher.HashPassword(user, initialPassword);

    IdentityResult created = await users.CreateAsync(user);
    if (!created.Succeeded) return Fail(log, "create the admin account", created);
    IdentityResult added = await users.AddToRoleAsync(user, Roles.Admin);
    if (!added.Succeeded) return Fail(log, "give the new account the Admin role", added);

    log.LogWarning("Created the first admin account. Sign in and change its password now.");
    return AdminSeedResult.Created;
  }

  private static async Task<string> FreeUserNameAsync(UserManager<ApplicationUser> users)
  {
    string name = "admin";
    while (await users.FindByNameAsync(name) != null) name = "admin-" + Guid.NewGuid().ToString("N")[..6];
    return name;
  }

  private static AdminSeedResult Fail(ILogger log, string what, IdentityResult result)
  {
    log.LogError("Could not {What}: {Errors}", what, string.Join("; ", result.Errors.Select(e => e.Description)));
    return AdminSeedResult.Failed;
  }
}
