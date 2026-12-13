using System.ComponentModel.DataAnnotations;

namespace CranberryAPI.Models;

public static class AdminActions
{
  public const string LockUser = "LockUser";
  public const string UnlockUser = "UnlockUser";
  public const string SignOutUser = "SignOutUser";
  public const string DeleteUser = "DeleteUser";
  public const string SendPasswordReset = "SendPasswordReset";
  public const string ResendVerification = "ResendVerification";
}

/// <summary>
/// One thing an admin did to an account: who, what, to whom, when. Nothing else, and never anything a
/// user wrote. The emails are copied in, and there is no link to the accounts on purpose: the line has
/// to stay readable after the account it is about (or the admin's own) has been deleted.
/// </summary>
public class AdminAuditLog
{
  public int AdminAuditLogId { get; set; }

  public DateTime At { get; set; }            // UTC

  [Required]
  [MaxLength(40)]
  public string Action { get; set; }          // one of AdminActions

  [MaxLength(255)]
  public string ActorId { get; set; }
  [MaxLength(256)]
  public string ActorEmail { get; set; }

  [MaxLength(255)]
  public string TargetId { get; set; }
  [MaxLength(256)]
  public string TargetEmail { get; set; }
}

/// <summary>A line of the log as the admin page shows it.</summary>
public class AdminAuditDto
{
  public int Id { get; set; }
  /// <summary>UTC.</summary>
  public DateTime At { get; set; }
  public string Action { get; set; }
  public string ActorEmail { get; set; }
  public string TargetEmail { get; set; }
}

public class AdminAuditPage
{
  public List<AdminAuditDto> Items { get; set; }
  public int Total { get; set; }
  public int Page { get; set; }
  public int PageSize { get; set; }
}

public class AdminDeleteUserDto
{
  /// <summary>The account's email, typed again by the admin: deleting cannot be undone.</summary>
  [Required]
  public string Email { get; set; }
}
