using System.ComponentModel.DataAnnotations;

namespace CranberryAPI.Models;

public class ChangePasswordDto
{
  [Required] public string CurrentPassword { get; set; }
  [Required] public string NewPassword { get; set; }
}
