import { BandMetric, BlobInfoDto, GridResultDto, ResultDto } from '../core/api/dto';

/** Pure functions over result arrays (BE §8); no Angular, no three.js. */

export type BlobArray = Float32Array | Int16Array | Uint8Array;
export type Metric = BandMetric | 'sti';
/** Band index, or 'all' (energy sum over every band; SPL only on the heatmap). */
export type Band = number | 'all';

const P_REF2 = (20e-6) ** 2;
/** Tolerance for float32 path times, in seconds. */
const T_EPS = 1e-6;

export function decodeBlob(buffer: ArrayBuffer, info: BlobInfoDto): BlobArray {
  if (buffer.byteLength !== info.bytes) {
    throw new Error(`Blob ${info.name} has ${buffer.byteLength} bytes, expected ${info.bytes}`);
  }
  switch (info.dtype) {
    case 'float32':
      return new Float32Array(buffer);
    case 'int16':
      return new Int16Array(buffer);
    case 'uint8':
      return new Uint8Array(buffer);
    default:
      throw new Error(`Blob ${info.name} has unknown dtype ${String(info.dtype)}`);
  }
}

/** Whether the method has valid data for a band (every band for 'all'). */
export function bandAvailable(r: ResultDto, band: Band): boolean {
  return band === 'all' ? r.validBands.every(Boolean) : (r.validBands[band] ?? false);
}

export function heatAvailable(r: ResultDto, metric: Metric, band: Band): boolean {
  return metric === 'sti' ? !!r.grid.stiBlob : bandAvailable(r, band);
}

/** One [nz, nx] slice; NaN outside the room (mask 0) or where the value is missing. */
export function gridSlice(data: BlobArray, mask: BlobArray, cells: number, band: Band | null): Float32Array {
  const out = new Float32Array(cells);
  const bands = Math.floor(data.length / cells);
  for (let i = 0; i < cells; i++) {
    if (!mask[i]) out[i] = NaN;
    else if (band === null) out[i] = data[i];
    else if (band !== 'all') out[i] = data[band * cells + i];
    else {
      let sum = 0;
      for (let b = 0; b < bands; b++) sum += 10 ** (data[b * cells + i] / 10);
      out[i] = 10 * Math.log10(sum);
    }
  }
  return out;
}

/** Min/max over all layers, ignoring NaN; widened when everything is equal. Null when empty. */
export function sharedRange(layers: readonly Float32Array[]): { min: number; max: number } | null {
  let min = Infinity;
  let max = -Infinity;
  for (const l of layers) {
    for (const v of l) {
      if (!Number.isFinite(v)) continue;
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  if (min > max) return null;
  if (max - min < 1e-4) {
    const pad = Math.max(Math.abs(max) * 0.01, 1e-3);
    return { min: min - pad, max: max + pad };
  }
  return { min, max };
}

/** Display limits only. Quantiles use finite cells across both methods to keep comparisons stable. */
export function focusedRange(layers: readonly Float32Array[]): { min: number; max: number } | null {
  const values = new Float32Array(layers.reduce((n, layer) => n + layer.length, 0));
  let n = 0;
  for (const layer of layers) for (const v of layer) if (Number.isFinite(v)) values[n++] = v;
  const trim = Math.floor(n * .02);
  if (!trim) return null;
  const sorted = values.subarray(0, n).sort();
  const min = sorted[trim];
  const max = sorted[n - 1 - trim];
  return max - min < 1e-4 || (min === sorted[0] && max === sorted[n - 1]) ? null : { min, max };
}

/** The value of the cell containing (x, z), or null outside the grid or without a value. */
export function sampleGrid(grid: GridResultDto, values: Float32Array, x: number, z: number): number | null {
  const i = Math.round((x - grid.originX) / grid.spacingM);
  const j = Math.round((z - grid.originZ) / grid.spacingM);
  if (i < 0 || j < 0 || i >= grid.nx || j >= grid.nz) return null;
  const v = values[j * grid.nx + i];
  return Number.isFinite(v) ? v : null;
}

// --- Receiver curves ---

/** Energy per bin for a band ('all' sums the bands) from an echogram blob [bands, nBins]. */
export function bandEcho(data: BlobArray, bandCount: number, band: Band): Float64Array {
  const bins = Math.floor(data.length / bandCount);
  const out = new Float64Array(bins);
  for (let b = 0; b < bandCount; b++) {
    if (band !== 'all' && b !== band) continue;
    for (let k = 0; k < bins; k++) out[k] += data[b * bins + k];
  }
  return out;
}

/** Bin energies as dB re 20 µPa; null for empty bins and anything 80 dB under the peak. */
export function echoDb(energy: Float64Array): (number | null)[] {
  let peak = 0;
  for (const e of energy) if (e > peak) peak = e;
  return Array.from(energy, (e) => (e > 0 && e >= peak * 1e-8 ? 10 * Math.log10(e / P_REF2) : null));
}

/** Schroeder backward integration in dB re the total; null below −80 dB. */
export function schroederDb(energy: Float64Array): (number | null)[] {
  const out = new Array<number | null>(energy.length).fill(null);
  const tail = new Float64Array(energy.length);
  let sum = 0;
  for (let k = energy.length - 1; k >= 0; k--) tail[k] = sum += energy[k];
  if (!(sum > 0)) return out;
  for (let k = 0; k < tail.length; k++) {
    const db = 10 * Math.log10(tail[k] / sum);
    if (db >= -80) out[k] = db;
  }
  return out;
}

/** The T30 line: slope −60 dB / T30, through the middle of the curve's −5…−35 dB part. */
export function t30Line(curve: readonly (number | null)[], binMs: number, t30: number | null): (number | null)[] {
  const out = new Array<number | null>(curve.length).fill(null);
  if (!t30 || !(t30 > 0)) return out;
  let n = 0;
  let sumK = 0;
  let sumDb = 0;
  curve.forEach((db, k) => {
    if (db === null || db > -5 || db < -35) return;
    n++;
    sumK += k;
    sumDb += db;
  });
  if (!n) return out;
  const slope = (-60 / t30) * (binMs / 1000);
  for (let k = 0; k < out.length; k++) {
    const db = sumDb / n + slope * (k - sumK / n);
    if (db <= 0 && db >= -65) out[k] = db;
  }
  return out;
}

// --- Animations ---

/** Pressure (Pa) at `timeMs`, interpolated linearly between the two neighbouring frames. */
export function waveFrameAt(
  data: BlobArray,
  scale: BlobArray,
  cells: number,
  frames: number,
  intervalMs: number,
  timeMs: number,
  out: Float32Array,
): void {
  const f = Math.min(Math.max(timeMs / intervalMs, 0), frames - 1);
  const a = Math.floor(f);
  const b = Math.min(a + 1, frames - 1);
  const wb = (f - a) * scale[b];
  const wa = (1 - (f - a)) * scale[a];
  for (let i = 0; i < cells; i++) out[i] = data[a * cells + i] * wa + data[b * cells + i] * wb;
}

/** A display amplitude: the median frame peak, so late frames stay visible next to the first pulse. */
export function waveReference(data: BlobArray, scale: BlobArray, cells: number, frames: number): number {
  const peaks: number[] = [];
  for (let f = 0; f < frames; f++) {
    let peak = 0;
    for (let i = f * cells, end = i + cells; i < end; i++) {
      const v = Math.abs(data[i]);
      if (v > peak) peak = v;
    }
    if (peak * scale[f] > 0) peaks.push(peak * scale[f]);
  }
  peaks.sort((a, b) => a - b);
  return peaks[Math.floor(peaks.length / 2)] ?? 1;
}

/** The last time (s) any path reaches. */
export function rayDuration(data: BlobArray): number {
  let max = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] > max) max = data[i];
  return max;
}

