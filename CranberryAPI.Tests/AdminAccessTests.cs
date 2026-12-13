using System.Net;
using System.Text.Json;
using CranberryAPI.Auth;
using CranberryAPI.Models;
using CranberryAPI.Tests.Infrastructure;
using Microsoft.AspNetCore.Identity;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace CranberryAPI.Tests;

public class AdminAccessTests : IClassFixture<ApiFactory>
{
  private readonly ApiFactory _factory;
  private readonly HttpClient _http;

  public AdminAccessTests(ApiFactory factory)
  {
    _factory = factory;
    _http = factory.CreateClient();
  }

  private Task<HttpResponseMessage> StatusAsync(string token) => _http.SendAuthed(HttpMethod.Get, "/api/admin/status", token);

  [Fact]
  public async Task Admin_endpoints_need_a_sign_in()
  {
    (await StatusAsync(null)).ShouldBe(HttpStatusCode.Unauthorized);
  }

  [Fact]
  public async Task An_ordinary_user_is_refused()
  {
    Session user = await _factory.NewUserAsync(_http);
    (await StatusAsync(user.Token)).ShouldBe(HttpStatusCode.Forbidden);

    JsonElement profile = await (await _http.SendAuthed(HttpMethod.Get, "/api/users/profile", user.Token)).JsonAsync();
    Assert.False(profile.GetProperty("isAdmin").GetBoolean());
    Assert.False(profile.GetProperty("mustChangePassword").GetBoolean());
  }

  [Fact]
  public async Task The_role_is_read_from_the_database_on_every_request()
  {
    Session user = await _factory.NewUserAsync(_http);

    // Granted: the token the user already has starts working, no new sign-in needed.
    await _factory.MakeAdminAsync(user.UserId);
    (await StatusAsync(user.Token)).ShouldBe(HttpStatusCode.OK);
    JsonElement profile = await (await _http.SendAuthed(HttpMethod.Get, "/api/users/profile", user.Token)).JsonAsync();
    Assert.True(profile.GetProperty("isAdmin").GetBoolean());

    // Taken away: the same token stops working at once.
    using (IServiceScope scope = _factory.Services.CreateScope())
    {
      var users = scope.ServiceProvider.GetRequiredService<UserManager<ApplicationUser>>();
      await users.RemoveFromRoleAsync(await users.FindByIdAsync(user.UserId), Roles.Admin);
    }
    (await StatusAsync(user.Token)).ShouldBe(HttpStatusCode.Forbidden);
  }

  [Fact]
  public async Task An_ordinary_user_can_change_their_password()
  {
    Session user = await _factory.NewUserAsync(_http);

    HttpResponseMessage changed = await _http.SendAuthed(HttpMethod.Post, "/api/users/change-password", user.Token,
      new { currentPassword = user.Password, newPassword = "Another-Passw0rd" });
    changed.ShouldBe(HttpStatusCode.OK);
    string fresh = (await changed.JsonAsync()).GetProperty("token").GetString();

    (await _http.SendAuthed(HttpMethod.Get, "/api/users/profile", user.Token)).ShouldBe(HttpStatusCode.Unauthorized);
    (await _http.SendAuthed(HttpMethod.Get, "/api/users/profile", fresh)).ShouldBe(HttpStatusCode.OK);
    (await _http.SignInAsync(user.Email, user.Password)).ShouldBe(HttpStatusCode.BadRequest);
    (await _http.SignInAsync(user.Email, "Another-Passw0rd")).ShouldBe(HttpStatusCode.OK);
  }

  [Fact]
  public async Task Changing_the_password_needs_a_sign_in()
  {
    (await _http.PostAsync("/api/users/change-password", null)).ShouldBe(HttpStatusCode.Unauthorized);
  }
}
