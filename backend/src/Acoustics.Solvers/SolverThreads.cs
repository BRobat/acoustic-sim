using System.Runtime.ExceptionServices;

namespace Acoustics.Solvers;

/// <summary>
/// A parallel loop on its own threads. <c>Parallel.For</c> borrows threads from the shared thread pool, which also
/// serves HTTP requests and timers; with several solvers running, that pool stalled for many seconds.
/// Here the operating system shares the CPU fairly between solver threads and everything else.
/// </summary>
internal static class SolverThreads
{
    /// <summary>Runs body(0 … count−1) in parallel. Throws the first exception of any body, or on cancellation.</summary>
    public static void For(int count, CancellationToken ct, Action<int> body)
    {
        ct.ThrowIfCancellationRequested();
        int next = -1;
        Exception? error = null;

        void Work()
        {
            try
            {
                int i;
                while (Volatile.Read(ref error) is null && !ct.IsCancellationRequested && (i = Interlocked.Increment(ref next)) < count)
                    body(i);
            }
            catch (Exception e)
            {
                Interlocked.CompareExchange(ref error, e, null);
            }
        }

        // One core stays free for the API, which runs in the same process.
        var threads = Enumerable.Range(0, Math.Clamp(Environment.ProcessorCount - 1, 1, Math.Max(1, count)))
            .Select(_ => new Thread(Work) { IsBackground = true, Priority = ThreadPriority.BelowNormal, Name = "solver" })
            .ToList();
        threads.ForEach(t => t.Start());
        threads.ForEach(t => t.Join());

        if (error is not null) ExceptionDispatchInfo.Throw(error); // keeps the original stack trace
        ct.ThrowIfCancellationRequested();
    }
}
