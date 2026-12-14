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

export type OpeningKind = 'window' | 'door';

/**
 * A window or door set into a wall (schema v5). A rectangle in the wall's plane: `offset` is the distance from the
 * wall's start corner (along the wall) to the opening's near edge, `sill` the height of its bottom edge above y = 0
 * (the floor of a plain room). It replaces that part of the wall's area with its own material.
 */
export interface Opening {
  readonly id: string;
  readonly kind: OpeningKind;
  readonly materialId: string;
  readonly offset: number;
  readonly sill: number;
  readonly width: number;
  readonly height: number;
}

export interface Wall {
  readonly id: string;
  readonly materialId: string;
  /** Windows and doors (schema v5). Missing or empty for most walls; only walls of the outer loop may have them. */
  readonly openings?: readonly Opening[];
}

export interface Surface {
  readonly id: string;
  readonly materialId: string;
}

/**
 * A line in the plan through two points (a → b): a cut between two floor/ceiling panels, or the hinge a
 * tilted panel turns around. "Left" of it is where the air is for a wall running a → b.
 */
export interface CutLine {
  readonly ax: number;
  readonly az: number;
  readonly bx: number;
  readonly bz: number;
}

/**
 * A panel's plane. Flat at `y` without a hinge; with one, `y` is the height along the hinge line and
 * the panel rises by tan(tiltDeg) per metre towards the hinge's left side (negative: falls).
 */
export interface Plane {
  readonly y: number;
  readonly hinge?: CutLine;
  readonly tiltDeg: number;
}

/** A floor or ceiling panel (BE schema v3). Without a plane: the floor at 0, the ceiling at `height`. */
export interface PanelLeaf {
  readonly id: string;
  readonly materialId: string;
  readonly plane?: Plane;
}

/** A floor or ceiling cut in two: `left` is the part left of the cut line. */
export interface PanelSplit {
  readonly id: string;
  readonly cut: CutLine;
  readonly left: PanelNode;
  readonly right: PanelNode;
}

/** The floor or the ceiling: one panel, or a tree of cuts whose leaves are panels. */
export type PanelNode = PanelLeaf | PanelSplit;

export function isSplit(n: PanelNode): n is PanelSplit {
  return (n as PanelSplit).cut !== undefined;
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
 * A piece of furniture (BE schema v4): a solid box standing on the floor. (x, z) is the centre of its
 * footprint; `width` runs along its own x axis and `depth` along its own z axis, both turned by `yawDeg`
 * (from +X towards +Z, like a source's yaw). It rests on the highest floor point under its footprint and
 * is `height` tall from there; its sides reach down to the floor. One material covers the top and sides.
 */
export interface Furniture {
  readonly furnishingType?: string;
  readonly rating?: { readonly source: string; readonly absorptionArea: readonly number[] };
  readonly id: string;
  readonly name: string;
  readonly materialId: string;
  readonly x: number;
  readonly z: number;
  readonly width: number;
  readonly depth: number;
  readonly height: number;
  readonly yawDeg: number;
  /** Metres between the floor (under the footprint's highest point) and the box's bottom; absent = 0, standing on the floor. */
  readonly elevation?: number;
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
  /** 1 without holes, 2 with holes, 3 with floor/ceiling panels, 4 with furniture, 5 with windows/doors, 6 with typed furniture; the serializer picks the lowest that fits. */
  readonly schemaVersion: 1 | 2 | 3 | 4 | 5 | 6;
  readonly height: number;
  readonly snapStep: number;
  /** The outer loop. */
  readonly vertices: readonly Vertex[];
  readonly walls: readonly Wall[];
  /** Inner loops (columns), clockwise. Empty for most rooms. */
  readonly holes: readonly WallLoop[];
  /** The floor and ceiling panel trees (a single `{id, materialId}` panel in a plain room). */
  readonly floor: PanelNode;
  readonly ceiling: PanelNode;
  /** Reserved for free-standing panels; must be empty in v1. */
  readonly panels: readonly unknown[];
  /** Boxes standing in the room. Empty for most rooms. */
  readonly furniture: readonly Furniture[];
  readonly sources: readonly Source[];
  readonly receivers: readonly Receiver[];
  readonly environment: Environment;
  readonly heatmap: HeatmapSettings;
}

/** `floor`/`ceiling` select a panel (leaf); `seam` selects a cut between panels (a split's id). */
export type SelectionKind =
  'wall' | 'floor' | 'ceiling' | 'seam' | 'source' | 'receiver' | 'corner' | 'furniture';

export interface Selection {
  readonly kind: SelectionKind;
  /** The primary item (the one the panel shows when several boxes are selected). */
  readonly id: string;
  /** Furniture only: every selected box, `id` included. Absent = just `id`. */
  readonly ids?: readonly string[];
}

/** Every id a selection covers: the group of boxes, or the one item. */
export function selectedIds(sel: Selection | null): readonly string[] {
  return sel ? (sel.ids ?? [sel.id]) : [];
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

export const SNAP_STEPS = [0.01, 0.05, 0.1, 0.25, 0.5] as const;

/** Minimum distance between a source/receiver and any surface (BE §4 S1). */
export const MIN_SURFACE_CLEARANCE = 0.1;

/**
 * Slice provenance: pairs of wall ids that came from the same slice.
 * Kept by the editor (not in RoomDoc — the backend schema has no field for it).
 */
export type SliceLinks = readonly (readonly [string, string])[];
