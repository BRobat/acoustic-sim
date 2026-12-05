using Acoustics.Domain;
using Acoustics.Domain.Simulation;
using Acoustics.Solvers.Estimation;
using Acoustics.Solvers.Settings;

namespace Acoustics.Solvers.Tests;

public sealed class SettingsResolverTests
{
    [Fact]
    public void Preset_values_are_used_when_nothing_is_overridden()
    {
        var g = TestRooms.Rectangle();
        var s = SettingsResolver.Resolve(SimulationPreset.Standard, null, g, TestRooms.Model(g), TestRooms.Animation, null).Settings;

        Assert.Equal(100_000, s.RayCount);
        Assert.Equal(3, s.IsmOrder);
        Assert.Equal(1.5, s.IrLengthS);
        Assert.Equal(1500, s.FdtdGridMaxHz);
        Assert.Equal(0.25, s.HeatmapSpacingM);
        Assert.Equal(1.2, s.HeatmapHeightM);
    }

    [Fact]
    public void Overrides_replace_preset_values()
    {
        var g = TestRooms.Rectangle();
        var o = new SimulationOverrides(RayCount: 5000, IsmOrder: 1, IrLengthS: 0.8, FdtdGridMaxHz: 900, HeatmapSpacingM: 0.4);
        var s = SettingsResolver.Resolve(SimulationPreset.High, o, g, TestRooms.Model(g), TestRooms.Animation, null).Settings;

        Assert.Equal((5000, 1, 0.8, 900.0, 0.4), (s.RayCount, s.IsmOrder, s.IrLengthS, s.FdtdGridMaxHz, s.HeatmapSpacingM));
    }

    [Fact]
    public void A_reverberant_room_gets_a_longer_IR_with_a_warning()
    {
        var g = TestRooms.Rectangle("hard"); // α = 0.02 → T60 of several seconds
        var resolved = SettingsResolver.Resolve(SimulationPreset.Draft, null, g, TestRooms.Model(g), TestRooms.Animation, null);

        Assert.True(resolved.Settings.IrLengthS > 1.0);
        Assert.Contains(resolved.Warnings, w => w.StartsWith("IR extended to"));
    }

    [Fact]
    public void Limits_cap_the_IR_and_coarsen_the_heatmap()
    {
        var g = TestRooms.Rectangle("hard");
        var o = new SimulationOverrides(HeatmapSpacingM: 0.05); // 120 × 80 = 9600 cells
        var resolved = SettingsResolver.Resolve(SimulationPreset.Draft, o, g, TestRooms.Model(g), TestRooms.Animation,
            new ResolveLimits(MaxIrSeconds: 2.0, MaxHeatmapCells: 1000));

        Assert.Equal(2.0, resolved.Settings.IrLengthS);
        Assert.True(Domain.Geometry.HeatmapGrid.Create(g.Vertices, resolved.Settings.HeatmapSpacingM).Cells <= 1000);
        Assert.Equal(2, resolved.Warnings.Count(w => w.Contains("capped") || w.Contains("Heatmap spacing increased")));
    }
}

public sealed class CostEstimatorTests
{
    [Theory]
    [InlineData(700)]
    [InlineData(1500)]
    [InlineData(2200)]
    public void Fdtd_cell_size_divides_the_snap_step_and_meets_10_points_per_wavelength(double fGrid)
    {
        var g = TestRooms.Rectangle();
        var grid = FdtdGrid.For(g, fGrid);
        double c = Domain.Physics.Air.SpeedOfSound(20);

        double cellsPerSnap = g.SnapStep / grid.Dx;
        Assert.Equal(Math.Round(cellsPerSnap), cellsPerSnap, 9);    // walls on cell faces
        Assert.True(grid.Dx <= c / (fGrid * 10) + 1e-12);            // fine enough
        Assert.Equal(0.99 / Math.Sqrt(3), c * grid.Dt / grid.Dx, 9); // Courant 0.99 of the 3D limit
    }

    [Fact]
    public void Ism_image_count_for_a_box_matches_the_formula()
    {
        var g = TestRooms.Rectangle(); // 6 surfaces: order 1 → 6, order 2 → 6·5 = 30
        var s = TestRooms.Settings(g) with { IsmOrder = 2 };

        Assert.Equal(36, CostEstimator.Geometric(g, TestRooms.Model(g), s, new SolverThroughput()).IsmImages);
    }

    [Fact]
    public void Column_walls_count_as_surfaces_and_the_volume_excludes_the_column()
    {
        var g = TestRooms.Rectangle().WithColumn(TestRooms.Square(3, 1, 1)); // 10 surfaces: order 2 → 10 + 10·9 = 100
        var s = TestRooms.Settings(g) with { IsmOrder = 2 };

        Assert.Equal(100, CostEstimator.Geometric(g, TestRooms.Model(g), s, new SolverThroughput()).IsmImages);
        Assert.Equal((24 - 1) * 3, TestRooms.Model(g).Volume, 9);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void An_angled_column_makes_the_wave_geometry_approximate(bool angled)
    {
        (double, double)[] column = angled ? [(3, 1), (2.5, 1.5), (3, 2), (3.5, 1.5)] : TestRooms.Square(3, 1, 1);
        var g = TestRooms.Rectangle().WithColumn(column);
        Assert.Equal(angled, CostEstimator.Wave(g, TestRooms.Settings(g), new SolverThroughput()).ApproximateGeometry);
    }

    [Fact]
    public void Wave_estimate_reports_cells_steps_and_valid_frequency()
    {
        var g = TestRooms.Rectangle();
        var s = TestRooms.Settings(g, SimulationPreset.Standard);
        var cost = CostEstimator.Wave(g, s, new SolverThroughput());
        var grid = FdtdGrid.For(g, 1500);

        Assert.Equal(grid.Cells, cost.Cells);
        Assert.Equal(975, cost.ValidUpToHz, 6);
        Assert.InRange(cost.Steps * grid.Dt, s.IrLengthS + 0.08, s.IrLengthS + 0.1);
        Assert.True(cost.EstSeconds > 0);
    }
}

public sealed class SpeechTransmissionTests
{
    [Fact]
    public void Perfect_modulation_gives_1_and_none_gives_0()
    {
        var perfect = new double[7, 14];
        for (int b = 0; b < 7; b++) for (int f = 0; f < 14; f++) perfect[b, f] = 1;

        Assert.Equal(1.0, Metrics.SpeechTransmission.Sti(perfect), 3);
        Assert.Equal(0.0, Metrics.SpeechTransmission.Sti(new double[7, 14]), 3);
    }
}
