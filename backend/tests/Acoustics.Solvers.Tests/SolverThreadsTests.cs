namespace Acoustics.Solvers.Tests;

public sealed class SolverThreadsTests
{
    [Fact]
    public void Runs_every_index_once()
    {
        var hits = new int[10_000];
        SolverThreads.For(hits.Length, CancellationToken.None, i => Interlocked.Increment(ref hits[i]));
        Assert.All(hits, h => Assert.Equal(1, h));
        SolverThreads.For(0, CancellationToken.None, _ => Assert.Fail("nothing to do"));
    }

    [Fact]
    public void Passes_on_exceptions_and_cancellation()
    {
        Assert.Throws<InvalidOperationException>(() =>
            SolverThreads.For(100, CancellationToken.None, i => { if (i == 7) throw new InvalidOperationException(); }));

        using var cts = new CancellationTokenSource();
        Assert.ThrowsAny<OperationCanceledException>(() => SolverThreads.For(int.MaxValue, cts.Token, i => { if (i == 100) cts.Cancel(); }));
    }

    [Fact]
    public void Does_not_use_the_thread_pool()
    {
        int pooled = 0;
        SolverThreads.For(1000, CancellationToken.None, _ => { if (Thread.CurrentThread.IsThreadPoolThread) Interlocked.Increment(ref pooled); });
        Assert.Equal(0, pooled);
    }
}
