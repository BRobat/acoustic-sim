/** DTOs mirroring the backend API contract (BE §5). */
import type { RoomDocJson } from '../../editor/room-model';

export interface MaterialDto {
  id: string;
  name: string;
  category: string;
  /** α per band: 125, 250, 500, 1000, 2000, 4000 Hz. */
  absorption: number[];
  scattering: number;
  builtIn: boolean;
}

/** Body of `POST /api/materials`. */
export interface CreateMaterialRequest {
  name: string;
  category: string;
  absorption: number[];
  scattering: number;
}

/** `GET /auth/me`. */
export interface MeDto {
  id: string;
  email: string;
  displayName: string;
}

/** ProblemDetails (RFC 9457) as returned by the backend (BE §4). */
export interface ProblemDetails {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  errors?: { code: string; message: string; ids: string[] }[];
}

/** The geometry document (BE §3.2); `roomFromJson` / `roomToJson` convert it to and from the editor's RoomDoc. */
export type GeometryDto = RoomDocJson;

/** `GET /api/rooms` item. */
export interface RoomSummaryDto {
  id: string;
  name: string;
  /** One of `ROOM_TYPE_IDS`, or null when not chosen yet. */
  roomType: string | null;
  latestVersionNo: number;
  updatedAt: string;
}

/** `GET /api/rooms/{id}`: the room plus its latest version's geometry. */
export interface RoomDto {
  id: string;
  name: string;
  roomType: string | null;
  latestVersionNo: number;
  createdAt: string;
  updatedAt: string;
  geometry: GeometryDto;
}

/** Body of `POST /api/rooms`. */
export interface CreateRoomRequest {
  name: string;
  roomType?: string | null;
  geometry: GeometryDto;
}

/** `201` from `POST /api/rooms`. */
export interface CreateRoomResponse {
  id: string;
  versionNo: number;
}

/** `GET /api/rooms/{id}/versions` item. */
export interface VersionSummaryDto {
  versionNo: number;
  createdAt: string;
  hasResults: boolean;
}

/** A material as frozen into a saved version. */
export interface MaterialSnapshotDto {
  id: string;
  name: string;
  absorption: number[];
  scattering: number;
}

/** `GET /api/rooms/{id}/versions/{versionNo}`. */
export interface VersionDto {
  versionNo: number;
  createdAt: string;
  geometry: GeometryDto;
  materialsSnapshot: MaterialSnapshotDto[];
}

/** Body of `POST /api/rooms/{id}/versions`. */
export interface SaveVersionRequest {
  geometry: GeometryDto;
  basedOnVersionNo: number;
}

/** `201` from `POST /api/rooms/{id}/versions`. */
export interface SaveVersionResponse {
  versionNo: number;
}

// --- Simulations (BE §5.4, §5.5, §7.6) ---

export type SimMethod = 'Geometric' | 'Wave';
export type SimPreset = 'Draft' | 'Standard' | 'High';
export type JobStatus = 'Queued' | 'Running' | 'Succeeded' | 'Failed' | 'Cancelled';

/** Each field replaces the matching preset value. */
export interface SimOverrides {
  rayCount?: number;
  ismOrder?: number;
  irLengthS?: number;
  fdtdGridMaxHz?: number;
  heatmapSpacingM?: number;
}

/** Body of `POST /api/simulations/estimate` and `POST /api/simulations`. */
export interface SimulationRequest {
  roomId: string;
  versionNo: number;
  methods: SimMethod[];
  preset: SimPreset;
  overrides?: SimOverrides;
}

export interface WaveEstimate {
  gridDx: number;
  cells: number;
  memoryMb: number;
  steps: number;
  estSeconds: number;
  validUpToHz: number;
  /** True when any wall is not axis-aligned, so the wave grid approximates it with a staircase. */
  approximateGeometry: boolean;
  withinLimits: boolean;
}

export interface GeometricEstimate {
  rays: number;
  ismImages: number;
  estSeconds: number;
  withinLimits: boolean;
}

/** `POST /api/simulations/estimate`. A method that wasn't requested is null. */
export interface EstimateDto {
  wave?: WaveEstimate | null;
  geometric?: GeometricEstimate | null;
  warnings: string[];
}

