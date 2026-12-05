import { EPS } from './grid';
import { RoomDoc, Vertex } from './types';

export interface P2 {
  readonly x: number;
  readonly z: number;
}

export interface Segment {
  readonly a: P2;
  readonly b: P2;
}

export type WallAxis = 'x' | 'z' | 'none' | 'diagonal';

export function mod(i: number, n: number): number {
  return ((i % n) + n) % n;
}

export function wallIndex(doc: RoomDoc, wallId: string): number {
  return doc.walls.findIndex((w) => w.id === wallId);
}

/** Endpoints of wall `i`. */
export function wallSegment(doc: RoomDoc, i: number): Segment {
  const n = doc.vertices.length;
  return { a: doc.vertices[mod(i, n)], b: doc.vertices[mod(i + 1, n)] };
}

export function segLength(s: Segment): number {
  return Math.hypot(s.b.x - s.a.x, s.b.z - s.a.z);
}

export function wallLength(doc: RoomDoc, i: number): number {
  return segLength(wallSegment(doc, i));
}

/**
 * Which axis the wall runs along: 'x' (constant z), 'z' (constant x),
 * 'none' (zero length) or 'diagonal'.
 */
export function segAxis(s: Segment): WallAxis {
  const dx = Math.abs(s.b.x - s.a.x);
  const dz = Math.abs(s.b.z - s.a.z);
  if (dx < EPS && dz < EPS) return 'none';
  if (dz < EPS) return 'x';
  if (dx < EPS) return 'z';
  return 'diagonal';
}

/** True when any wall (of any loop) is neither along x nor along z (the FDTD grid staircases it). */
export function hasAngledWall(doc: RoomDoc): boolean {
  return [doc, ...doc.holes].some((l) => l.walls.some((_, i) => segAxis(loopSegment(l, i)) === 'diagonal'));
}

/** Endpoints of wall `i` of a loop. */
export function loopSegment(loop: { readonly vertices: readonly P2[] }, i: number): Segment {
  const n = loop.vertices.length;
  return { a: loop.vertices[mod(i, n)], b: loop.vertices[mod(i + 1, n)] };
}

/**
 * Signed area of the floor polygon using the shoelace formula on (x, z).
 * Positive for the orientation used by the backend (BE §3.2 example, rule G6).
 */
export function signedArea(vertices: readonly P2[]): number {
  let s = 0;
  for (let i = 0; i < vertices.length; i++) {
    const p = vertices[i];
    const q = vertices[(i + 1) % vertices.length];
    s += p.x * q.z - q.x * p.z;
  }
  return s / 2;
}

/**
 * Outward unit normal of wall `i` of `doc.vertices` in the XZ plane (pointing away from the air).
 * In a correctly oriented loop the air is on the left of each edge in (x, z), for the outer loop
 * (counter-clockwise) and for holes (clockwise) alike, so outward = right = (dz, −dx).
 */
export function outwardNormal(doc: RoomDoc, i: number): P2 {
  return segNormal(wallSegment(doc, i));
}

/** Right-hand unit normal of a directed segment: the outward normal of a wall (see `outwardNormal`). */
export function segNormal(s: Segment): P2 {
  const len = segLength(s);
  if (len < EPS) return { x: 0, z: 0 };
  const dx = (s.b.x - s.a.x) / len;
  const dz = (s.b.z - s.a.z) / len;
  return { x: dz || 0, z: -dx || 0 };
}

/** Even-odd point-in-polygon test (points on the boundary are not reliably inside). */
export function pointInPolygon(p: P2, poly: readonly P2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.z > p.z !== b.z > p.z) {
      const xCross = ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x;
      if (p.x < xCross) inside = !inside;
    }
  }
  return inside;
}

export function pointSegmentDistance(p: P2, s: Segment): number {
  const dx = s.b.x - s.a.x;
  const dz = s.b.z - s.a.z;
  const len2 = dx * dx + dz * dz;
  let t = len2 < EPS * EPS ? 0 : ((p.x - s.a.x) * dx + (p.z - s.a.z) * dz) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (s.a.x + t * dx), p.z - (s.a.z + t * dz));
}

function orient(a: P2, b: P2, c: P2): number {
  const v = (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
  return Math.abs(v) < EPS * EPS ? 0 : Math.sign(v);
}

function onSegment(a: P2, b: P2, p: P2): boolean {
  return (
    Math.min(a.x, b.x) - EPS <= p.x &&
    p.x <= Math.max(a.x, b.x) + EPS &&
    Math.min(a.z, b.z) - EPS <= p.z &&
    p.z <= Math.max(a.z, b.z) + EPS
  );
}

/** True when the segments intersect or touch. */
export function segmentsIntersect(s: Segment, t: Segment): boolean {
  const o1 = orient(s.a, s.b, t.a);
  const o2 = orient(s.a, s.b, t.b);
  const o3 = orient(t.a, t.b, s.a);
  const o4 = orient(t.a, t.b, s.b);
  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && onSegment(s.a, s.b, t.a)) return true;
  if (o2 === 0 && onSegment(s.a, s.b, t.b)) return true;
  if (o3 === 0 && onSegment(t.a, t.b, s.a)) return true;
  if (o4 === 0 && onSegment(t.a, t.b, s.b)) return true;
  return false;
}

