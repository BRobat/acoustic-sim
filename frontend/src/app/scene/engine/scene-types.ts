import type { SimMethod } from '../../core/api/dto';
import type { EditorMode, PlacementKind } from '../../editor/editor-types';
import type { P2, RoomDoc, Selection, SliceLinks } from '../../editor/room-model';
import type { HeatLayer, RayData, WaveData } from '../../results/result-types';

/**
 * The editor as the 3D engine sees it. Implemented on the Angular side (SceneService).
 * Reads are pulled on demand, so a drag always sees the latest preview.
 */
export interface EditorPort {
  mode(): EditorMode;
  readOnly(): boolean;
  placement(): PlacementKind | null;
  selection(): Selection | null;
  room(): RoomDoc;
  sliceLinks(): SliceLinks;

  beginGesture(): void;
  preview(doc: RoomDoc): void;
  endGesture(doc?: RoomDoc): void;
  cancelGesture(): void;
  select(sel: Selection | null): void;
  placeObject(kind: PlacementKind, x: number, z: number): void;
  splitSelectedWallAt(p: P2): void;
  splitSelectedPanelAt(p: P2): void;
  setSliceLinks(links: SliceLinks): void;
}

/** Everything the editor view draws from. Pushed by the facade whenever any of it changes. */
export interface EditorView {
  room: RoomDoc;
  /** Identity of the material list: a new value rebuilds the room's colours. */
  materials: unknown;
  materialColour: (materialId: string) => string;
  selection: Selection | null;
  issueIds: ReadonlySet<string>;
  mode: EditorMode;
  readOnly: boolean;
  showCeiling: boolean;
}

export interface HeatmapView {
  layers: readonly HeatLayer[];
  range: { min: number; max: number } | null;
  colour: (m: SimMethod) => string;
  smooth: boolean;
  /** Height of the heatmap plane; the pointer probe intersects it. */
  probeHeight: number;
}

export interface AnimationView {
  timeMs: number;
  wave: WaveData | null;
  waveColour: string;
  rays: RayData | null;
  rayColour: string;
  showPaths: boolean;
}

/** Where the pointer meets the heatmap plane, plus its canvas position. */
export interface ProbePoint {
  x: number;
  z: number;
  px: number;
  py: number;
}

export interface SceneEvents {
  hover: string | null;
  probe: ProbePoint | null;
}
