import {
  distanceToWalls,
  dot,
  loopSegment,
  mod,
  parallel,
  pointInPolygon,
  segLength,
  segmentDistance,
  signedArea,
  wallsAdjacent,
} from './geometry';
import { MIN_CORNERS, allLoops } from './loops';
import { EPS, onGrid } from './grid';
import { MAX_HEIGHT, MIN_HEIGHT } from './room-props';
import { Issue, MIN_SURFACE_CLEARANCE, RoomDoc, Vec3, WallLoop } from './types';

/** The parts of a material needed for checks M1/M2. */
export interface MaterialInfo {
  readonly id: string;
  readonly absorption: readonly number[];
  readonly scattering: number;
}

function issue(code: string, message: string, ids: readonly string[]): Issue {
  return { code, message, ids, blocking: true };
}

const fmt = (v: number) => `${Math.round(v * 1000) / 1000}`;

/**
 * Client-side mirror of the backend validation (BE §4) for immediate feedback.
 * The backend's validation is authoritative. M1/M2 run only when `materials` is given.
 */
export function validate(doc: RoomDoc, materials?: readonly MaterialInfo[]): Issue[] {
  const issues: Issue[] = [];
  const geometryOk = validateGeometry(doc, issues);

  // G7: height
  if (doc.height < MIN_HEIGHT - EPS || doc.height > MAX_HEIGHT + EPS) {
    issues.push(
      issue('geometry.height_out_of_range', `Height must be between ${MIN_HEIGHT} and ${MAX_HEIGHT} m`, []),
    );
  }

  // G9: panels
  if (doc.panels.length > 0) {
    issues.push(issue('geometry.panels_not_supported', 'Free-standing panels are not supported yet', []));
  }

  // S1: placement
  if (geometryOk) {
    for (const o of [...doc.sources, ...doc.receivers]) validatePlacement(doc, o, issues);
  }

  // S2: source level
  for (const s of doc.sources) {
    const patternOk = s.pattern === 'Omni' || s.pattern === 'Cardioid';
    const spectrumOk = ['Pink', 'Speech', 'Flat', 'Custom'].includes(s.level.spectrum);
    const bandsOk =
      s.level.spectrum !== 'Custom' ||
      (s.level.bandsDb?.length === 6 && s.level.bandsDb.every((v) => Number.isFinite(v)));
    if (!patternOk || !spectrumOk || !bandsOk || !Number.isFinite(s.level.overallDb)) {
      issues.push(issue('source.invalid_level', `${s.name}: invalid pattern or level`, [s.id]));
    }
  }

  // E1: environment
  const env = doc.environment;
  if (
    !(env.temperatureC >= -20 && env.temperatureC <= 50) ||
    !(env.humidityPct >= 0 && env.humidityPct <= 100) ||
    env.backgroundNoiseDb.length !== 6 ||
    env.backgroundNoiseDb.some((v) => !Number.isFinite(v))
  ) {
    issues.push(
      issue(
        'environment.out_of_range',
        'Environment: temperature must be −20…50 °C, humidity 0…100 %, and 6 noise bands',
        [],
      ),
    );
  }

  // M1/M2: materials
  if (materials) {
    const byId = new Map(materials.map((m) => [m.id, m]));
    const surfaces = [...allLoops(doc).flatMap((l) => l.walls), doc.floor, doc.ceiling];
    const missing = surfaces.filter((s) => !byId.has(s.materialId));
    if (missing.length) {
      issues.push(issue('material.not_found', 'Some surfaces use an unknown material', missing.map((s) => s.id)));
    }
    const bad = surfaces.filter((s) => {
      const m = byId.get(s.materialId);
      return (
        m &&
        (m.absorption.length !== 6 ||
          m.absorption.some((a) => !(a >= 0 && a <= 0.99)) ||
          !(m.scattering >= 0 && m.scattering <= 1))
      );
    });
    if (bad.length) {
      issues.push(
        issue('material.out_of_range', 'Material values must be 0 ≤ α ≤ 0.99 and 0 ≤ s ≤ 1', bad.map((s) => s.id)),
      );
    }
  }
  return issues;
}

