import { estimateReverb } from '../../../acoustics/reverb';
import { reverbInputFromDoc } from '../../../acoustics/from-room-doc';
import {
  BANDS_HZ,
  RoomDoc,
  ShapeSurface,
  Vec3,
  boxContaining,
  bounds,
  ceilingY,
  floorY,
  hasAngledWall,
  panelsStaircased,
  pointInRoom,
  polygonContains3,
  roomFromJson,
  roomShape,
} from '../../../editor/room-model';
import {
  AnimationDto,
  BandMetric,
  BandValues,
  BlobInfoDto,
  ReceiverResultDto,
  ResultDto,
  SimMethod,
  SimOverrides,
  VersionDto,
} from '../dto';

const C = 343;
const P_REF2 = 20e-6 ** 2;
const ANIM_S = 0.2;
const FRAME_MS = 0.5;
const RAY_PATHS = 300;
const RAY_POINTS = 64;

export interface MockResult {
  metadata: ResultDto;
  blobs: Map<string, ArrayBuffer>;
}

/**
 * Plausible fake results in the backend's exact shapes: a diffuse-field model for the
 * metrics, real specular ray paths, and an expanding pulse for the wave slice.
 * Wave differs from Geometric by a small spatial ripple, so the overlay has something to show.
 */
export function generateMockResult(
  version: VersionDto,
  jobId: string,
  method: SimMethod,
  settings: Required<SimOverrides>,
): MockResult {
  const doc = roomFromJson(version.geometry);
  const wave = method === 'Wave';
  const blobs = new Map<string, ArrayBuffer>();
  const infos: BlobInfoDto[] = [];
  const put = (name: string, data: Float32Array | Int16Array | Uint8Array, shape: number[]) => {
    const dtype =
      data instanceof Float32Array ? 'float32' : data instanceof Int16Array ? 'int16' : 'uint8';
    blobs.set(name, data.buffer as ArrayBuffer);
    infos.push({ name, dtype, shape, bytes: data.byteLength });
    return name;
  };

  // Room acoustics
  const shape = roomShape(doc);
  // The same calculation core as the live estimate. A missing material is an error, never a guessed α.
  const alpha = new Map(version.materialsSnapshot.map((m) => [m.id, m.absorption]));
  const input = reverbInputFromDoc(doc, (id) => alpha.get(id));
  if (!input.ok)
    throw new Error(`Materials missing from the snapshot: ${input.missingMaterialIds.join(', ')}`);
  const reverb = estimateReverb(input.input);
  const volume = reverb.volume;
  const surfaceArea = reverb.totalSurfaceArea;
  const meanAbsorption = reverb.meanAbsorption;
  const sabineT = reverb.sabine;
  const eyringT = reverb.eyring;
  const validUpToHz = wave ? Math.round((settings.fdtdGridMaxHz * 2) / 3) : 8000;
  const validBands = BANDS_HZ.map((f) => f <= validUpToHz);
  const allValid = validBands.every(Boolean);

  const at = (p: Vec3, b: number) => {
    let direct = 0;
    let reverb = 0;
    for (const s of doc.sources) {
      const r = Math.max(
        0.3,
        Math.hypot(p.x - s.position.x, p.y - s.position.y, p.z - s.position.z),
      );
      const w = 10 ** ((s.level.overallDb - 7.8) / 10) * P_REF2;
      direct += w / (4 * Math.PI * r * r);
      reverb += (4 * w * (1 - meanAbsorption[b])) / (surfaceArea * meanAbsorption[b]);
    }
    const ripple = wave
      ? 1 + 0.5 * Math.sin((p.x * (b + 2) * Math.PI) / 3) * Math.cos((p.z * (b + 2) * Math.PI) / 3)
      : 1;
    reverb *= ripple;
    const t = eyringT[b] * (wave ? 0.95 : 1);
    const early = (ms: number) => direct + reverb * (1 - 10 ** ((-6 * ms) / 1000 / t));
    const total = direct + reverb;
    return {
      direct,
      reverb,
      t30: t,
      edt: (t * reverb) / total + 0.1 * t,
      spl: 10 * Math.log10(Math.max(total, 1e-30) / P_REF2),
      c80: 10 * Math.log10(early(80) / Math.max(total - early(80), 1e-30)),
      d50: total ? early(50) / total : 0,
    };
  };
  const stiOf = (p: Vec3) =>
    Math.min(1, Math.max(0, 0.35 + at(p, 3).c80 / 40 + at(p, 3).d50 * 0.3));

  // Receivers
  const metrics: BandMetric[] = ['spl', 't30', 'edt', 'c80', 'd50'];
  const bins = Math.ceil(settings.irLengthS * 1000);
  const irSampleRate = (settings.fdtdGridMaxHz * 10 * Math.sqrt(3)) | 0;
  const receivers = doc.receivers.map((r): ReceiverResultDto => {
    const values = BANDS_HZ.map((_, b) => at(r.position, b));
    const bands = Object.fromEntries(
      metrics.map((m): [BandMetric, BandValues] => [
        m,
        values.map((v, b) => (validBands[b] ? v[m] : null)),
      ]),
    ) as Record<BandMetric, BandValues>;
    const t0 = nearestDistance(doc, r.position) / C;
    const echogram = new Float32Array(6 * bins);
    values.forEach((v, b) => {
      const q = 10 ** ((-6 * 0.001) / v.t30);
      for (let k = Math.floor(t0 * 1000), n = 0; k < bins; k++, n++) {
        echogram[b * bins + k] = v.reverb * (1 - q) * q ** n + (n === 0 ? v.direct : 0);
      }
    });
    const result: ReceiverResultDto = {
      id: r.id,
      bands,
      splTotal: allValid
        ? 10 * Math.log10(values.reduce((a, v) => a + 10 ** (v.spl / 10), 0))
        : null,
      sti: allValid ? stiOf(r.position) : null,
      blobs: { echogram: put(`receiver.${r.id}.echogram`, echogram, [6, bins]) },
    };
    if (wave) {
      const n = Math.floor(settings.irLengthS * irSampleRate);
      const ir = new Float32Array(n);
      for (let i = Math.floor(t0 * irSampleRate); i < n; i++) {
        const t = i / irSampleRate - t0;
        ir[i] =
          Math.sin(i * 12.9898 + Math.sin(i * 78.233) * 43.7) *
          10 ** ((-3 * t) / values[2].t30) *
          0.3;
      }
      ir[Math.min(n - 1, Math.floor(t0 * irSampleRate))] = 1;
      result.blobs.ir = put(`receiver.${r.id}.ir`, ir, [n]);
      result.irSampleRate = irSampleRate;
    }
    return result;
  });

  // Heatmap grid
  const bb = bounds(doc.vertices);
  const spacing = settings.heatmapSpacingM;
  const nx = Math.max(1, Math.ceil((bb.maxX - bb.minX) / spacing - 1e-9));
  const nz = Math.max(1, Math.ceil((bb.maxZ - bb.minZ) / spacing - 1e-9));
  const mask = new Uint8Array(nx * nz);
  const grids = Object.fromEntries(
    metrics.map((m) => [m, new Float32Array(6 * nx * nz).fill(NaN)]),
  ) as Record<BandMetric, Float32Array>;
  const sti = new Float32Array(nx * nz).fill(NaN);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x = bb.minX + (i + 0.5) * spacing;
      const z = bb.minZ + (j + 0.5) * spacing;
      const p = { x, y: floorY(doc, x, z) + doc.heatmap.heightM, z };
      const o = j * nx + i;
      if (!pointInRoom(p, doc) || p.y >= ceilingY(doc, x, z) || boxContaining(doc, p)) continue;
      mask[o] = 1;
      sti[o] = stiOf(p);
      for (let b = 0; b < 6; b++) {
        if (!validBands[b]) continue;
        const v = at(p, b);
        for (const m of metrics) grids[m][b * nx * nz + o] = v[m];
      }
    }
  }
  const grid: ResultDto['grid'] = {
    heightM: doc.heatmap.heightM,
    spacingM: spacing,
    originX: bb.minX + spacing / 2,
    originZ: bb.minZ + spacing / 2,
    nx,
    nz,
    maskBlob: put('grid.mask', mask, [nz, nx]),
    metricBlobs: Object.fromEntries(
      metrics.map((m) => [m, put(`grid.${m}`, grids[m], [6, nz, nx])]),
    ) as Record<BandMetric, string>,
  };
  if (allValid) grid.stiBlob = put('grid.sti', sti, [nz, nx]);

  const animation = wave ? waveSlice(doc, put) : rayPaths(doc, shape.surfaces, put);
  return {
    blobs,
    metadata: {
      jobId,
      method,
      bandsHz: [...BANDS_HZ],
      validBands,
      validUpToHz,
      approximateGeometry: wave && (hasAngledWall(doc) || panelsStaircased(doc)),
      echogramBinMs: 1,
      irLengthS: settings.irLengthS,
      room: {
        volume,
        surfaceArea,
        meanAbsorption,
        sabineT,
        eyringT,
        schroederHz: 2000 * Math.sqrt((eyringT[2] + eyringT[3]) / 2 / volume),
      },
      receivers,
      grid,
      animation,
      blobs: infos,
    },
  };
}

