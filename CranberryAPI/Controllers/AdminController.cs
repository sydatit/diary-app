using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using CranberryAPI.Auth;

namespace CranberryAPI.Controllers;

/// <summary>
/// Admin-only endpoints. Nothing here may ever return what a user wrote in their journal:
/// admins manage accounts, they do not read diaries.
/// </summary>
[Route("api/admin")]
[ApiController]
[Authorize(Policy = Policies.Admin)]
public class AdminController : ControllerBase
{
  // GET: api/admin/status
  // Lets the web app (and the tests) check that the caller is let into the admin area.
  [HttpGet("status")]
  public IActionResult Status() => Ok(new { status = "ok" });
}
