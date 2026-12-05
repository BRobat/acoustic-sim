/**
 * Room document: mirrors the backend geometry document (BE §3.2) exactly.
 * Pure TypeScript — no Angular, no three.js.
 *
 * Coordinates are metres, Y-up; the floor plan lives in the XZ plane.
 * `walls[i]` runs from `vertices[i]` to `vertices[(i + 1) % n]`.
 */

export interface Vertex {
  readonly id: string;
  readonly x: number;
  readonly z: number;
}

export interface Wall {
  readonly id: string;
  readonly materialId: string;
}

export interface Surface {
  readonly id: string;
  readonly materialId: string;
}

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export type SourcePattern = 'Omni' | 'Cardioid';
export type SpectrumKind = 'Pink' | 'Speech' | 'Flat' | 'Custom';

export interface SourceLevel {
  /** Overall sound power level Lw, dB re 1 pW. */
  readonly overallDb: number;
  readonly spectrum: SpectrumKind;
  /** 6 band levels when `spectrum = Custom`, otherwise null. */
  readonly bandsDb: readonly number[] | null;
}

export interface Source {
  readonly id: string;
  readonly name: string;
  readonly position: Vec3;
  readonly pattern: SourcePattern;
  /** Yaw around +Y, measured from +X towards +Z (degrees). */
  readonly yawDeg: number;
  /** Pitch up from the XZ plane (degrees). */
  readonly pitchDeg: number;
  readonly level: SourceLevel;
}

export interface Receiver {
  readonly id: string;
  readonly name: string;
  readonly position: Vec3;
}

export interface Environment {
  readonly temperatureC: number;
  readonly humidityPct: number;
  /** Per band (125 … 4000 Hz), Lp in dB re 20 µPa. */
  readonly backgroundNoiseDb: readonly number[];
}

/** Heatmap spacing is chosen per run (preset or override), not stored in the geometry. */
export interface HeatmapSettings {
  readonly heightM: number;
}

/**
 * A closed loop of walls: `walls[i]` runs from `vertices[i]` to `vertices[(i + 1) % n]`.
 * The outer loop is counter-clockwise; holes (columns, spec §3.9) are clockwise, so the
 * room's air is always on the left of every wall and its outward normal points right.
 */
export interface WallLoop {
  readonly vertices: readonly Vertex[];
  readonly walls: readonly Wall[];
}

export interface RoomDoc {
  /** 1 while the room has no holes; the serializer writes 2 when it has (spec §13 v2 proposal). */
  readonly schemaVersion: 1 | 2;
  readonly height: number;
  readonly snapStep: number;
  /** The outer loop. */
  readonly vertices: readonly Vertex[];
  readonly walls: readonly Wall[];
  /** Inner loops (columns), clockwise. Empty for most rooms. */
  readonly holes: readonly WallLoop[];
  readonly floor: Surface;
  readonly ceiling: Surface;
  /** Reserved for free-standing panels; must be empty in v1. */
  readonly panels: readonly unknown[];
  readonly sources: readonly Source[];
  readonly receivers: readonly Receiver[];
  readonly environment: Environment;
  readonly heatmap: HeatmapSettings;
}

export type SelectionKind = 'wall' | 'floor' | 'ceiling' | 'source' | 'receiver' | 'corner';

export interface Selection {
  readonly kind: SelectionKind;
  readonly id: string;
}

/** Returned by an operation that cannot be applied. */
export interface Rejection {
  readonly kind: 'rejection';
  readonly reason: string;
}

export function reject(reason: string): Rejection {
  return { kind: 'rejection', reason };
}

export function isRejection(v: unknown): v is Rejection {
  return typeof v === 'object' && v !== null && (v as { kind?: unknown }).kind === 'rejection';
}

/** A validation problem; codes match BE §4. */
export interface Issue {
  readonly code: string;
  readonly message: string;
  readonly ids: readonly string[];
  readonly blocking: boolean;
}

/** Generates new element ids (UUIDs by default; injectable for deterministic tests). */
export type IdFactory = () => string;

export const defaultIdFactory: IdFactory = () => crypto.randomUUID();

export const BANDS_HZ = [125, 250, 500, 1000, 2000, 4000] as const;

export const SNAP_STEPS = [0.05, 0.1, 0.25, 0.5] as const;

/** Minimum distance between a source/receiver and any surface (BE §4 S1). */
export const MIN_SURFACE_CLEARANCE = 0.1;

/**
 * Slice provenance: pairs of wall ids that came from the same slice.
 * Kept by the editor (not in RoomDoc — the backend schema has no field for it).
 */
export type SliceLinks = readonly (readonly [string, string])[];
