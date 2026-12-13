using System.Net;
using System.Text.Json;
using CranberryAPI.Auth;
using CranberryAPI.Models;
using CranberryAPI.Services;
using CranberryAPI.Tests.Infrastructure;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace CranberryAPI.Tests;

/// <summary>Each test gets its own database: "is there an admin yet?" is a question about the whole app.</summary>
public class AdminSeedTests : IDisposable
{
  private const string AdminEmail = "admin@example.com";
  // On purpose weaker than the password rules allow (no lowercase, no symbol): the starting password is exempt.
  private const string Initial = "TEMP1234";
  private const string Chosen = "My-new-Passw0rd";

  private readonly ApiFactory _factory = new();
  private readonly HttpClient _http;

  public AdminSeedTests()
  {
    _http = _factory.CreateClient();
  }

  public void Dispose() => _factory.Dispose();

  private async Task<AdminSeedResult> SeedAsync(string email = AdminEmail, string password = Initial)
  {
    using IServiceScope scope = _factory.Services.CreateScope();
    return await AdminSeeder.SeedAsync(scope.ServiceProvider, email, password);
  }

  private async Task<T> WithUsersAsync<T>(Func<UserManager<ApplicationUser>, Task<T>> action)
  {
    using IServiceScope scope = _factory.Services.CreateScope();
    return await action(scope.ServiceProvider.GetRequiredService<UserManager<ApplicationUser>>());
  }

  private Task<int> AdminCountAsync() => WithUsersAsync(async users => (await users.GetUsersInRoleAsync(Roles.Admin)).Count);

  private async Task<Session> SignInAsync(string email, string password)
  {
    HttpResponseMessage res = await _http.SignInAsync(email, password);
    res.ShouldBe(HttpStatusCode.OK);
    JsonElement body = await res.JsonAsync();
    return new Session(email, password, body.GetProperty("userId").GetString(), body.GetProperty("token").GetString());
  }

  private Task<HttpResponseMessage> ChangeAsync(string token, string current, string next) =>
    _http.SendAuthed(HttpMethod.Post, "/api/users/change-password", token, new { currentPassword = current, newPassword = next });

  [Fact]
  public async Task Creates_the_first_admin_from_the_configured_email_and_password()
  {
    Assert.Equal(AdminSeedResult.Created, await SeedAsync());

    ApplicationUser admin = await WithUsersAsync(users => users.FindByEmailAsync(AdminEmail));
    Assert.True(admin.EmailConfirmed);
    Assert.True(admin.MustChangePassword);
    Assert.NotNull(admin.CreatedAt);
    Assert.True(await WithUsersAsync(users => users.IsInRoleAsync(admin, Roles.Admin)));

    // The starting password works for signing in even though it breaks the password rules.
    await SignInAsync(AdminEmail, Initial);
  }

  [Fact]
  public async Task Does_nothing_once_an_admin_exists()
  {
    Assert.Equal(AdminSeedResult.Created, await SeedAsync());
    Assert.Equal(AdminSeedResult.AlreadyHasAdmin, await SeedAsync());
    Assert.Equal(AdminSeedResult.AlreadyHasAdmin, await SeedAsync("someone-else@example.com", "Another1234"));

    Assert.Equal(1, await AdminCountAsync());
    Assert.Null(await WithUsersAsync(users => users.FindByEmailAsync("someone-else@example.com")));
    // Seeding again must not reset the admin's password either.
    Session admin = await SignInAsync(AdminEmail, Initial);
    (await ChangeAsync(admin.Token, Initial, Chosen)).ShouldBe(HttpStatusCode.OK);
    Assert.Equal(AdminSeedResult.AlreadyHasAdmin, await SeedAsync());
    await SignInAsync(AdminEmail, Chosen);
    (await _http.SignInAsync(AdminEmail, Initial)).ShouldBe(HttpStatusCode.BadRequest);
  }

  [Theory]
  [InlineData(null, Initial)]
  [InlineData("", Initial)]
  [InlineData(AdminEmail, null)]
  [InlineData(AdminEmail, "")]
  public async Task Creates_nobody_when_the_email_or_password_is_missing(string email, string password)
  {
    Assert.Equal(AdminSeedResult.NotConfigured, await SeedAsync(email, password));
    Assert.Equal(0, await AdminCountAsync());
    await _factory.WithDbAsync(async db => Assert.Equal(0, await db.Users.CountAsync()));
  }

  [Fact]
  public async Task An_existing_verified_account_with_that_email_becomes_admin_and_keeps_its_password()
  {
    Session owner = await _factory.NewUserAsync(_http);

    Assert.Equal(AdminSeedResult.Promoted, await SeedAsync(owner.Email, Initial));

    ApplicationUser user = await WithUsersAsync(users => users.FindByEmailAsync(owner.Email));
    Assert.False(user.MustChangePassword);
    await SignInAsync(owner.Email, owner.Password);
    (await _http.SignInAsync(owner.Email, Initial)).ShouldBe(HttpStatusCode.BadRequest);
    (await _http.SendAuthed(HttpMethod.Get, "/api/admin/status", owner.Token)).ShouldBe(HttpStatusCode.OK);
  }

