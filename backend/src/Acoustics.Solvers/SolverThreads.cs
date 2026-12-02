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

        Start(Count(count), Work);
        if (error is not null) ExceptionDispatchInfo.Throw(error); // keeps the original stack trace
        ct.ThrowIfCancellationRequested();
    }

    /// <summary>Threads to use for this many pieces of work. One core stays free for the API, which runs in the same process.</summary>
    public static int Count(int work) => Math.Clamp(Environment.ProcessorCount - 1, 1, Math.Max(1, work));

    /// <summary>Runs the same body on several threads at once and waits for all of them. Throws the first exception.</summary>
    public static void Run(int threads, Action body)
    {
        Exception? error = null;
        Start(threads, () =>
        {
            try { body(); }
            catch (Exception e) { Interlocked.CompareExchange(ref error, e, null); }
        });
        if (error is not null) ExceptionDispatchInfo.Throw(error);
    }

    private static void Start(int count, ThreadStart work)
    {
        var threads = Enumerable.Range(0, count)
            .Select(_ => new Thread(work) { IsBackground = true, Priority = ThreadPriority.BelowNormal, Name = "solver" })
            .ToList();
        threads.ForEach(t => t.Start());
        threads.ForEach(t => t.Join());
    }
}
