using Acoustics.Domain;
using Acoustics.Domain.Geometry;
using Acoustics.Domain.Physics;
using Acoustics.Solvers.Estimation;
using Acoustics.Solvers.Wave;

namespace Acoustics.Solvers.Tests;

/// <summary>The bare FDTD kernel, without sources' calibration or metrics (spec §11.1, P3 and P4).</summary>
public sealed class FdtdKernelTests
{
    private static FdtdSimulation Create(RoomGeometry g, double fGrid, double xi)
    {
        var room = TestRooms.Model(g);
        return new FdtdSimulation(g, room, FdtdGrid.For(g, fGrid), Enumerable.Repeat(xi, room.Surfaces.Count).ToArray());
    }

    /// <summary>The leapfrog energy ½Σp² + ½Σu(n−½)·u(n+½), which the exact scheme conserves.</summary>
    private static double Energy(FdtdSimulation sim, Action step)
    {
        var cells = new List<int>();
        for (int x = 0; x < sim.Grid.Nx; x++)
            for (int z = 0; z < sim.Grid.Nz; z++)
                for (int y = 0; sim.IsInside(x, z) && y < sim.Grid.Ny; y++) cells.Add(sim.Index(x, y, z));
        double e = cells.Sum(i => (double)sim.Pressure[i] * sim.Pressure[i]);
        var old = cells.Select(i => (sim.Velocity(0, i), sim.Velocity(1, i), sim.Velocity(2, i))).ToArray();
        step();
        for (int k = 0; k < cells.Count; k++)
            e += (double)old[k].Item1 * sim.Velocity(0, cells[k]) + (double)old[k].Item2 * sim.Velocity(1, cells[k]) + (double)old[k].Item3 * sim.Velocity(2, cells[k]);
        return e / 2;
    }

    private static void Steps(FdtdSimulation sim, int n, Action<int>? after = null) =>
        sim.Run(n, _ => { }, after ?? (_ => { }), CancellationToken.None);

