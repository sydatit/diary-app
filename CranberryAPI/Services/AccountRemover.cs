using Microsoft.AspNetCore.Identity;
using CranberryAPI.Models;

namespace CranberryAPI.Services;

/// <summary>Deletes an account for good, with everything that belongs to it.</summary>
public static class AccountRemover
{
  /// <summary>
  /// All or nothing: the journal entries, the sleep logs and the account go in one transaction.
  /// Anything else already added to <paramref name="db"/> (the admin log line) is saved with them.
  /// </summary>
  public static async Task<IdentityResult> DeleteAsync(CranberryAPIContext db, UserManager<ApplicationUser> users, ApplicationUser user)
  {
    await using var tx = await db.Database.BeginTransactionAsync();
    // The Journals FK has no cascade, so remove the user's entries (and sleep logs) first.
    db.Journals.RemoveRange(db.Journals.Where(j => j.UserId == user.Id));
    db.SleepLogs.RemoveRange(db.SleepLogs.Where(s => s.UserId == user.Id));
    await db.SaveChangesAsync();

    IdentityResult result = await users.DeleteAsync(user);
    if (result.Succeeded) await tx.CommitAsync();
    return result;
  }
}

/// <summary>Settings of the admin area that come from the server environment.</summary>
public static class AdminSettings
{
  public const int DefaultDeleteAfterLockedDays = 30;

  /// <summary>
  /// How many days in a row an account must have been locked before an admin may delete it
  /// (Admin__DeleteAfterLockedDays). Anything that is not a whole number of at least 1 means the default:
  /// a typo in the environment must not turn the wait off.
  /// </summary>
  public static int DeleteAfterLockedDays(IConfiguration configuration) =>
    int.TryParse(configuration["Admin:DeleteAfterLockedDays"], out int days) && days >= 1 ? days : DefaultDeleteAfterLockedDays;
}
