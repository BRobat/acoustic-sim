import audio from '../../../../../shared/living-audio.json';
import { BUILT_IN } from '../../core/api/built-in-materials';
import { furnitureFits } from './furniture';
import { ceilingOver, furnitureExtent, toBoxLocal } from './panel-layout';
import { isSplit, type Furniture, type RoomDoc, type Vec3 } from './types';

// Keep the default model and the C80 reference geometry in one place.
export const furnishedLayout: readonly Furniture[] = audio.results[1].furniture.map((f) => ({
  ...f,
  id: 'demo-' + f.id,
  materialId: BUILT_IN.woodPanel,
  furnishingType: f.materialId === 'reflector' ? f.id : undefined,
}));
export const pair = furnishedLayout.filter(
  (f) => f.id === 'demo-speaker-left' || f.id === 'demo-speaker-right',
);

export function isSpeaker(f: Furniture) {
  return pair.some((s) => s.id === f.id);
}

// One-time upgrade for the original example only. Leave custom layouts intact.
export function addStereo(doc: RoomDoc): RoomDoc {
  if (!doc.furniture.some((f) => f.id === 'demo-armchair') || doc.furniture.some(isSpeaker))
    return doc;
  if (
    pair.some((f) => !furnitureFits(doc, f) || furnitureExtent(doc, f).top >= ceilingOver(doc, f))
  )
    return doc;
  return { ...doc, furniture: [...doc.furniture, ...pair] };
}

function matches(doc: RoomDoc, index: number) {
  const reference = audio.results[index].furniture;
  const corners = [
    [0, 0],
    [audio.length, 0],
    [audio.length, audio.width],
    [0, audio.width],
  ];
  if (
    doc.height !== audio.height ||
    doc.vertices.length !== 4 ||
    doc.holes.length ||
    doc.panels.length ||
    doc.vertices.some((p, i) => p.x !== corners[i][0] || p.z !== corners[i][1]) ||
    isSplit(doc.floor) ||
    doc.floor.plane ||
    doc.floor.materialId !== BUILT_IN.parquet ||
    isSplit(doc.ceiling) ||
    doc.ceiling.plane ||
    doc.ceiling.materialId !== BUILT_IN.plaster ||
    doc.environment.temperatureC !== 20 ||
    doc.environment.humidityPct !== 50
  )
    return false;
  if (
    !doc.walls.every((w, i) => {
      if (w.materialId !== BUILT_IN.plaster) return false;
      const openings = w.openings ?? [];
      if (i % 2) return !openings.length;
      if (openings.length !== 1) return false;
      const o = openings[0];
      return i === 0
        ? o.kind === 'window' &&
            o.materialId === BUILT_IN.glass &&
            o.width === 3 &&
            o.offset === 1.3 &&
            o.sill === 0.45 &&
            o.height === 2
        : o.kind === 'door' &&
            o.materialId === BUILT_IN.woodPanel &&
            o.width === 0.9 &&
            o.offset === 2.35 &&
            o.sill === 0 &&
            o.height === 2;
    })
  )
    return false;
  return (
    doc.furniture.length === reference.length &&
    reference.every((r) =>
      doc.furniture.some(
        (f) =>
          f.id === 'demo-' + r.id &&
          f.x === r.x &&
          f.z === r.z &&
          f.yawDeg === r.yawDeg &&
          f.height === r.height &&
          f.width === r.width &&
          f.depth === r.depth &&
          !f.elevation &&
          f.materialId === BUILT_IN.woodPanel &&
          !f.rating &&
          f.furnishingType === (r.materialId === 'reflector' ? r.id : undefined),
      ),
    )
  );
}

// Only move the previous untouched example. A moved or resized item, a
// changed finish, or a custom shell keeps the user's existing arrangement.
export function updateBaseLayout(doc: RoomDoc, revision = 1): RoomDoc {
  const prior: Record<string, number[]> =
    revision === 2
      ? {
          'demo-speaker-left': [5.11, 1.18, 90],
          'demo-speaker-right': [5.2, 3.56, 90],
        }
      : {
          'demo-table': [2.24, 2.36, -90],
          'demo-armchair': [3.65, 3.35, 131],
          'demo-speaker-left': [1.52, 0.62, 0],
          'demo-speaker-right': [4.04, 0.62, 0],
        };
  if (
    !Object.entries(prior).every(([id, [x, z, yaw]]) =>
      doc.furniture.some((f) => f.id === id && f.x === x && f.z === z && f.yawDeg === yaw),
    )
  )
    return doc;
  const updated = {
    ...doc,
    furniture: doc.furniture.map((f) => {
      const ref = furnishedLayout.find((item) => item.id === f.id);
      return ref && prior[f.id] ? { ...f, x: ref.x, z: ref.z, yawDeg: ref.yawDeg } : f;
    }),
  };
  return matches(updated, 1) ? updated : doc;
}

// Clip the source-to-ear segment against an oriented box in its local frame.
function obstructs(doc: RoomDoc, f: Furniture, a: Vec3, b: Vec3) {
  const start = toBoxLocal(f, a.x, a.z),
    end = toBoxLocal(f, b.x, b.z);
  const { bottom, top } = furnitureExtent(doc, f);
  let lo = 0,
    hi = 1;
  for (const [p, q, min, max] of [
    [start.u, end.u, -f.width / 2, f.width / 2],
    [start.v, end.v, -f.depth / 2, f.depth / 2],
    [a.y, b.y, bottom, top],
  ]) {
    if (Math.abs(q - p) < 1e-8) {
      if (p < min || p > max) return false;
      continue;
    }
    const l = (min - p) / (q - p),
      h = (max - p) / (q - p);
    lo = Math.max(lo, Math.min(l, h));
    hi = Math.min(hi, Math.max(l, h));
  }
  return lo < hi;
}

export function stereoPaths(doc: RoomDoc, empty: boolean, treated: boolean, design: RoomDoc = doc) {
  const chair = design.furniture.find((f) => f.id === 'demo-armchair');
  if (!chair) return [];
  const seat = { x: chair.x, z: chair.z, y: furnitureExtent(design, chair).top + 0.27 };
  const reference = audio.seats[0];
  const index = empty ? 0 : 1;
  const exact =
    !treated &&
    Math.hypot(seat.x - reference.x, seat.y - reference.y, seat.z - reference.z) < 1e-8 &&
    matches(doc, index);
  return pair.flatMap((original, i) => {
    const f = doc.furniture.find((o) => o.id === original.id);
    if (!f) return [];
    const yaw = (f.yawDeg * Math.PI) / 180;
    const offset = f.depth / 2 + 0.1;
    const source = {
      x: f.x - Math.sin(yaw) * offset,
      z: f.z + Math.cos(yaw) * offset,
      y: furnitureExtent(doc, f).bottom + f.height / 1.2,
    };
    const distance = Math.hypot(source.x - seat.x, source.z - seat.z, source.y - seat.y);
    const blocked = doc.furniture.some((o) => o !== f && obstructs(doc, o, source, seat));
    return [
      {
        source,
        seat,
        distance,
        blocked,
        side: i ? 'Right' : 'Left',
        c80: exact ? audio.results[index].channels[i][0].bands[3] : null,
      },
    ];
  });
}