type Put = (name: string, data: Float32Array | Int16Array | Uint8Array, shape: number[]) => string;

function nearestDistance(doc: RoomDoc, p: Vec3): number {
  const d = doc.sources.map((s) =>
    Math.hypot(p.x - s.position.x, p.y - s.position.y, p.z - s.position.z),
  );
  return d.length ? Math.min(...d) : 0;
}

/** Nearest surface hit along a ray: distance and the surface's normal. */
function nextHit(
  surfaces: readonly ShapeSurface[],
  p: Vec3,
  d: Vec3,
): { t: number; n: Vec3 } | null {
  let best: { t: number; n: Vec3 } | null = null;
  for (const s of surfaces) {
    const n = s.normal;
    const den = d.x * n.x + d.y * n.y + d.z * n.z;
    if (den >= -1e-12) continue; // only surfaces facing the ray
    const q = s.polygon[0];
    const t = ((q.x - p.x) * n.x + (q.y - p.y) * n.y + (q.z - p.z) * n.z) / den;
    if (t <= 1e-6 || (best && t >= best.t)) continue;
    const hit = { x: p.x + d.x * t, y: p.y + d.y * t, z: p.z + d.z * t };
    if (polygonContains3(s, hit)) best = { t, n };
  }
  return best;
}

function rayPaths(doc: RoomDoc, surfaces: readonly ShapeSurface[], put: Put): AnimationDto {
  const src = doc.sources[0]?.position;
  const paths = src ? RAY_PATHS : 0;
  const data = new Float32Array(paths * RAY_POINTS * 4).fill(NaN);
  for (let p = 0; p < paths && src; p++) {
    // Fibonacci sphere directions
    const dy = 1 - (2 * (p + 0.5)) / paths;
    const phi = p * Math.PI * (3 - Math.sqrt(5));
    const d = {
      x: Math.cos(phi) * Math.sqrt(1 - dy * dy),
      y: dy,
      z: Math.sin(phi) * Math.sqrt(1 - dy * dy),
    };
    const pos = { ...src };
    let t = 0;
    for (let n = 0; n < RAY_POINTS; n++) {
      data.set([pos.x, pos.y, pos.z, t], (p * RAY_POINTS + n) * 4);
      if (t >= ANIM_S) break;
      const hit = nextHit(surfaces, pos, d);
      const dist = hit ? hit.t : Infinity;
      const step = Math.min(Math.max(dist, 0), (ANIM_S - t) * C);
      pos.x += d.x * step;
      pos.y += d.y * step;
      pos.z += d.z * step;
      t = step < dist ? ANIM_S : t + step / C;
      if (hit) {
        const k = 2 * (d.x * hit.n.x + d.y * hit.n.y + d.z * hit.n.z);
        d.x -= k * hit.n.x;
        d.y -= k * hit.n.y;
        d.z -= k * hit.n.z;
      }
    }
  }
  return {
    kind: 'RayPaths',
    blob: put('anim.rays', data, [paths, RAY_POINTS, 4]),
    paths,
    maxPoints: RAY_POINTS,
  };
}

