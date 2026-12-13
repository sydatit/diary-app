using System.ComponentModel.DataAnnotations;

namespace CranberryAPI.Models;

public class ForgotPasswordDto
{
  [Required]
  [EmailAddress]
  public string Email { get; set; }
}

public class ResetPasswordDto
{
  [Required]
  [EmailAddress]
  public string Email { get; set; }

  [Required]
  [RegularExpression(@"^\d{6}$", ErrorMessage = "The code must be 6 digits.")]
  public string Code { get; set; }

  [Required]
  public string NewPassword { get; set; }
}