/** `GET /api/simulations/limits`. Not enforced when `enabled` is false. */
export interface LimitsDto {
  enabled: boolean;
  maxActiveJobsPerUser: number;
  maxFdtdCells: number;
  maxRayCount: number;
  maxIsmOrder: number;
  maxIrSeconds: number;
  maxHeatmapCells: number;
  maxJobSeconds: number;
}

/** `202` from `POST /api/simulations`. */
export interface RunStartedDto {
  runId: string;
  jobs: { jobId: string; method: SimMethod; status: JobStatus }[];
}

/** `GET /api/simulations/jobs/{jobId}`. */
export interface JobDto {
  jobId: string;
  runId: string;
  method: SimMethod;
  status: JobStatus;
  progress: number;
  stage: string;
  error?: string | null;
  createdAt: string;
  startedAt?: string | null;
  finishedAt?: string | null;
}

/** `GET /api/simulations?roomId=&versionNo=` item (newest first). */
export interface RunDto {
  runId: string;
  roomId: string;
  versionNo: number;
  preset: SimPreset;
  createdAt: string;
  jobs: JobDto[];
}

/** SignalR `jobStatus`. */
export interface JobStatusEvent {
  jobId: string;
  runId: string;
  status: JobStatus;
  progress: number;
  stage: string;
  etaSeconds?: number | null;
}

/** SignalR `jobCompleted`. */
export interface JobCompletedEvent {
  jobId: string;
  runId: string;
  method: SimMethod;
}

/** SignalR `jobFailed`. */
export interface JobFailedEvent {
  jobId: string;
  runId: string;
  error: string;
}

export type JobEvent =
  | { type: 'jobStatus'; payload: JobStatusEvent }
  | { type: 'jobCompleted'; payload: JobCompletedEvent }
  | { type: 'jobFailed'; payload: JobFailedEvent };

// --- Results (BE §8) ---

/** One value per band; null where the band isn't valid for the method. */
export type BandValues = (number | null)[];
export type BandMetric = 'spl' | 't30' | 'edt' | 'c80' | 'd50';
export type BlobDtype = 'float32' | 'int16' | 'uint8';

export interface BlobInfoDto {
  name: string;
  dtype: BlobDtype;
  shape: number[];
  bytes: number;
}

export interface ReceiverResultDto {
  id: string;
  bands: Record<BandMetric, BandValues>;
  splTotal?: number | null;
  sti?: number | null;
  blobs: { echogram: string; ir?: string | null };
  /** Hz; Wave only. Equals 1/Δt of the run, so it isn't a round number. */
  irSampleRate?: number | null;
}

export interface GridResultDto {
  heightM: number;
  spacingM: number;
  /** Centre of cell [0, 0]. */
  originX: number;
  originZ: number;
  nx: number;
  nz: number;
  maskBlob: string;
  metricBlobs: Record<BandMetric, string>;
  stiBlob?: string | null;
}

/** int16 [frames, nz, nx]; pressure in Pa = value · scale[frame]. */
export interface WaveSliceAnimationDto {
  kind: 'WaveSlice';
  blob: string;
  scaleBlob: string;
  frameIntervalMs: number;
  frames: number;
  nx: number;
  nz: number;
  originX: number;
  originZ: number;
  spacingM: number;
  heightM: number;
}

/** float32 [paths, maxPoints, 4] = x, y, z, t (seconds); unused points are NaN. */
export interface RayPathsAnimationDto {
  kind: 'RayPaths';
  blob: string;
  paths: number;
  maxPoints: number;
}

export type AnimationDto = WaveSliceAnimationDto | RayPathsAnimationDto;

/** `GET /api/simulations/jobs/{jobId}/result`. */
export interface ResultDto {
  jobId: string;
  method: SimMethod;
  bandsHz: number[];
  validBands: boolean[];
  validUpToHz: number;
  /** True for a Wave result in a room with an angled wall (staircased grid). Always false for Geometric. */
  approximateGeometry: boolean;
  echogramBinMs: number;
  irLengthS: number;
  room: {
    volume: number;
    surfaceArea: number;
    meanAbsorption: number[];
    sabineT: number[];
    eyringT: number[];
    schroederHz: number;
  };
  receivers: ReceiverResultDto[];
  grid: GridResultDto;
  animation: AnimationDto;
  blobs: BlobInfoDto[];
}
