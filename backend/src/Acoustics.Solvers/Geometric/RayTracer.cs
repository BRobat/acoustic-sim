using System.Numerics;
using Acoustics.Domain;
using Acoustics.Domain.Geometry;
using Acoustics.Domain.Physics;
using Acoustics.Solvers.Metrics;

namespace Acoustics.Solvers.Geometric;

/// <summary>
/// Stochastic ray tracing of one source (spec §7.3). Every ray has its own random generator, seeded by its index, so
/// results don't depend on which thread runs it, and a path can be replayed for the animation.
/// Deposits are ray power × chord / volume (W/m²); air absorption depends only on time and is applied afterwards.
/// </summary>
internal sealed class RayTracer
{
    private const float RouletteThreshold = 1e-6f;
    private const float RouletteSurvival = 0.1f;

    private readonly SurfaceBvh _bvh;
    private readonly Vector3[] _normals;
    private readonly float[][] _reflection; // [surface][band] = 1 − α
    private readonly float[] _scattering;
    private readonly SoundSource _source;
    private readonly Vec3 _axis;
    private readonly float[] _rayPower;
    private readonly Quaternion _rotation;
    private readonly int _rays, _ismOrder;
    private readonly double _c;
    private readonly ulong _seed;
    private long _reflections, _lost;

    public long Reflections => _reflections;
    public long LostRays => _lost;

    public RayTracer(RoomGeometry g, RoomModel room, SurfaceBvh bvh, SoundSource source, int rays, int ismOrder, ulong seed)
    {
        (_bvh, _source, _rays, _ismOrder, _seed) = (bvh, source, rays, ismOrder, seed);
        _c = Air.SpeedOfSound(g.Environment.TemperatureC);
        _normals = room.Surfaces.Select(s => SurfaceBvh.V(s.Normal)).ToArray();
        _reflection = room.Surfaces.Select(s => s.Absorption.Select(a => (float)(1 - a)).ToArray()).ToArray();
        _scattering = room.Surfaces.Select(s => (float)s.Scattering).ToArray();
        _axis = Directivity.Axis(source.YawDeg, source.PitchDeg);
        _rayPower = SourcePower.BandPowersWatts(source.Level).Select(w => (float)(w / rays)).ToArray();

        // Rotate the regular direction pattern randomly, so it isn't aligned with the walls.
        var rng = new Rng(seed ^ 0xA5A5_A5A5UL);
        _rotation = Quaternion.CreateFromAxisAngle(rng.Direction(), 2 * MathF.PI * rng.Next());
    }

    /// <summary>Traces rays [first, last) and deposits their energy.</summary>
    public void Trace(
        int first, int last, double maxSeconds,
        ReadOnlySpan<Detector> receivers, EchogramBuffer receiverBuffer, CellDetectors cells, EchogramBuffer cellBuffer)
    {
        Span<float> relative = stackalloc float[Bands.Count]; // energy left after the walls, 1 at the start
        Span<float> energy = stackalloc float[Bands.Count];
        double maxDistance = maxSeconds * _c;
        long reflections = 0, lost = 0;

        for (int ray = first; ray < last; ray++)
        {
            var (rng, p, d) = Start(ray);
            float q = (float)Directivity.Factor(_source.Pattern, _axis, new Vec3(d.X, d.Y, d.Z));
            if (q <= 0) continue;
            relative.Fill(1);
            double travelled = 0;
            bool specularOnly = true;
            int order = 0;

            while (true)
            {
                int surface = _bvh.Hit(p, d, out float length);
                if (surface < 0) { lost++; break; }

                // The direct sound and specular paths up to the ISM order are already in the image-source part.
                if (!specularOnly || order > _ismOrder)
                {
                    for (int b = 0; b < Bands.Count; b++) energy[b] = relative[b] * _rayPower[b] * q;
                    for (int i = 0; i < receivers.Length; i++)
                    {
                        float chord = receivers[i].Chord(p, d, length, out float at);
                        if (chord > 0) receiverBuffer.Add(i, (travelled + at) / _c, energy, chord * receivers[i].InverseVolume);
                    }
                    cells.Deposit(cellBuffer, p, d, length, travelled, _c, energy);
                }

                travelled += length;
                if (travelled >= maxDistance) break;

                float strongest = 0;
                var reflection = _reflection[surface];
                for (int b = 0; b < Bands.Count; b++)
                {
                    relative[b] *= reflection[b];
                    strongest = Math.Max(strongest, relative[b]);
                }
                if (strongest < RouletteThreshold)
                {
                    if (rng.Next() >= RouletteSurvival) break;
                    for (int b = 0; b < Bands.Count; b++) relative[b] /= RouletteSurvival; // keeps the average unbiased
                }

                p += d * length;
                (d, bool diffuse) = Reflect(surface, d, ref rng);
                specularOnly &= !diffuse;
                order++;
                reflections++;
            }
        }
        Interlocked.Add(ref _reflections, reflections);
        Interlocked.Add(ref _lost, lost);
    }

