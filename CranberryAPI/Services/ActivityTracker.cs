using Microsoft.EntityFrameworkCore;
using CranberryAPI.Models;

namespace CranberryAPI.Services;

/// <summary>Records when a user was last seen, for the admin user list.</summary>
public static class ActivityTracker
{
  /// <summary>How stale <see cref="ApplicationUser.LastActiveAt"/> may get before it is written again.</summary>
  public static readonly TimeSpan WriteInterval = TimeSpan.FromHours(1);

  /// <summary>
  /// Called on every authenticated request; writes at most once per <see cref="WriteInterval"/> per user.
  /// A single-column UPDATE, so it cannot clash with whatever the request itself saves on the user,
  /// and it never fails the request: this is bookkeeping, not something a user should get an error for.
  /// </summary>
  public static async Task TouchAsync(IServiceProvider services, ApplicationUser user)
  {
    DateTime now = DateTime.UtcNow;
    if (user.LastActiveAt.HasValue && now - user.LastActiveAt.Value < WriteInterval) return;

    try
    {
      var db = services.GetRequiredService<CranberryAPIContext>();
      await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE AspNetUsers SET LastActiveAt = {now} WHERE Id = {user.Id}");
    }
    catch (Exception ex)
    {
      services.GetRequiredService<ILoggerFactory>().CreateLogger(typeof(ActivityTracker))
        .LogWarning(ex, "Could not record activity for user {UserId}", user.Id);
    }
  }
}