/** Returns false when the outline is too broken for placement checks to be meaningful. */
function validateGeometry(doc: RoomDoc, issues: Issue[]): boolean {
  const loops = allLoops(doc);
  let ok = true;
  loops.forEach((loop, k) => {
    if (!validateLoop(doc, loop, k, issues)) ok = false;
  });
  if (!ok) return false;

  // G5 across loops: no wall of one loop touches a wall of another.
  for (let a = 0; a < loops.length; a++) {
    for (let b = a + 1; b < loops.length; b++) {
      for (let i = 0; i < loops[a].walls.length; i++) {
        for (let j = 0; j < loops[b].walls.length; j++) {
          if (segmentDistance(loopSegment(loops[a], i), loopSegment(loops[b], j)) < EPS) {
            issues.push(
              issue('geometry.self_intersection', 'Walls intersect', [loops[a].walls[i].id, loops[b].walls[j].id]),
            );
            ok = false;
          }
        }
      }
    }
  }

  // Holes: inside the room and not inside each other (they don't touch, so one corner decides).
  doc.holes.forEach((h, k) => {
    const p = h.vertices[0];
    const inside = pointInPolygon(p, doc.vertices) && doc.holes.every((o, j) => j === k || !pointInPolygon(p, o.vertices));
    if (!inside) {
      issues.push(
        issue('geometry.hole_outside', `Column ${k + 1} is outside the room or inside another column`, h.walls.map((w) => w.id)),
      );
      ok = false;
    }
  });
  return ok;
}

/**
 * G1, G3, G4, G5 (within the loop) and G6 for loop `k` (0 = outer, k = column k). Column-level
 * issues list the column's wall ids and name it "Column k", like the backend.
 */
function validateLoop(doc: RoomDoc, loop: WallLoop, k: number, issues: Issue[]): boolean {
  const n = loop.vertices.length;
  const sign = k === 0 ? 1 : -1;
  const loopIds = k === 0 ? [] : loop.walls.map((w) => w.id);
  // G1
  if (n < MIN_CORNERS) {
    const what = k === 0 ? 'The room' : `Column ${k}`;
    issues.push(issue('geometry.too_few_vertices', `${what} needs at least ${MIN_CORNERS} corners`, loopIds));
    return false;
  }
  if (loop.walls.length !== n) {
    issues.push(issue('geometry.wall_count_mismatch', 'Wall count does not match corner count', []));
    return false;
  }

  let ok = true;
  for (let i = 0; i < n; i++) {
    // G2 (axis-aligned walls) was dropped in v1.1 (spec §3.7).
    // G3
    if (segLength(loopSegment(loop, i)) < doc.snapStep - EPS) {
      issues.push(issue('geometry.wall_too_short', `Wall is shorter than ${doc.snapStep} m`, [loop.walls[i].id]));
    }
  }

  // G4
  for (let i = 0; i < n; i++) {
    const v = loop.vertices[i];
    if (!onGrid(v.x, doc.snapStep) || !onGrid(v.z, doc.snapStep)) {
      issues.push(
        issue('geometry.off_grid', `Corner (${fmt(v.x)}, ${fmt(v.z)}) is not on the ${doc.snapStep} m grid`, [
          v.id,
          loop.walls[mod(i - 1, n)].id,
          loop.walls[i].id,
        ]),
      );
    }
  }

  // G5: non-adjacent walls must not intersect or touch; adjacent walls must not fold back.
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const si = loopSegment(loop, i);
      const sj = loopSegment(loop, j);
      let hit = false;
      if (!wallsAdjacent(i, j, n)) {
        hit = segmentDistance(si, sj) < EPS;
      } else if (parallel(si, sj)) {
        hit = dot(si, sj) < 0;
      }
      if (hit) {
        issues.push(issue('geometry.self_intersection', 'Walls intersect', [loop.walls[i].id, loop.walls[j].id]));
        ok = false;
      }
    }
  }

  // G6: outer loop counter-clockwise, holes clockwise.
  if (sign * signedArea(loop.vertices) <= 0) {
    issues.push(
      issue(
        'geometry.orientation',
        k === 0 ? 'Corners must be ordered counter-clockwise' : `Column ${k}: corners must be ordered clockwise`,
        loopIds,
      ),
    );
  }
  return ok;
}

function validatePlacement(
  doc: RoomDoc,
  o: { id: string; name: string; position: Vec3 },
  issues: Issue[],
): void {
  const p = o.position;
  const inside =
    pointInPolygon(p, doc.vertices) && !doc.holes.some((h) => pointInPolygon(p, h.vertices)) && p.y > 0 && p.y < doc.height;
  if (!inside) {
    issues.push(issue('placement.outside_room', `${o.name} is outside the room`, [o.id]));
    return;
  }
  const wallDistance = Math.min(...allLoops(doc).map((l) => distanceToWalls(p, l.vertices)));
  const clearance = Math.min(wallDistance, p.y, doc.height - p.y);
  if (clearance < MIN_SURFACE_CLEARANCE - EPS) {
    issues.push(
      issue('placement.too_close_to_surface', `${o.name} is closer than ${MIN_SURFACE_CLEARANCE} m to a surface`, [
        o.id,
      ]),
    );
  }
}
