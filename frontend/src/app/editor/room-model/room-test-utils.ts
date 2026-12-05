import { createDefaultRoom } from './default-room';
import { segLength, wallSegment } from './geometry';
import { IdFactory, Rejection, RoomDoc, isRejection } from './types';

/** Deterministic id factory for tests: `${prefix}1`, `${prefix}2`, … */
export function seqIds(prefix = 'id'): IdFactory {
  let n = 0;
  return () => `${prefix}${++n}`;
}

/** The default 6 × 4 room with readable ids: vertices v1..v4, walls v5..v8 → renamed w1..w4. */
export function rect(): RoomDoc {
  const doc = createDefaultRoom({
    wallMaterialId: 'mat-plaster',
    floorMaterialId: 'mat-parquet',
    ceilingMaterialId: 'mat-plaster',
    newId: seqIds('x'),
  });
  return {
    ...doc,
    vertices: doc.vertices.map((v, i) => ({ ...v, id: `v${i + 1}` })),
    walls: doc.walls.map((w, i) => ({ ...w, id: `w${i + 1}` })),
    floor: { ...doc.floor, id: 'floor' },
    ceiling: { ...doc.ceiling, id: 'ceiling' },
  };
}

/** A room from (x, z) corners, walls w1..wn, everything else from the default room. */
export function poly(corners: [number, number][], materialIds?: string[]): RoomDoc {
  const base = rect();
  return {
    ...base,
    vertices: corners.map(([x, z], i) => ({ id: `v${i + 1}`, x, z })),
    walls: corners.map((_, i) => ({ id: `w${i + 1}`, materialId: materialIds?.[i] ?? 'mat-plaster' })),
    sources: [],
    receivers: [],
  };
}

export function ok<T>(v: T | Rejection): T {
  if (isRejection(v)) throw new Error(`Unexpected rejection: ${v.reason}`);
  return v;
}

export function coords(doc: RoomDoc): [number, number][] {
  return doc.vertices.map((v) => [v.x, v.z]);
}

export function lengths(doc: RoomDoc): number[] {
  return doc.walls.map((_, i) => Math.round(segLength(wallSegment(doc, i)) * 1e6) / 1e6);
}
