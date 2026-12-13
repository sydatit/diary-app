using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;

namespace CranberryAPI.Models;

public static class TextFormats
{
  public const string Plain = "plain";
  public const string Markdown = "md";

  public static bool IsKnown(string value) => value == Plain || value == Markdown;
}

public class Journal
{
  public int JournalId { get; set; }

  [Required]
  [MaxLength(10)]
  public string Date { get; set; }          // YYYY-MM-DD, one entry per user per day

  public int Mood { get; set; }             // 1..5
  public int UrgeLevel { get; set; }        // 1..10, how strongly you wanted to grab the phone
  public int Pickups { get; set; }          // phone pickups that day (no longer shown in the web app)
  public int? StressLevel { get; set; }     // 1..10, null on entries written before stress tracking

  public string DayReflection { get; set; } // How was today?
  public string Gratitude { get; set; }     // What am I grateful for?
  public string Win { get; set; }           // What did I do well?
  public string Improvement { get; set; }   // One thing to improve

  /// <summary>
  /// How the four texts above are written: "plain" (as typed into the old text boxes) or "md" (Markdown from the
  /// rich editor). Entries are never converted in bulk: an old one stays "plain" until its owner saves it again.
  /// </summary>
  [Required]
  [MaxLength(10)]
  public string TextFormat { get; set; } = TextFormats.Plain;

  /// <summary>
  /// Goes up by one each time the entry is saved. A device sends back the number it last saw: if the entry
  /// has moved on since (saved from another device), the save is refused instead of written over it.
  /// </summary>
  [ConcurrencyCheck]
  public int Version { get; set; }

  public string UserId { get; set; }
  [JsonIgnore]
  public ApplicationUser User { get; set; }
}
