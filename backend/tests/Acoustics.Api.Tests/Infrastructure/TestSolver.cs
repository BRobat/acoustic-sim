using Acoustics.Domain;
using Acoustics.Solvers;
using Acoustics.Solvers.Fake;
using Acoustics.Solvers.Geometric;
using Acoustics.Solvers.Wave;

namespace Acoustics.Api.Tests.Infrastructure;

/// <summary>
/// The fake solver with zero delay, plus switches chosen by the source's name:
/// "real" runs the real solver; "block" keeps running (reporting progress) until cancelled; "explode" throws.
/// </summary>
public sealed class TestSolver(SimulationMethod method) : ISolver
{
    public const string Block = "block";
    public const string Explode = "explode";
    public const string Real = "real";

    private readonly FakeSolver _inner = new(method, TimeSpan.Zero);

    public SimulationMethod Method => method;

    public SimulationOutput Run(SimulationInput input, IProgress<SolverProgress> progress, CancellationToken ct)
    {
        var names = input.Geometry.Sources.Select(s => s.Name).ToList();
        if (names.Contains(Explode)) throw new InvalidOperationException("boom");

        if (names.Contains(Block))
        {
            var deadline = DateTime.UtcNow.AddSeconds(20); // safety net so a broken test can't block the queue forever
            while (DateTime.UtcNow < deadline)
            {
                progress.Report(new SolverProgress(0.5, "blocked"));
                if (ct.WaitHandle.WaitOne(20)) ct.ThrowIfCancellationRequested();
            }
            throw new TimeoutException("Blocking test job was never cancelled");
        }

        if (names.Contains(Real)) return (method == SimulationMethod.Wave ? (ISolver)new WaveSolver() : new GeometricSolver()).Run(input, progress, ct);

        return _inner.Run(input, progress, ct);
    }
}