    [Theory]
    [InlineData(new double[] { 0, 0, 6, 0, 6, 4, 0, 4 })]                   // box: every wall on cell faces
    [InlineData(new double[] { 0, 0, 6, 0, 6, 2, 4, 4, 0, 4 })]             // one wall at 45°
    [InlineData(new double[] { 0, 0, 6, 0, 0, 1.3 })]                       // a thin triangle with a shallow wall
    public void Staircase_walls_absorb_like_the_real_walls(double[] xz)
    {
        // With ξ = 1 everywhere, Σ ξ · face width over all side faces must equal the perimeter, however the walls are cut.
        var points = Enumerable.Range(0, xz.Length / 2).Select(i => (xz[2 * i], xz[2 * i + 1])).ToArray();
        var g = TestRooms.FromPoints(points, "medium");
        var sim = Create(g, 500, 1);
        double perimeter = points.Select((p, i) => Math.Sqrt(Math.Pow(points[(i + 1) % points.Length].Item1 - p.Item1, 2)
            + Math.Pow(points[(i + 1) % points.Length].Item2 - p.Item2, 2))).Sum();
        Assert.Equal(1, sim.LateralAdmittanceLength / perimeter, 5);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void Column_walls_absorb_like_the_real_walls_and_column_cells_are_outside(bool angled)
    {
        // 6 × 4 box with a square column (perimeter 4) or a diamond column (perimeter 4·√0.5).
        (double, double)[] column = angled ? [(3, 1), (2.5, 1.5), (3, 2), (3.5, 1.5)] : TestRooms.Square(2.5, 1, 1);
        var g = TestRooms.Rectangle().WithColumn(column);
        var sim = Create(g, 500, 1);
        double perimeter = 20 + (angled ? 4 * Math.Sqrt(0.5) : 4);
        Assert.Equal(1, sim.LateralAdmittanceLength / perimeter, 5);

        int x = (int)(3.0 / sim.Grid.Dx), z = (int)(1.5 / sim.Grid.Dx); // a cell in the middle of the column
        Assert.False(sim.IsInside(x, z));
        Assert.True(sim.IsInside(x, (int)(0.5 / sim.Grid.Dx)));
    }

    [Fact]
    public void P3_energy_is_conserved_with_rigid_walls()
    {
        var sim = Create(TestRooms.LShape(), 300, 0);
        sim.AddPressure(sim.Index(5, 4, 7), 1);
        sim.AddVelocity(0, sim.Index(9, 8, 3), 0.5f);
        double before = Energy(sim, () => Steps(sim, 1));
        Steps(sim, 10_000);
        double after = Energy(sim, () => Steps(sim, 1));
        Assert.Equal(1, after / before, 0.001);
    }

    [Theory]
    [InlineData(0.05)]
    [InlineData(1.0)]
    [InlineData(20.0)] // softer than any material: must still be stable
    public void Absorbing_walls_only_remove_energy(double xi)
    {
        var sim = Create(TestRooms.LShape(), 300, xi);
        sim.AddPressure(sim.Index(5, 4, 7), 1);
        double last = double.PositiveInfinity;
        for (int i = 0; i < 20; i++)
        {
            double e = Energy(sim, () => Steps(sim, 1));
            Assert.True(e < last, $"energy rose from {last} to {e}");
            last = e;
            Steps(sim, 100);
        }
    }

    [Fact]
    public void P4_shoebox_modes_are_within_1_percent()
    {
        var g = TestRooms.FromPoints([(0, 0), (5, 0), (5, 4), (0, 4)], "hard");
        var sim = Create(g, 340, 0); // 10 cm cells
        double c = Air.SpeedOfSound(20);
        // A corner excites and hears every mode.
        sim.AddPressure(sim.Index(0, 0, 0), 1);
        int n = (int)(6 / sim.Grid.Dt), at = sim.Index(0, 0, 0);
        var signal = new double[n];
        Steps(sim, n, i => signal[i] = sim.Pressure[at]);
        double mean = signal.Average();
        for (int i = 0; i < n; i++) signal[i] = (signal[i] - mean) * (0.5 - 0.5 * Math.Cos(2 * Math.PI * i / n));

        double Magnitude(double f)
        {
            double re = 0, im = 0;
            for (int i = 0; i < n; i++)
            {
                var (sin, cos) = Math.SinCos(2 * Math.PI * f * i * sim.Grid.Dt);
                re += signal[i] * cos;
                im += signal[i] * sin;
            }
            return Math.Sqrt(re * re + im * im);
        }

        var modes = (from x in Enumerable.Range(0, 7) from y in Enumerable.Range(0, 7) from z in Enumerable.Range(0, 7)
                     where x + y + z > 0
                     orderby x * x / 25.0 + y * y / 9.0 + z * z / 16.0
                     select c / 2 * Math.Sqrt(x * x / 25.0 + y * y / 9.0 + z * z / 16.0)).Take(20).ToList();
        foreach (double f in modes)
        {
            // A true spectral peak: higher than its surroundings, not just the edge of a neighbour.
            var scan = Enumerable.Range(-15, 31).Select(i => f * (1 + i * 0.001)).ToArray();
            var level = scan.Select(Magnitude).ToArray();
            bool peak = Enumerable.Range(5, 21).Any(i => level[i] > level[i - 1] && level[i] > level[i + 1]);
            Assert.True(peak, $"no spectral peak within 1% of {f:0.0} Hz");
        }
    }

    [Fact]
    public void The_result_does_not_depend_on_thread_timing()
    {
        float[] Once()
        {
            var sim = Create(TestRooms.LShape(), 700, 0.1);
            sim.AddPressure(sim.Index(20, 14, 17), 1);
            Steps(sim, 500);
            return sim.Pressure.ToArray();
        }
        Assert.True(Once().AsSpan().SequenceEqual(Once()));
    }
}
