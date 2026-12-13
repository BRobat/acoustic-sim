import { createDefaultRoom } from './default-room';
import { OPENING_DEFAULTS, openingProblem, openingsOverlap } from './openings';
import { MAX_HEIGHT, MIN_HEIGHT } from './room-props';
import {
  IdFactory,
  Opening,
  OpeningKind,
  Rejection,
  RoomDoc,
  defaultIdFactory,
  reject,
} from './types';

/**
 * A rectangular room from a few numbers: the fast path for flats, where most rooms are boxes.
 * Walls in order, named as the editor names them: Wall 1 runs along the length at z = 0, Wall 2 along the width at
 * x = length, Wall 3 back along the length, Wall 4 back along the width.
 */
export const QUICK_WALLS = ['Wall 1', 'Wall 2', 'Wall 3', 'Wall 4'] as const;

export interface QuickOpening {
  readonly kind: OpeningKind;
  /** 0…3: Wall 1…4, see QUICK_WALLS. */
  readonly wall: number;
  readonly width: number;
  readonly height: number;
  /** Height of the bottom edge; defaults to 0.9 m for a window, 0 for a door. */
  readonly sill?: number;
  readonly materialId: string;
}

export interface QuickRoomInput {
  readonly length: number;
  readonly width: number;
  readonly height: number;
  readonly floorMaterialId: string;
  readonly wallMaterialId: string;
  readonly ceilingMaterialId: string;
  readonly openings: readonly QuickOpening[];
}

/** Dimensions are rounded to centimetres, which is also the room's snap step. */
const SNAP = 0.01;
export const QUICK_MIN_SIDE = 1;
export const QUICK_MAX_SIDE = 30;

export function quickRoomDoc(
  input: QuickRoomInput,
  newId: IdFactory = defaultIdFactory,
): RoomDoc | Rejection {
  const L = cm(input.length);
  const W = cm(input.width);
  const H = cm(input.height);
  if (![L, W, H].every(Number.isFinite)) return reject('Length, width and height must be numbers');
  if (L < QUICK_MIN_SIDE || W < QUICK_MIN_SIDE || L > QUICK_MAX_SIDE || W > QUICK_MAX_SIDE)
    return reject(`Length and width must be between ${QUICK_MIN_SIDE} and ${QUICK_MAX_SIDE} m`);
  if (H < MIN_HEIGHT || H > MAX_HEIGHT)
    return reject(`Height must be between ${MIN_HEIGHT} and ${MAX_HEIGHT} m`);

  const base = createDefaultRoom({
    wallMaterialId: input.wallMaterialId,
    floorMaterialId: input.floorMaterialId,
    ceilingMaterialId: input.ceilingMaterialId,
    newId,
  });
  const corners: [number, number][] = [
    [0, 0],
    [L, 0],
    [L, W],
    [0, W],
  ];
  let doc: RoomDoc = {
    ...base,
    height: H,
    snapStep: SNAP,
    vertices: corners.map(([x, z], i) => ({ ...base.vertices[i], x, z })),
    // Source and receiver are only used by the (hidden) detailed simulation; keep them sensibly inside the room.
    sources: base.sources.map((s) => ({
      ...s,
      position: { x: cm(L * 0.25), y: Math.min(1.5, cm(H / 2)), z: cm(W / 2) },
    })),
    receivers: base.receivers.map((r) => ({
      ...r,
      position: { x: cm(L * 0.75), y: Math.min(1.2, cm(H / 2)), z: cm(W / 2) },
    })),
  };

  // Openings: spread evenly along each wall, each centred in its share of the wall.
  const byWall = QUICK_WALLS.map((_, w) => input.openings.filter((o) => o.wall === w));
  for (let w = 0; w < 4; w++) {
    const list = byWall[w];
    if (!list.length) continue;
    const length = w % 2 === 0 ? L : W;
    const share = length / list.length;
    const openings: Opening[] = list.map((q, i) => ({
      id: newId(),
      kind: q.kind,
      materialId: q.materialId,
      width: cm(q.width),
      height: cm(q.height),
      sill: cm(q.sill ?? OPENING_DEFAULTS[q.kind].sill),
      offset: cm(share * i + (share - q.width) / 2),
    }));
    for (const o of openings) {
      const problem = openingProblem(doc, w, o);
      if (problem)
        return reject(
          `${o.kind === 'door' ? 'A door' : 'A window'} in ${QUICK_WALLS[w]}: ${problem}`,
        );
    }
    for (let i = 0; i + 1 < openings.length; i++)
      if (openingsOverlap(openings[i], openings[i + 1]))
        return reject(`The windows and doors in ${QUICK_WALLS[w]} don't fit side by side`);
    doc = { ...doc, walls: doc.walls.map((wall, k) => (k === w ? { ...wall, openings } : wall)) };
  }
  return doc;
}

/** Rounds to the snap step (1 cm); `+ 0` turns −0 into 0. */
function cm(v: number): number {
  return Math.round(v / SNAP) / Math.round(1 / SNAP) + 0;
}
