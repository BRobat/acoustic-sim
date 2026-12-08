using Acoustics.Domain;
using Acoustics.Domain.Geometry;
using Acoustics.Domain.Physics;

namespace Acoustics.Solvers.Geometric;

/// <summary>One specular arrival: distance travelled and energy per band as intensity (W/m²), air absorption included.</summary>
public sealed record Arrival(double Distance, int Order, double[] Intensity);

/// <summary>Image sources of one source up to a given order (spec §7.2). Built once, then queried per receiver. Thread-safe.</summary>
public sealed class ImageSources
{
    /// <summary>The image count grows exponentially with the order; stop before running out of memory.</summary>
    public const int MaxImages = 2_000_000;

    private const double Eps = 1e-7;
    private const double MinDistance = 0.1; // a heatmap cell can coincide with the source

    private readonly record struct Image(Vec3 Position, int Parent, int Surface, int Order, int Group);

    private readonly RoomModel _room;
    private readonly SoundSource _source;
    private readonly Vec3 _axis;
    private readonly double[] _power, _air;
    private readonly List<Image> _images = [];
    private readonly bool _convex;

    public ImageSources(RoomGeometry g, RoomModel room, SoundSource source, int maxOrder, CancellationToken ct = default)
    {
        (_room, _source) = (room, source);
        _axis = Directivity.Axis(source.YawDeg, source.PitchDeg);
        _power = SourcePower.BandPowersWatts(source.Level);
        _air = Air.EnergyAttenuationPerBand(g.Environment.TemperatureC, g.Environment.HumidityPct);
        _convex = IsConvex(room); // a room with a column, a step or an inward slope is not

        // Images at the same position describe the same straight path. Only one of them may count per receiver:
        // a path that hits an edge exactly would otherwise be found twice (wall A then B, and B then A).
        var groups = new Dictionary<(long, long, long), int>();
        int Group(Vec3 p)
        {
            var key = ((long)Math.Round(p.X * 1e5), (long)Math.Round(p.Y * 1e5), (long)Math.Round(p.Z * 1e5));
            if (!groups.TryGetValue(key, out int id)) groups[key] = id = groups.Count;
            return id;
        }

        _images.Add(new Image(source.Position, -1, -1, 0, Group(source.Position)));
        for (int i = 0; i < _images.Count && _images[i].Order < maxOrder; i++)
        {
            ct.ThrowIfCancellationRequested();
            var parent = _images[i];
            for (int j = 0; j < room.Surfaces.Count; j++)
            {
                double distance = Height(j, parent.Position);
                if (distance <= Eps) continue; // behind the plane: no reflection there (also covers j == parent.Surface)
                if (_images.Count >= MaxImages)
                    throw new InvalidOperationException($"More than {MaxImages} image sources; lower the ISM order.");
                var position = parent.Position - room.Surfaces[j].Normal * (2 * distance);
                _images.Add(new Image(position, i, j, parent.Order + 1, Group(position)));
            }
        }
    }

    /// <summary>All valid, unobstructed specular arrivals (and the direct sound) at a point.</summary>
    public List<Arrival> ArrivalsAt(Vec3 receiver)
    {
        var arrivals = new List<Arrival>();
        var counted = new HashSet<int>();
        for (int i = 0; i < _images.Count; i++)
        {
            if (FirstPoint(i, receiver) is not { } first || !counted.Add(_images[i].Group)) continue;

            double d = Math.Max((receiver - _images[i].Position).Length(), MinDistance);
            double q = Directivity.Factor(_source.Pattern, _axis, first - _source.Position);
            var e = new double[Bands.Count];
            for (int b = 0; b < Bands.Count; b++)
            {
                e[b] = _power[b] * q / (4 * Math.PI * d * d) * Math.Exp(-_air[b] * d);
                for (int k = i; _images[k].Surface >= 0; k = _images[k].Parent)
                {
                    var s = _room.Surfaces[_images[k].Surface];
                    e[b] *= (1 - s.Absorption[b]) * (1 - s.Scattering); // the scattered part belongs to the rays
                }
            }
            arrivals.Add(new Arrival(d, _images[i].Order, e));
        }
        return arrivals;
    }

    /// <summary>
    /// Traces the path back from the receiver to the source. Returns the point the source emits towards
    /// (first reflection, or the receiver for the direct sound), or null if the path doesn't exist.
    /// </summary>
    private Vec3? FirstPoint(int image, Vec3 receiver)
    {
        var p = receiver;
        for (int i = image; _images[i].Surface >= 0; i = _images[i].Parent)
        {
            int j = _images[i].Surface;
            double front = Height(j, p), behind = -Height(j, _images[i].Position);
            if (front < -Eps) return null;
            var hit = p + (_images[i].Position - p) * (Math.Max(front, 0) / (Math.Max(front, 0) + behind));
            if (!OnSurface(j, hit) || Blocked(p, hit)) return null;
            p = hit;
        }
        return Blocked(p, _source.Position) ? null : p;
    }

    /// <summary>Signed distance from surface j's plane, positive on the room side.</summary>
    private double Height(int j, Vec3 p) => (p - _room.Surfaces[j].Polygon[0]).Dot(_room.Surfaces[j].Normal);

    /// <summary>Is a point of surface j's plane inside the actual polygon, outside its holes (edges included)?</summary>
    private bool OnSurface(int j, Vec3 p)
    {
        var s = _room.Surfaces[j];
        return Polygon3.Contains(s.Polygon, s.Holes, s.Normal, p, Eps);
    }

    /// <summary>
    /// In a non-convex room (columns, steps, an inward slope) a surface can stand between two points. Touching a
    /// surface at either end doesn't count.
    /// </summary>
    private bool Blocked(Vec3 from, Vec3 to)
    {
        if (_convex) return false;
        for (int j = 0; j < _room.Surfaces.Count; j++)
        {
            double a = Height(j, from), b = Height(j, to);
            if ((a > Eps && b < -Eps || a < -Eps && b > Eps) && OnSurface(j, from + (to - from) * (a / (a - b)))) return true;
        }
        return false;
    }

    /// <summary>Convex when every corner of every surface is on the room side of (or on) every surface's plane.</summary>
    private static bool IsConvex(RoomModel room)
    {
        foreach (var s in room.Surfaces)
            if (s.Holes.Count > 0) return false;
        foreach (var plane in room.Surfaces)
            foreach (var s in room.Surfaces)
                foreach (var p in s.Polygon)
                    if ((p - plane.Polygon[0]).Dot(plane.Normal) < -1e-9) return false;
        return true;
    }
}
