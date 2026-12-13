namespace CranberryAPI.Models;

/// <summary>
/// One row of the admin user list. This is everything an admin gets to see about a user.
/// About the journal it carries a count and a date, never what was written, nor moods, stress or bedtimes.
/// AdminUserListTests pins this exact set of fields: adding one here means deciding it is safe to show.
/// </summary>
public class AdminUserDto
{
  public string UserId { get; set; }
  public string UserName { get; set; }
  public string Email { get; set; }
  public bool EmailConfirmed { get; set; }
  public bool IsAdmin { get; set; }
  /// <summary>UTC. Null on accounts created before this was recorded.</summary>
  public DateTime? CreatedAt { get; set; }
  /// <summary>UTC, accurate to about an hour. Null if never seen since this was recorded.</summary>
  public DateTime? LastActiveAt { get; set; }
  /// <summary>UTC. Set while the account is locked by an admin.</summary>
  public DateTime? DisabledAt { get; set; }
  /// <summary>UTC. From when a locked account may be deleted: the lock day plus the waiting period. Null while not locked.</summary>
  public DateTime? DeletableAt { get; set; }
  public int EntryCount { get; set; }
  /// <summary>YYYY-MM-DD of the newest journal entry, or null.</summary>
  public string LastEntryDate { get; set; }
}

public class AdminUserPage
{
  public List<AdminUserDto> Items { get; set; }
  public int Total { get; set; }
  public int Page { get; set; }
  public int PageSize { get; set; }
}