  [Fact]
  public async Task An_unverified_account_with_that_email_is_not_made_admin()
  {
    string email = ApiClient.NewEmail();
    (await _http.RegisterAsync(email)).EnsureSuccessStatusCode();

    Assert.Equal(AdminSeedResult.SkippedUnverifiedAccount, await SeedAsync(email, Initial));
    Assert.Equal(0, await AdminCountAsync());
  }

  [Fact]
  public async Task The_seeded_admin_can_do_nothing_but_change_the_password()
  {
    await SeedAsync();
    Session admin = await SignInAsync(AdminEmail, Initial);

    foreach ((HttpMethod method, string url) in new[]
    {
      (HttpMethod.Get, $"/api/users/{admin.UserId}"),
      (HttpMethod.Get, $"/api/users/{admin.UserId}/journals"),
      (HttpMethod.Post, $"/api/users/{admin.UserId}/journals"),
      (HttpMethod.Get, $"/api/users/{admin.UserId}/sleep"),
      (HttpMethod.Put, $"/api/users/{admin.UserId}"),
      (HttpMethod.Delete, $"/api/users/{admin.UserId}"),
      (HttpMethod.Get, "/api/admin/status"),
    })
    {
      HttpResponseMessage res = await _http.SendAuthed(method, url, admin.Token, method == HttpMethod.Get ? null : new { });
      res.ShouldBe(HttpStatusCode.Forbidden);
      Assert.Equal("PasswordChangeRequired", await res.CodeAsync());
    }

    // An upload is refused the same way, before the recording is looked at.
    bool transcribed = false;
    _factory.Transcriber.Next = () => { transcribed = true; return FakeTranscriber.Pieces("ok"); };
    var upload = ApiClient.Authed(HttpMethod.Post, "/api/diary/voice-to-diary", admin.Token);
    upload.Content = new MultipartFormDataContent { { new ByteArrayContent(new byte[] { 1, 2, 3 }), "file", "note.webm" } };
    HttpResponseMessage refused = await _http.SendAsync(upload);
    refused.ShouldBe(HttpStatusCode.Forbidden);
    Assert.Equal("PasswordChangeRequired", await refused.CodeAsync());
    Assert.False(transcribed);

    // The profile stays readable, and says why.
    HttpResponseMessage profile = await _http.SendAuthed(HttpMethod.Get, "/api/users/profile", admin.Token);
    profile.ShouldBe(HttpStatusCode.OK);
    JsonElement body = await profile.JsonAsync();
    Assert.True(body.GetProperty("mustChangePassword").GetBoolean());
    Assert.True(body.GetProperty("isAdmin").GetBoolean());
  }

  [Fact]
  public async Task Changing_the_password_opens_the_app_and_revokes_the_old_token()
  {
    await SeedAsync();
    Session admin = await SignInAsync(AdminEmail, Initial);

    HttpResponseMessage changed = await ChangeAsync(admin.Token, Initial, Chosen);
    changed.ShouldBe(HttpStatusCode.OK);
    string fresh = (await changed.JsonAsync()).GetProperty("token").GetString();

    (await _http.SendAuthed(HttpMethod.Get, "/api/users/profile", admin.Token)).ShouldBe(HttpStatusCode.Unauthorized);
    (await _http.SendAuthed(HttpMethod.Get, $"/api/users/{admin.UserId}/journals", fresh)).ShouldBe(HttpStatusCode.OK);
    (await _http.SendAuthed(HttpMethod.Get, "/api/admin/status", fresh)).ShouldBe(HttpStatusCode.OK);

    JsonElement profile = await (await _http.SendAuthed(HttpMethod.Get, "/api/users/profile", fresh)).JsonAsync();
    Assert.False(profile.GetProperty("mustChangePassword").GetBoolean());

    (await _http.SignInAsync(AdminEmail, Initial)).ShouldBe(HttpStatusCode.BadRequest);
    await SignInAsync(AdminEmail, Chosen);
  }

  [Fact]
  public async Task The_new_password_must_be_right_different_and_strong_enough()
  {
    await SeedAsync();
    Session admin = await SignInAsync(AdminEmail, Initial);

    HttpResponseMessage wrong = await ChangeAsync(admin.Token, "not-the-password", Chosen);
    wrong.ShouldBe(HttpStatusCode.BadRequest);
    Assert.Equal("WrongPassword", await wrong.CodeAsync());

    HttpResponseMessage same = await ChangeAsync(admin.Token, Initial, Initial);
    same.ShouldBe(HttpStatusCode.BadRequest);
    Assert.Equal("SamePassword", await same.CodeAsync());

    // The password rules apply to the password the admin picks.
    (await ChangeAsync(admin.Token, Initial, "EFGH5678")).ShouldBe(HttpStatusCode.BadRequest);

    // Still locked in after three failed tries.
    (await _http.SendAuthed(HttpMethod.Get, "/api/admin/status", admin.Token)).ShouldBe(HttpStatusCode.Forbidden);
  }
}
