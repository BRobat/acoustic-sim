import { EPS, clamp, onGrid, snap } from './grid';
import { allVertices, focusLoop, locateWall, unfocusLoop } from './loops';
import { Environment, Rejection, RoomDoc, SNAP_STEPS, reject } from './types';

export const MIN_HEIGHT = 0.5;
export const MAX_HEIGHT = 50;

/** Sets the ceiling height, snapped to the grid, at least 2·snapStep (and within BE G7 range). */
export function setHeight(doc: RoomDoc, height: number): RoomDoc | Rejection {
  if (!Number.isFinite(height)) return reject('Height must be a number');
  const min = Math.max(2 * doc.snapStep, MIN_HEIGHT);
  const h = snap(clamp(height, min, MAX_HEIGHT), doc.snapStep);
  const value = h < min - EPS ? snap(Math.ceil(min / doc.snapStep - 1e-6) * doc.snapStep, doc.snapStep) : h;
  return value === doc.height ? doc : { ...doc, height: value };
}

/** True when every vertex already lies on the grid for `step` (changing snap never moves geometry). */
export function geometryFitsSnap(doc: RoomDoc, step: number): boolean {
  return allVertices(doc).every((v) => onGrid(v.x, step) && onGrid(v.z, step));
}

export function setSnapStep(doc: RoomDoc, step: number): RoomDoc | Rejection {
  if (!SNAP_STEPS.some((s) => Math.abs(s - step) < EPS)) return reject('Unsupported snap step');
  if (!geometryFitsSnap(doc, step)) {
    return reject(`The current walls are not on a ${step} m grid`);
  }
  return step === doc.snapStep ? doc : { ...doc, snapStep: step };
}

/** Sets the material of a wall, the floor or the ceiling. */
export function setSurfaceMaterial(doc: RoomDoc, surfaceId: string, materialId: string): RoomDoc | Rejection {
  if (doc.floor.id === surfaceId) {
    return doc.floor.materialId === materialId ? doc : { ...doc, floor: { ...doc.floor, materialId } };
  }
  if (doc.ceiling.id === surfaceId) {
    return doc.ceiling.materialId === materialId ? doc : { ...doc, ceiling: { ...doc.ceiling, materialId } };
  }
  const ref = locateWall(doc, surfaceId);
  if (!ref) return reject('Surface not found');
  const view = focusLoop(doc, ref.loop);
  if (view.walls[ref.index].materialId === materialId) return doc;
  const walls = [...view.walls];
  walls[ref.index] = { ...walls[ref.index], materialId };
  return unfocusLoop({ ...view, walls }, ref.loop);
}

export function setEnvironment(doc: RoomDoc, patch: Partial<Environment>): RoomDoc | Rejection {
  const env = { ...doc.environment, ...patch };
  if (env.backgroundNoiseDb.length !== 6 || env.backgroundNoiseDb.some((v) => !Number.isFinite(v))) {
    return reject('Background noise needs 6 band values');
  }
  return { ...doc, environment: env };
}

export function setHeatmapHeight(doc: RoomDoc, heightM: number): RoomDoc | Rejection {
  if (!Number.isFinite(heightM) || heightM <= 0 || heightM >= doc.height) {
    return reject(`Heatmap height must be between 0 and ${doc.height} m`);
  }
  return { ...doc, heatmap: { ...doc.heatmap, heightM } };
}
