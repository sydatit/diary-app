using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;
using CranberryAPI.Models;
using CranberryAPI.Services;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using Microsoft.IdentityModel.Tokens;

namespace CranberryAPI.Tests.Infrastructure;

/// <summary>
/// The real API over TestServer, with a throwaway SQLite database, a fake mailbox and a fake transcriber.
/// </summary>
public class ApiFactory : WebApplicationFactory<Program>
{
  public const string JwtSecret = "test-secret-that-is-at-least-32-characters-long";
  public const string JwtIssuer = "http://test.local";

  private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"cranberry-test-{Guid.NewGuid():N}.db");

  public FakeEmailService Email { get; } = new();
  public FakeTranscriber Transcriber { get; } = new();

  /// <summary>
  /// False (the default): emails the API sends "after the answer" are sent before it instead, so a test can
  /// read the mailbox as soon as it has the answer. True: the real queue, for tests about response times.
  /// </summary>
  protected virtual bool QueuedMail => false;

  /// <summary>Resolves once every email queued so far has been sent (or has failed).</summary>
  public Task MailIdleAsync() => Services.GetRequiredService<BackgroundMail>().WhenIdleAsync();

  static ApiFactory()
  {
    // .NET 6 minimal hosting reads builder.Configuration before WebApplicationFactory can add settings,
    // so the values Program.cs needs at startup come from environment variables.
    Environment.SetEnvironmentVariable("JWT__Secret", JwtSecret);
    Environment.SetEnvironmentVariable("JWT__ValidIssuer", JwtIssuer);
    Environment.SetEnvironmentVariable("JWT__ValidAudience", JwtIssuer);
    Environment.SetEnvironmentVariable("Database__MigrateOnStartup", "false");
    Environment.SetEnvironmentVariable("Logging__LogLevel__Default", "Warning");
    Environment.SetEnvironmentVariable("Logging__LogLevel__Microsoft.AspNetCore", "Warning");
    Environment.SetEnvironmentVariable("Logging__LogLevel__Microsoft.AspNetCore.HttpsPolicy", "Error");
    Environment.SetEnvironmentVariable("ConnectionStrings__DefaultConnection", "Server=unused");
  }

  protected override void ConfigureWebHost(IWebHostBuilder builder)
  {
    builder.UseEnvironment("Testing");
    builder.ConfigureTestServices(services =>
    {
      services.RemoveAll<DbContextOptions<CranberryAPIContext>>();
      services.AddDbContext<CranberryAPIContext>(o => o.UseSqlite($"Data Source={_dbPath}"));

      services.RemoveAll<IEmailService>();
      services.AddSingleton<IEmailService>(Email);
      if (!QueuedMail)
      {
        services.RemoveAll<IBackgroundMail>();
        services.AddSingleton<IBackgroundMail, InlineMail>();
      }
      services.RemoveAll<ITranscriptionService>();
      services.AddSingleton<ITranscriptionService>(Transcriber);
    });
  }

  protected override IHost CreateHost(IHostBuilder builder)
  {
    IHost host = base.CreateHost(builder);
    using IServiceScope scope = host.Services.CreateScope();
    scope.ServiceProvider.GetRequiredService<CranberryAPIContext>().Database.EnsureCreated();
    return host;
  }

  /// <summary>Run something against the database directly (seed or inspect state).</summary>
  public async Task WithDbAsync(Func<CranberryAPIContext, Task> action)
  {
    using IServiceScope scope = Services.CreateScope();
    await action(scope.ServiceProvider.GetRequiredService<CranberryAPIContext>());
  }

  /// <summary>Give an existing user the Admin role (creating the role on first use).</summary>
  public async Task MakeAdminAsync(string userId)
  {
    using IServiceScope scope = Services.CreateScope();
    var roles = scope.ServiceProvider.GetRequiredService<Microsoft.AspNetCore.Identity.RoleManager<Microsoft.AspNetCore.Identity.IdentityRole>>();
    var users = scope.ServiceProvider.GetRequiredService<Microsoft.AspNetCore.Identity.UserManager<ApplicationUser>>();
    if (!await roles.RoleExistsAsync(CranberryAPI.Auth.Roles.Admin)) await roles.CreateAsync(new Microsoft.AspNetCore.Identity.IdentityRole(CranberryAPI.Auth.Roles.Admin));
    await users.AddToRoleAsync(await users.FindByIdAsync(userId), CranberryAPI.Auth.Roles.Admin);
  }

  /// <summary>A token signed with the test key; used to forge tokens the API must reject.</summary>
  public static string MintToken(string userId, string stamp = null, DateTime? expires = null)
  {
    var claims = new List<Claim> { new("userId", userId), new("userName", "forged") };
    if (stamp != null) claims.Add(new Claim("stamp", stamp));
    var token = new JwtSecurityToken(
      issuer: JwtIssuer,
      audience: JwtIssuer,
      claims: claims,
      notBefore: expires.HasValue ? expires.Value.AddHours(-1) : null,
      expires: expires ?? DateTime.UtcNow.AddHours(1),
      signingCredentials: new SigningCredentials(new SymmetricSecurityKey(Encoding.UTF8.GetBytes(JwtSecret)), SecurityAlgorithms.HmacSha256));
    return new JwtSecurityTokenHandler().WriteToken(token);
  }

  protected override void Dispose(bool disposing)
  {
    base.Dispose(disposing);
    if (!disposing) return;
    Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
    foreach (string f in new[] { _dbPath, _dbPath + "-wal", _dbPath + "-shm" })
    {
      try { File.Delete(f); } catch (IOException) { }
    }
  }
}

/// <summary>The API with its real mail queue: the answer goes out first, the email after.</summary>
public class QueuedMailApiFactory : ApiFactory
{
  protected override bool QueuedMail => true;
}

/// <summary>Does the queued work at once, the way the queue would (own scope, failures only logged).</summary>
public class InlineMail : IBackgroundMail
{
  private readonly IServiceScopeFactory _scopes;
  private readonly Microsoft.Extensions.Logging.ILogger<InlineMail> _logger;

  public InlineMail(IServiceScopeFactory scopes, Microsoft.Extensions.Logging.ILogger<InlineMail> logger)
  {
    _scopes = scopes;
    _logger = logger;
  }

  public Task QueueAsync(string what, Func<IServiceProvider, Task> work) => BackgroundMail.RunAsync(_scopes, _logger, what, work);
}