export interface RayFrame {
  /** xyz per live path. */
  points: number[];
  /** Segment endpoint pairs: xyz. */
  trail: number[];
  /** Per trail endpoint: 0 = oldest, 1 = at the particle. */
  age: number[];
}

/** Particles at time `t` (s) with trails over the last `trailS` seconds, bending at reflections. */
export function raysAt(data: BlobArray, paths: number, maxPoints: number, t: number, trailS: number): RayFrame {
  const frame: RayFrame = { points: [], trail: [], age: [] };
  const from = Math.max(0, t - trailS);
  for (let p = 0; p < paths; p++) {
    for (let n = 0; n < maxPoints - 1; n++) {
      const o = (p * maxPoints + n) * 4;
      const t0 = data[o + 3];
      const t1 = data[o + 7];
      if (!Number.isFinite(t0) || !Number.isFinite(t1) || t0 > t) break;
      if (t1 < from || t1 <= t0) continue;
      const a = Math.max(from, t0);
      const b = Math.min(t, t1);
      const at = (time: number, k: number) => data[o + k] + ((data[o + 4 + k] - data[o + k]) * (time - t0)) / (t1 - t0);
      if (b > a) {
        frame.trail.push(at(a, 0), at(a, 1), at(a, 2), at(b, 0), at(b, 1), at(b, 2));
        frame.age.push((a - t + trailS) / trailS, (b - t + trailS) / trailS);
      }
      if (t < t1 || (t <= t1 + T_EPS && !Number.isFinite(n + 2 < maxPoints ? data[o + 11] : NaN))) {
        frame.points.push(at(b, 0), at(b, 1), at(b, 2));
        break;
      }
    }
  }
  return frame;
}

/** Every path as line segments (xyz pairs), for "Show paths". */
export function allPathSegments(data: BlobArray, paths: number, maxPoints: number): Float32Array {
  const out: number[] = [];
  for (let p = 0; p < paths; p++) {
    for (let n = 0; n < maxPoints - 1; n++) {
      const o = (p * maxPoints + n) * 4;
      if (!Number.isFinite(data[o + 3]) || !Number.isFinite(data[o + 7])) break;
      out.push(data[o], data[o + 1], data[o + 2], data[o + 4], data[o + 5], data[o + 6]);
    }
  }
  return new Float32Array(out);
}
