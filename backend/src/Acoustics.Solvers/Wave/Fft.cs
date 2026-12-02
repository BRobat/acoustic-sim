using System.Numerics;

namespace Acoustics.Solvers.Wave;

/// <summary>Plain radix-2 fast Fourier transform, in place, for lengths that are a power of two. Thread-safe.</summary>
internal sealed class Fft
{
    private readonly Complex[] _twiddle;

    public int Length { get; }

    public Fft(int minLength)
    {
        Length = (int)BitOperations.RoundUpToPowerOf2((uint)Math.Max(2, minLength));
        _twiddle = Enumerable.Range(0, Length / 2).Select(i => Complex.FromPolarCoordinates(1, -2 * Math.PI * i / Length)).ToArray();
    }

    /// <summary>X[k] = Σ x[n]·e^(−2πikn/N). The inverse includes the factor 1/N.</summary>
    public void Transform(Complex[] x, bool inverse = false)
    {
        int n = Length;
        for (int i = 1, j = 0; i < n; i++)
        {
            int bit = n >> 1;
            for (; (j & bit) != 0; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j) (x[i], x[j]) = (x[j], x[i]);
        }
        for (int size = 2; size <= n; size <<= 1)
        {
            int half = size / 2, step = n / size;
            for (int start = 0; start < n; start += size)
                for (int k = 0; k < half; k++)
                {
                    var w = _twiddle[k * step];
                    if (inverse) w = Complex.Conjugate(w);
                    var a = x[start + k];
                    var b = x[start + k + half] * w;
                    x[start + k] = a + b;
                    x[start + k + half] = a - b;
                }
        }
        if (inverse)
            for (int i = 0; i < n; i++) x[i] /= n;
    }
}