    /// <summary>Replays one ray and writes its points (x, y, z in m, t in s) for the animation, up to maxSeconds.</summary>
    public void Record(int ray, double maxSeconds, Span<float> points)
    {
        var (rng, p, d) = Start(ray);
        double t = 0;
        for (int n = 0; n < points.Length / 4; n++)
        {
            (points[n * 4], points[n * 4 + 1], points[n * 4 + 2], points[n * 4 + 3]) = (p.X, p.Y, p.Z, (float)t);
            if (t >= maxSeconds) return;
            int surface = _bvh.Hit(p, d, out float length);
            if (surface < 0) return;
            if (t + length / _c >= maxSeconds)
            {
                p += d * (float)((maxSeconds - t) * _c);
                t = maxSeconds;
                continue;
            }
            p += d * length;
            t += length / _c;
            // Same random draws as Trace; the roulette only matters long after the animation ends.
            (d, _) = Reflect(surface, d, ref rng);
        }
    }

    private (Rng Rng, Vector3 P, Vector3 D) Start(int ray)
    {
        // Fibonacci sphere: evenly spread directions.
        double y = 1 - 2 * (ray + 0.5) / _rays, r = Math.Sqrt(1 - y * y), phi = ray * Math.PI * (3 - Math.Sqrt(5));
        var d = new Vector3((float)(r * Math.Cos(phi)), (float)y, (float)(r * Math.Sin(phi)));
        return (new Rng(Rng.Mix(_seed * 0x1_0000_0001UL + (ulong)ray)), SurfaceBvh.V(_source.Position),
            Vector3.Normalize(Vector3.Transform(d, _rotation)));
    }

    private (Vector3 Direction, bool Diffuse) Reflect(int surface, Vector3 d, ref Rng rng)
    {
        var n = _normals[surface];
        if (rng.Next() < _scattering[surface])
        {
            var lambert = n + rng.Direction(); // cosine-distributed around the normal
            return (lambert.LengthSquared() > 1e-8f ? Vector3.Normalize(lambert) : n, true);
        }
        return (Vector3.Normalize(d - 2 * Vector3.Dot(d, n) * n), false);
    }

    /// <summary>A tiny, fast random generator (SplitMix64). A struct, so there is nothing to allocate per ray.</summary>
    private struct Rng(ulong state)
    {
        private ulong _state = state;

        /// <summary>Uniform in [0, 1).</summary>
        public float Next()
        {
            _state += 0x9E37_79B9_7F4A_7C15UL;
            return (Mix(_state) >> 40) * (1f / (1 << 24));
        }

        /// <summary>Scrambles a number. Also used on the ray index, so neighbouring rays get unrelated sequences.</summary>
        public static ulong Mix(ulong z)
        {
            z = (z ^ (z >> 30)) * 0xBF58_476D_1CE4_E5B9UL;
            z = (z ^ (z >> 27)) * 0x94D0_49BB_1331_11EBUL;
            return z ^ (z >> 31);
        }

        /// <summary>Uniform on the unit sphere.</summary>
        public Vector3 Direction()
        {
            float y = 1 - 2 * Next(), phi = 2 * MathF.PI * Next(), r = MathF.Sqrt(Math.Max(0, 1 - y * y));
            return new Vector3(r * MathF.Cos(phi), y, r * MathF.Sin(phi));
        }
    }
}
