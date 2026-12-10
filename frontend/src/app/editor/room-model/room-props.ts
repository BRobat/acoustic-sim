import { EPS, clamp, onGrid, snap } from './grid';
import { allVertices, focusLoop, locateWall, unfocusLoop } from './loops';
import { cuts, maxHeadroom } from './panel-layout';
import { setPanelMaterial } from './panels';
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
  return (
    allVertices(doc).every((v) => onGrid(v.x, step) && onGrid(v.z, step)) &&
    [...cuts(doc.floor), ...cuts(doc.ceiling)].every((c) => [c.ax, c.az, c.bx, c.bz].every((v) => onGrid(v, step)))
  );
}

export function setSnapStep(doc: RoomDoc, step: number): RoomDoc | Rejection {
  if (!SNAP_STEPS.some((s) => Math.abs(s - step) < EPS)) return reject('Unsupported snap step');
  if (!geometryFitsSnap(doc, step)) {
    return reject(`The current walls are not on a ${step} m grid`);
  }
  return step === doc.snapStep ? doc : { ...doc, snapStep: step };
}

/** Sets the material of a wall, a floor/ceiling panel or a furniture box. */
export function setSurfaceMaterial(doc: RoomDoc, surfaceId: string, materialId: string): RoomDoc | Rejection {
  if (doc.furniture.some((f) => f.id === surfaceId)) {
    if (doc.furniture.some((f) => f.id === surfaceId && f.materialId === materialId)) return doc;
    return { ...doc, furniture: doc.furniture.map((f) => (f.id === surfaceId ? { ...f, materialId } : f)) };
  }
  const panel = setPanelMaterial(doc, surfaceId, materialId);
  if (panel) return panel;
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

/** The heatmap height is measured from the floor under each point; it must fit under the ceiling somewhere. */
export function setHeatmapHeight(doc: RoomDoc, heightM: number): RoomDoc | Rejection {
  const max = maxHeadroom(doc);
  if (!Number.isFinite(heightM) || heightM <= 0 || heightM >= max) {
    return reject(`Heatmap height must be between 0 and ${Math.round(max * 100) / 100} m`);
  }
  return { ...doc, heatmap: { ...doc.heatmap, heightM } };
}
