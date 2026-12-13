using Microsoft.AspNetCore.Identity;
using System.Text.Json.Serialization;

namespace CranberryAPI.Models;

public class ApplicationUser : IdentityUser
{
  // Phone-detox setup
  public string DetoxStartDate { get; set; }   // YYYY-MM-DD
  public int BaselinePickups { get; set; }     // phone pickups per day before starting
  public int DailyPickupGoal { get; set; }     // target pickups per day

  // Email verification (6-digit code, stored hashed)
  [JsonIgnore] public string EmailCodeHash { get; set; }
  [JsonIgnore] public DateTime? EmailCodeExpiresAt { get; set; }
  [JsonIgnore] public DateTime? EmailCodeSentAt { get; set; }
  [JsonIgnore] public int EmailCodeAttempts { get; set; }

  // Forgotten password (6-digit code, stored hashed). Kept apart from the email verification code:
  // an account can be waiting for both, and one must never stand in for the other.
  [JsonIgnore] public string PasswordResetCodeHash { get; set; }
  [JsonIgnore] public DateTime? PasswordResetExpiresAt { get; set; }
  [JsonIgnore] public DateTime? PasswordResetSentAt { get; set; }
  [JsonIgnore] public int PasswordResetAttempts { get; set; }

  // Account bookkeeping (for the admin user list). All UTC.
  [JsonIgnore] public DateTime? CreatedAt { get; set; }      // null on accounts made before this was recorded
  [JsonIgnore] public DateTime? LastActiveAt { get; set; }   // last authenticated request, written at most once an hour
  [JsonIgnore] public DateTime? DisabledAt { get; set; }     // set while an admin has locked the account
  [JsonIgnore] public bool MustChangePassword { get; set; }  // true until a seeded account picks its own password

  [JsonIgnore]
  public List<Journal> Journals { get; set; }
}