function waveSlice(doc: RoomDoc, put: Put): AnimationDto {
  const bb = bounds(doc.vertices);
  const spacing = Math.max((bb.maxX - bb.minX) / 100, (bb.maxZ - bb.minZ) / 100, 0.05);
  const nx = Math.max(1, Math.floor((bb.maxX - bb.minX) / spacing + 1e-9));
  const nz = Math.max(1, Math.floor((bb.maxZ - bb.minZ) / spacing + 1e-9));
  const frames = Math.round((ANIM_S * 1000) / FRAME_MS);
  const heightM = doc.heatmap.heightM;
  const data = new Int16Array(frames * nz * nx);
  const scale = new Float32Array(frames);
  // First source plus its images in the bounding box, a few orders out.
  const src = doc.sources[0]?.position;
  const images: { x: number; z: number; dy: number }[] = [];
  const w = bb.maxX - bb.minX;
  const l = bb.maxZ - bb.minZ;
  if (src) {
    for (let i = -2; i <= 2; i++) {
      for (let j = -2; j <= 2; j++) {
        const x = i % 2 === 0 ? src.x + i * w : bb.minX + bb.maxX - src.x + i * w;
        const z = j % 2 === 0 ? src.z + j * l : bb.minZ + bb.maxZ - src.z + j * l;
        images.push({ x, z, dy: src.y - heightM });
      }
    }
  }
  const width = 0.25;
  const frame = new Float32Array(nx * nz);
  // Which cells are air at the slice height (outside every box); the same for every frame.
  const air = new Uint8Array(nx * nz);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const p = { x: bb.minX + (i + 0.5) * spacing, z: bb.minZ + (j + 0.5) * spacing };
      air[j * nx + i] =
        pointInRoom(p, doc) && !boxContaining(doc, { ...p, y: floorY(doc, p.x, p.z) + heightM })
          ? 1
          : 0;
    }
  }
  for (let f = 0; f < frames; f++) {
    const front = (C * f * FRAME_MS) / 1000;
    let peak = 1e-9;
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const p = { x: bb.minX + (i + 0.5) * spacing, z: bb.minZ + (j + 0.5) * spacing };
        let v = 0;
        if (air[j * nx + i]) {
          for (const s of images) {
            const r = Math.hypot(p.x - s.x, p.z - s.z, s.dy);
            const u = (r - front) / width;
            if (Math.abs(u) < 3) v += ((1 - 2 * u * u) * Math.exp(-u * u)) / Math.max(r, 0.3);
          }
        }
        frame[j * nx + i] = v;
        peak = Math.max(peak, Math.abs(v));
      }
    }
    scale[f] = peak / 32767;
    for (let k = 0; k < frame.length; k++) data[f * nx * nz + k] = Math.round(frame[k] / scale[f]);
  }
  return {
    kind: 'WaveSlice',
    blob: put('anim.waveslice', data, [frames, nz, nx]),
    scaleBlob: put('anim.waveslice.scale', scale, [frames]),
    frameIntervalMs: FRAME_MS,
    frames,
    nx,
    nz,
    originX: bb.minX + spacing / 2,
    originZ: bb.minZ + spacing / 2,
    spacingM: spacing,
    heightM,
  };
}
