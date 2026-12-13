using System.ComponentModel.DataAnnotations;

namespace CranberryAPI.Models;

public class JournalInputDto : IValidatableObject
{
  [Required]
  [RegularExpression(@"^\d{4}-\d{2}-\d{2}$", ErrorMessage = "Date must be in YYYY-MM-DD format.")]
  public string Date { get; set; }

  [Range(1, 5)]
  public int Mood { get; set; }

  [Range(1, 10)]
  public int UrgeLevel { get; set; }

  [Range(0, 2000)]
  public int Pickups { get; set; }

  [Range(1, 10)]
  public int? StressLevel { get; set; }

  // Room for Markdown marks on top of the words (the web app counts what the user sees, not these).
  public const int MaxDayReflection = 12000;
  public const int MaxShortText = 6000;

  [MaxLength(MaxDayReflection)] public string DayReflection { get; set; }
  [MaxLength(MaxShortText)] public string Gratitude { get; set; }
  [MaxLength(MaxShortText)] public string Win { get; set; }
  [MaxLength(MaxShortText)] public string Improvement { get; set; }

  /// <summary>
  /// "plain" or "md". Left out by web apps from before the rich editor: a new entry is then "plain",
  /// and an existing one keeps the format it has.
  /// </summary>
  public string TextFormat { get; set; }

  /// <summary>
  /// Updates only: the entry's Version as this device last saw it. If the entry has another one by now, the
  /// update is refused with 409 "VersionConflict". Left out by older web apps: those save as before.
  /// </summary>
  [Range(0, int.MaxValue)]
  public int? Version { get; set; }

  // Not [RegularExpression]: that attribute lets an empty string through.
  public IEnumerable<ValidationResult> Validate(ValidationContext context)
  {
    if (TextFormat != null && !TextFormats.IsKnown(TextFormat))
    {
      yield return new ValidationResult("TextFormat must be 'plain' or 'md'.", new[] { nameof(TextFormat) });
    }
  }
}
