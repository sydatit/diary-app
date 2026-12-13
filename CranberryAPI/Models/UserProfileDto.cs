namespace CranberryAPI.Models;

public class UserProfileDto
{
  public string UserId { get; set; }
  public string UserName { get; set; }
  public string Email { get; set; }
  public string DetoxStartDate { get; set; }
  public int BaselinePickups { get; set; }
  public int DailyPickupGoal { get; set; }
  public bool IsAdmin { get; set; }
  /// <summary>True while the account still has the password it was created with; the app then only lets the user change it.</summary>
  public bool MustChangePassword { get; set; }

  public static UserProfileDto From(ApplicationUser user, bool isAdmin) => new()
  {
    UserId = user.Id,
    UserName = user.UserName,
    Email = user.Email,
    DetoxStartDate = user.DetoxStartDate,
    BaselinePickups = user.BaselinePickups,
    DailyPickupGoal = user.DailyPickupGoal,
    IsAdmin = isAdmin,
    MustChangePassword = user.MustChangePassword,
  };
}
