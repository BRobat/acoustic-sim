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
import {
  ceilingOver,
  clearance,
  containsPoint,
  criticalPoints,
  boxContaining,
  boxesCollide,
  furnitureExtent,
  hasPanels,
  leafAt,
  leaves,
  nodes,
  onPlan,
  roomShape,
  RoomShape,
  segmentEntersBox,
} from './panel-layout';
import { MAX_TILT_DEG } from './panels';
import { allOpenings, openingProblem, openingsOverlap } from './openings';
import { Issue, MIN_SURFACE_CLEARANCE, PanelNode, RoomDoc, Vec3, WallLoop, isSplit } from './types';

/** At most this many panels per floor or ceiling (BE MaxPanelsPerTree). */
export const MAX_PANELS_PER_TREE = 64;

/** Furniture: the smallest box side and the most boxes per room (BE MinFurnitureSize, MaxFurniture). */
export const MIN_FURNITURE_SIZE = 0.05;
export const MAX_FURNITURE = 200;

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

  // Floor and ceiling panels, then headroom once the plan and both trees are sound.
  const panelsOk = validatePanels(doc, doc.floor, 'floor', issues) && validatePanels(doc, doc.ceiling, 'ceiling', issues);
  if (geometryOk && panelsOk && !issues.some((i) => i.code.startsWith('geometry.'))) validateHeadroom(doc, issues);

  // Furniture: each box on its own, then where it stands once the room itself is sound.
  const furnitureOk = validateFurnitureShape(doc, issues);
  if (geometryOk && panelsOk && furnitureOk && !issues.some((i) => i.code.startsWith('geometry.'))) {
    validateFurniturePlacement(doc, issues);
  }

  // O1–O3: windows and doors, once the plan and panels are sound.
  if (geometryOk && panelsOk && !issues.some((i) => i.code.startsWith('geometry.'))) validateOpenings(doc, issues);

  // G9: panels
  if (doc.panels.length > 0) {
    issues.push(issue('geometry.panels_not_supported', 'Free-standing panels are not supported yet', []));
  }

  // S1: placement
  const furnitureBad = issues.some((i) => i.code.startsWith('geometry.') && i.code.includes('furniture'));
  if (geometryOk && panelsOk && !furnitureBad && !issues.some((i) => i.code === 'geometry.headroom')) {
    const shape = hasPanels(doc) || doc.furniture.length ? roomShape(doc) : null;
    for (const o of [...doc.sources, ...doc.receivers]) validatePlacement(doc, shape, o, issues);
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
    const surfaces = [
      ...allLoops(doc).flatMap((l) => l.walls),
      ...leaves(doc.floor),
      ...leaves(doc.ceiling),
      ...doc.furniture,
      ...allOpenings(doc).map((x) => x.opening),
    ];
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

/** O1: each opening fits its wall; O2: no overlaps within a wall; O3: only walls of the outer loop have openings. */
function validateOpenings(doc: RoomDoc, issues: Issue[]): void {
  const inColumns = doc.holes.flatMap((h) => h.walls.flatMap((w) => w.openings ?? []));
  if (inColumns.length) {
    issues.push(
      issue('geometry.invalid_opening', 'Windows and doors can only be in the outer walls', inColumns.map((o) => o.id)),
    );
  }
  doc.walls.forEach((wall, index) => {
    const list = wall.openings ?? [];
    for (const o of list) {
      const problem = openingProblem(doc, index, o);
      if (problem) {
        const what = o.kind === 'door' ? 'A door' : 'A window';
        issues.push(issue('geometry.invalid_opening', `${what}: ${problem}`, [o.id, wall.id]));
      }
    }
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++)
        if (openingsOverlap(list[i], list[j])) {
          issues.push(issue('geometry.opening_overlap', 'Windows or doors overlap', [list[i].id, list[j].id, wall.id]));
        }
  });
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

function validatePanels(doc: RoomDoc, root: PanelNode, name: string, issues: Issue[]): boolean {
  let ok = true;
  let count = 0;
  const finite = (...v: number[]) => v.every(Number.isFinite);
  for (const node of nodes(root)) {
    if (isSplit(node)) {
      const c = node.cut;
      if (!node.left || !node.right) {
        issues.push(issue('geometry.invalid_panel', `Split ${node.id} of the ${name} needs a left and a right part`, [node.id]));
        ok = false;
      }
      if (!finite(c.ax, c.az, c.bx, c.bz) || Math.hypot(c.bx - c.ax, c.bz - c.az) < EPS) {
        issues.push(issue('geometry.invalid_cut', `The cut of ${node.id} needs two different points`, [node.id]));
        ok = false;
      } else if (![c.ax, c.az, c.bx, c.bz].every((v) => onGrid(v, doc.snapStep))) {
        issues.push(issue('geometry.cut_off_grid', `The cut of ${node.id} is not on the ${doc.snapStep} m grid`, [node.id]));
      }
      continue;
    }
    count++;
    if (!node.materialId) {
      issues.push(issue('geometry.invalid_panel', `Panel ${node.id} of the ${name} has no material`, [node.id]));
      ok = false;
    }
    const plane = node.plane;
    if (!plane) continue;
    if (!finite(plane.y, plane.tiltDeg) || Math.abs(plane.y) > MAX_HEIGHT) {
      issues.push(issue('geometry.height_out_of_range', `Panel ${node.id} must be between ${-MAX_HEIGHT} and ${MAX_HEIGHT} m`, [node.id]));
      ok = false;
    }
    if (Math.abs(plane.tiltDeg) > MAX_TILT_DEG + EPS) {
      issues.push(issue('geometry.tilt_out_of_range', `Panel ${node.id} may tilt at most ${MAX_TILT_DEG}°`, [node.id]));
      ok = false;
    }
    const h = plane.hinge;
    if (h && (!finite(h.ax, h.az, h.bx, h.bz) || Math.hypot(h.bx - h.ax, h.bz - h.az) < EPS)) {
      issues.push(issue('geometry.invalid_cut', `The hinge of ${node.id} needs two different points`, [node.id]));
      ok = false;
    }
  }
  if (count > MAX_PANELS_PER_TREE) {
    issues.push(issue('geometry.invalid_panel', `The ${name} has ${count} panels (at most ${MAX_PANELS_PER_TREE})`, []));
    ok = false;
  }
  return ok;
}

/** The ceiling stays MIN_HEIGHT above the floor everywhere; the room is at most MAX_HEIGHT tall overall. */
function validateHeadroom(doc: RoomDoc, issues: Issue[]): void {
  if (!hasPanels(doc)) return;
  const points = criticalPoints(doc);
  if (!points.length) return;
  const low = points.reduce((a, p) => (p.ceiling - p.floor < a.ceiling - a.floor ? p : a));
  if (low.ceiling - low.floor < MIN_HEIGHT - EPS) {
    const r2 = (v: number) => Math.round(v * 100) / 100;
    issues.push(
      issue(
        'geometry.headroom',
        `The ceiling is only ${r2(low.ceiling - low.floor)} m above the floor at (${r2(low.x)}, ${r2(low.z)}); it must be at least ${MIN_HEIGHT} m`,
        [leafAt(doc.floor, low.x, low.z).id, leafAt(doc.ceiling, low.x, low.z).id],
      ),
    );
  }
  const extent = Math.max(...points.map((p) => p.ceiling)) - Math.min(...points.map((p) => p.floor));
  if (extent > MAX_HEIGHT + EPS) {
    issues.push(
      issue('geometry.height_out_of_range', `From the lowest floor to the highest ceiling the room is ${Math.round(extent * 10) / 10} m; at most ${MAX_HEIGHT} m`, []),
    );
  }
}

function validatePlacement(
  doc: RoomDoc,
  shape: RoomShape | null,
  o: { id: string; name: string; position: Vec3 },
  issues: Issue[],
): void {
  const p = o.position;
  const inside = shape
    ? containsPoint(doc, p)
    : pointInPolygon(p, doc.vertices) && !doc.holes.some((h) => pointInPolygon(p, h.vertices)) && p.y > 0 && p.y < doc.height;
  if (!inside) {
    const box = onPlan(doc, p.x, p.z) ? boxContaining(doc, p) : null;
    issues.push(issue('placement.outside_room', `${o.name} is ${box ? `inside ${box.name}` : 'outside the room'}`, [o.id]));
    return;
  }
  const gap = shape
    ? clearance(shape, p)
    : Math.min(Math.min(...allLoops(doc).map((l) => distanceToWalls(p, l.vertices))), p.y, doc.height - p.y);
  if (gap < MIN_SURFACE_CLEARANCE - EPS) {
    issues.push(
      issue('placement.too_close_to_surface', `${o.name} is closer than ${MIN_SURFACE_CLEARANCE} m to a surface`, [
        o.id,
      ]),
    );
  }
}

/** Each box on its own: finite numbers, sides of at least MIN_FURNITURE_SIZE, a material. */
function validateFurnitureShape(doc: RoomDoc, issues: Issue[]): boolean {
  let ok = true;
  if (doc.furniture.length > MAX_FURNITURE) {
    issues.push(issue('geometry.invalid_furniture', `The room has ${doc.furniture.length} boxes (at most ${MAX_FURNITURE})`, []));
    ok = false;
  }
  for (const f of doc.furniture) {
    const sizes = [f.width, f.depth, f.height];
    const elevation = f.elevation ?? 0;
    const problem = ![f.x, f.z, f.yawDeg].every(Number.isFinite)
      ? `${f.name} needs a finite position and rotation`
      : !(elevation >= 0 && elevation <= MAX_HEIGHT)
        ? `${f.name} must be between 0 and ${MAX_HEIGHT} m above the floor`
      : !sizes.every((v) => v >= MIN_FURNITURE_SIZE - EPS)
        ? `${f.name} must be at least ${MIN_FURNITURE_SIZE} m in every direction`
        : !sizes.every((v) => v <= MAX_HEIGHT)
          ? `${f.name} must be at most ${MAX_HEIGHT} m in every direction`
          : !f.materialId
            ? `${f.name} has no material`
            : null;
    if (problem) {
      issues.push(issue('geometry.invalid_furniture', problem, [f.id]));
      ok = false;
    }
  }
  return ok;
}

/** Boxes stand inside the room (touching walls is fine), don't overlap each other and stay below the ceiling. */
function validateFurniturePlacement(doc: RoomDoc, issues: Issue[]): void {
  const boxes = doc.furniture;
  boxes.forEach((f, i) => {
    const crossed = allLoops(doc).flatMap((l) =>
      l.walls.filter((_, k) => segmentEntersBox(f, l.vertices[k], l.vertices[(k + 1) % l.vertices.length])).map((w) => w.id),
    );
    if (crossed.length || !onPlan(doc, f.x, f.z)) {
      issues.push(issue('geometry.furniture_outside', `${f.name} must stand inside the room, clear of walls and columns`, [f.id, ...crossed]));
      return;
    }
    for (const other of boxes.slice(i + 1)) {
      if (boxesCollide(doc, f, other)) {
        issues.push(issue('geometry.furniture_overlap', `${f.name} and ${other.name} overlap`, [f.id, other.id]));
      }
    }
    const { top } = furnitureExtent(doc, f);
    const ceiling = ceilingOver(doc, f);
    if (top > ceiling - EPS) {
      issues.push(
        issue('geometry.furniture_ceiling', `${f.name} reaches ${fmt(top)} m but the ceiling above it is at ${fmt(ceiling)} m`, [f.id]),
      );
    }
  });
}