export function segmentDistance(s: Segment, t: Segment): number {
  if (segmentsIntersect(s, t)) return 0;
  return Math.min(
    pointSegmentDistance(s.a, t),
    pointSegmentDistance(s.b, t),
    pointSegmentDistance(t.a, s),
    pointSegmentDistance(t.b, s),
  );
}

/** Two walls are adjacent when they share a vertex in the loop. */
export function wallsAdjacent(i: number, j: number, n: number): boolean {
  return mod(i - j, n) === 1 || mod(j - i, n) === 1;
}

export interface Bounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export function bounds(vertices: readonly P2[]): Bounds {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const v of vertices) {
    minX = Math.min(minX, v.x);
    maxX = Math.max(maxX, v.x);
    minZ = Math.min(minZ, v.z);
    maxZ = Math.max(maxZ, v.z);
  }
  return { minX, maxX, minZ, maxZ };
}

export function boundsCentre(b: Bounds): P2 {
  return { x: (b.minX + b.maxX) / 2, z: (b.minZ + b.maxZ) / 2 };
}

/** Distance from a point to the nearest wall line of the floor polygon. */
export function distanceToWalls(p: P2, vertices: readonly Vertex[]): number {
  let d = Infinity;
  for (let i = 0; i < vertices.length; i++) {
    d = Math.min(d, pointSegmentDistance(p, { a: vertices[i], b: vertices[(i + 1) % vertices.length] }));
  }
  return d;
}

/** z-component of the 2D cross product of the two segments' directions. */
export function cross(s: Segment, t: Segment): number {
  return (s.b.x - s.a.x) * (t.b.z - t.a.z) - (s.b.z - s.a.z) * (t.b.x - t.a.x);
}

/** Dot product of the two segments' directions. */
export function dot(s: Segment, t: Segment): number {
  return (s.b.x - s.a.x) * (t.b.x - t.a.x) + (s.b.z - s.a.z) * (t.b.z - t.a.z);
}

/** True when both segments have length and are parallel (either direction), at any angle. */
export function parallel(s: Segment, t: Segment): boolean {
  const ls = segLength(s);
  const lt = segLength(t);
  if (ls < EPS || lt < EPS) return false;
  return Math.abs(cross(s, t)) / (ls * lt) < EPS;
}

/** True when the segments' directions are at right angles. */
export function perpendicular(s: Segment, t: Segment): boolean {
  const ls = segLength(s);
  const lt = segLength(t);
  if (ls < EPS || lt < EPS) return false;
  return Math.abs(dot(s, t)) / (ls * lt) < EPS;
}

/** Wall angle in degrees, measured from +X towards +Z, in (−180, 180]. */
export function segAngleDeg(s: Segment): number {
  const deg = (Math.atan2(s.b.z - s.a.z, s.b.x - s.a.x) * 180) / Math.PI;
  return deg === -180 ? 180 : deg;
}

/**
 * Number of equal steps between grid points along the segment: the segment's grid
 * points are `a + j/g·(b − a)` for j = 0…g. Returns 0 when an endpoint is off the grid.
 */
export function gridStepsOnSegment(s: Segment, step: number): number {
  const ax = s.a.x / step;
  const az = s.a.z / step;
  const bx = s.b.x / step;
  const bz = s.b.z / step;
  const ints = [ax, az, bx, bz].map((v) => Math.round(v));
  if ([ax, az, bx, bz].some((v, i) => Math.abs(v - ints[i]) * step > EPS)) return 0;
  return gcd(Math.abs(ints[2] - ints[0]), Math.abs(ints[3] - ints[1]));
}

function gcd(a: number, b: number): number {
  while (b) [a, b] = [b, a % b];
  return a;
}

/** Point at parameter t on the segment. */
export function pointAt(s: Segment, t: number): P2 {
  return { x: s.a.x + t * (s.b.x - s.a.x), z: s.a.z + t * (s.b.z - s.a.z) };
}

/** Parameter of the orthogonal projection of `p` onto the segment's line (unclamped). */
export function projectParam(p: P2, s: Segment): number {
  const dx = s.b.x - s.a.x;
  const dz = s.b.z - s.a.z;
  const len2 = dx * dx + dz * dz;
  return len2 < EPS * EPS ? 0 : ((p.x - s.a.x) * dx + (p.z - s.a.z) * dz) / len2;
}

/** Intersection of the two infinite lines, or null when they are parallel. */
export function lineIntersection(s: Segment, t: Segment): P2 | null {
  const c = cross(s, t);
  if (Math.abs(c) < EPS * EPS) return null;
  const u = ((t.a.x - s.a.x) * (t.b.z - t.a.z) - (t.a.z - s.a.z) * (t.b.x - t.a.x)) / c;
  return pointAt(s, u);
}
