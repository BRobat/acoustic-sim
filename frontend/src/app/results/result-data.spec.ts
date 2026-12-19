import { ResultDto } from '../core/api/dto';
import {
  bandEcho,
  decodeBlob,
  focusedRange,
  gridSlice,
  heatAvailable,
  rayDuration,
  raysAt,
  sampleGrid,
  schroederDb,
  sharedRange,
  t30Line,
  waveFrameAt,
} from './result-data';

const f32 = (...v: number[]) => new Float32Array(v);

describe('result-data', () => {
  it('decodes by dtype and rejects a wrong size', () => {
    const buf = new Int16Array([1, -2]).buffer;
    expect(decodeBlob(buf, { name: 'a', dtype: 'int16', shape: [2], bytes: 4 })).toEqual(new Int16Array([1, -2]));
    expect(() => decodeBlob(buf, { name: 'a', dtype: 'int16', shape: [3], bytes: 6 })).toThrow('expected 6');
  });

  it('slices a band, masks cells, and sums all bands as energy', () => {
    const data = f32(60, 50, 60, NaN); // 2 bands × 2 cells
    const mask = new Uint8Array([1, 1]);
    expect(Array.from(gridSlice(data, mask, 2, 1))).toEqual([60, NaN]);
    const all = gridSlice(data, mask, 2, 'all');
    expect(all[0]).toBeCloseTo(63.01, 2);
    expect(all[1]).toBeNaN();
    expect(gridSlice(data, new Uint8Array([0, 1]), 2, 0)[0]).toBeNaN();
  });

  it('shares one range over all layers, ignoring NaN', () => {
    expect(sharedRange([f32(1, NaN), f32(5, 3)])).toEqual({ min: 1, max: 5 });
    expect(sharedRange([f32(NaN)])).toBeNull();
    const flat = sharedRange([f32(2, 2)])!;
    expect(flat.min).toBeLessThan(2);
    expect(flat.max).toBeGreaterThan(2);
  });

  it('focuses on the middle 96% across methods without changing the saved samples', () => {
    const values = Float32Array.from({ length: 100 }, (_, i) => 99 - i);
    expect(focusedRange([values.subarray(0, 60), values.subarray(60), f32(NaN, Infinity)])).toEqual({ min: 2, max: 97 });
    expect(values[0]).toBe(99);
    expect(values[99]).toBe(0);
    expect(focusedRange([new Float32Array(120).fill(5)])).toBeNull();
    expect(focusedRange([f32(1, NaN, 3)])).toBeNull();
  });

  it('samples the cell containing a point', () => {
    const grid = { originX: 0.5, originZ: 0.5, spacingM: 1, nx: 2, nz: 2 } as ResultDto['grid'];
    const values = f32(1, 2, 3, NaN);
    expect(sampleGrid(grid, values, 1.9, 0.1)).toBe(2);
    expect(sampleGrid(grid, values, 0.2, 1.2)).toBe(3);
    expect(sampleGrid(grid, values, 1.5, 1.5)).toBeNull();
    expect(sampleGrid(grid, values, -0.1, 0.5)).toBeNull();
  });

  it('needs every band for "all" and an STI array for STI', () => {
    const r = { validBands: [true, false], grid: {} } as unknown as ResultDto;
    expect(heatAvailable(r, 'spl', 0)).toBe(true);
    expect(heatAvailable(r, 'spl', 1)).toBe(false);
    expect(heatAvailable(r, 'spl', 'all')).toBe(false);
    expect(heatAvailable(r, 'sti', 0)).toBe(false);
  });

  it('an exponential decay gives a straight Schroeder curve that the T30 line follows', () => {
    const t30 = 0.5;
    const energy = Float64Array.from({ length: 2000 }, (_, k) => 10 ** ((-6 * k * 0.001) / t30));
    const curve = schroederDb(energy);
    expect(curve[0]).toBeCloseTo(0, 6);
    expect(curve[250]).toBeCloseTo(-30, 2);
    const line = t30Line(curve, 1, t30);
    expect(line[100]).toBeCloseTo(curve[100]!, 1);
    expect(line[300]).toBeCloseTo(curve[300]!, 1);
    expect(t30Line(curve, 1, null).every((v) => v === null)).toBe(true);
    expect(schroederDb(new Float64Array(3))).toEqual([null, null, null]);
  });

  it('reads one echogram band or the sum', () => {
    const data = f32(1, 2, 10, 20);
    expect(Array.from(bandEcho(data, 2, 1))).toEqual([10, 20]);
    expect(Array.from(bandEcho(data, 2, 'all'))).toEqual([11, 22]);
  });

  it('interpolates wave frames with their own scales and clamps the time', () => {
    const out = new Float32Array(1);
    const data = new Int16Array([10, 20]);
    const scale = f32(1, 2);
    waveFrameAt(data, scale, 1, 2, 0.5, 0.25, out);
    expect(out[0]).toBe(25);
    waveFrameAt(data, scale, 1, 2, 0.5, 99, out);
    expect(out[0]).toBe(40);
  });

  describe('ray paths', () => {
    // (0,0,0) → (1,0,0) at 1 s → (1,0,1) at 2 s, then unused
    const data = f32(0, 0, 0, 0, 1, 0, 0, 1, 1, 0, 1, 2, NaN, NaN, NaN, NaN);

    it('places the particle between the bracketing points', () => {
      expect(raysAt(data, 1, 4, 0.5, 0.1).points).toEqual([0.5, 0, 0]);
      expect(raysAt(data, 1, 4, 1.5, 0.1).points).toEqual([1, 0, 0.5]);
      expect(raysAt(data, 1, 4, 1, 0.1).points).toEqual([1, 0, 0]);
    });

    it('bends the trail at a reflection', () => {
      const f = raysAt(data, 1, 4, 1.25, 0.5);
      expect(f.trail).toEqual([0.75, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0.25]);
      expect(f.age).toEqual([0, 0.5, 0.5, 1]);
    });

    it('shows the particle at its very end and not after', () => {
      expect(rayDuration(data)).toBe(2);
      expect(raysAt(data, 1, 4, 2, 0.1).points).toEqual([1, 0, 1]);
      expect(raysAt(data, 1, 4, 2.5, 0.1).points).toEqual([]);
    });
  });
});
