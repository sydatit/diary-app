using System.Threading.Channels;

namespace CranberryAPI.Services;

/// <summary>
/// Emails that a stranger can trigger (register, resend code, forgotten password) are sent after the
/// answer has gone out. Sending takes a second or so, and only happens when the address has an account
/// (or has none): an answer that waited for it would say which, by how long it took.
/// </summary>
public interface IBackgroundMail
{
  /// <summary>
  /// Do `work` soon, in a scope of its own (the request's services are gone by then). `what` names it in
  /// the log if it fails; a failure is logged and nothing else: the request was answered long before.
  /// </summary>
  Task QueueAsync(string what, Func<IServiceProvider, Task> work);
}

public class BackgroundMail : BackgroundService, IBackgroundMail
{
  /// <summary>More than this waiting means something is flooding the endpoints: the rest is dropped.</summary>
  public const int Capacity = 500;

  private readonly Channel<(string What, Func<IServiceProvider, Task> Work)> _queue =
    Channel.CreateBounded<(string, Func<IServiceProvider, Task>)>(new BoundedChannelOptions(Capacity) { SingleReader = true });
  private readonly IServiceScopeFactory _scopes;
  private readonly ILogger<BackgroundMail> _logger;
  private int _outstanding;

  public BackgroundMail(IServiceScopeFactory scopes, ILogger<BackgroundMail> logger)
  {
    _scopes = scopes;
    _logger = logger;
  }

  public Task QueueAsync(string what, Func<IServiceProvider, Task> work)
  {
    Interlocked.Increment(ref _outstanding);
    if (!_queue.Writer.TryWrite((what, work)))
    {
      Interlocked.Decrement(ref _outstanding);
      _logger.LogWarning("Mail queue is full; dropped: {What}", what);
    }
    return Task.CompletedTask;
  }

  /// <summary>Resolves once everything queued so far has been dealt with (tests wait on this).</summary>
  public async Task WhenIdleAsync()
  {
    while (Volatile.Read(ref _outstanding) > 0) await Task.Delay(5);
  }

  protected override async Task ExecuteAsync(CancellationToken stoppingToken)
  {
    await foreach ((string what, Func<IServiceProvider, Task> work) in _queue.Reader.ReadAllAsync(stoppingToken))
    {
      await RunAsync(_scopes, _logger, what, work);
      Interlocked.Decrement(ref _outstanding);
    }
  }

  public static async Task RunAsync(IServiceScopeFactory scopes, ILogger logger, string what, Func<IServiceProvider, Task> work)
  {
    try
    {
      using IServiceScope scope = scopes.CreateScope();
      await work(scope.ServiceProvider);
    }
    catch (Exception ex)
    {
      logger.LogError(ex, "Background mail failed: {What}", what);
    }
  }
}
