import { clamp } from './grid';
import {
  IdFactory,
  Receiver,
  Rejection,
  RoomDoc,
  Source,
  SourceLevel,
  SourcePattern,
  Vec3,
  defaultIdFactory,
  reject,
} from './types';

export const DEFAULT_SOURCE_HEIGHT = 1.5;
export const DEFAULT_RECEIVER_HEIGHT = 1.2;

function nextName(prefix: string, existing: readonly { name: string }[]): string {
  let max = 0;
  for (const e of existing) {
    const m = new RegExp(`^${prefix} (\\d+)$`).exec(e.name);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix} ${max + 1}`;
}

export interface AddResult {
  readonly doc: RoomDoc;
  readonly id: string;
}

export function addSource(doc: RoomDoc, position: Vec3, newId: IdFactory = defaultIdFactory): AddResult {
  const source: Source = {
    id: newId(),
    name: nextName('Source', doc.sources),
    position,
    pattern: 'Omni',
    yawDeg: 0,
    pitchDeg: 0,
    level: { overallDb: 90, spectrum: 'Pink', bandsDb: null },
  };
  return { doc: { ...doc, sources: [...doc.sources, source] }, id: source.id };
}

export function addReceiver(doc: RoomDoc, position: Vec3, newId: IdFactory = defaultIdFactory): AddResult {
  const receiver: Receiver = { id: newId(), name: nextName('Receiver', doc.receivers), position };
  return { doc: { ...doc, receivers: [...doc.receivers, receiver] }, id: receiver.id };
}

/** Moves a source or receiver. Positions are taken as given (snapping is the caller's job). */
export function moveObject(doc: RoomDoc, id: string, position: Vec3): RoomDoc | Rejection {
  if (doc.sources.some((s) => s.id === id)) {
    return { ...doc, sources: doc.sources.map((s) => (s.id === id ? { ...s, position } : s)) };
  }
  if (doc.receivers.some((r) => r.id === id)) {
    return { ...doc, receivers: doc.receivers.map((r) => (r.id === id ? { ...r, position } : r)) };
  }
  return reject('Object not found');
}

export function deleteObject(doc: RoomDoc, id: string): RoomDoc | Rejection {
  if (doc.sources.some((s) => s.id === id)) {
    return { ...doc, sources: doc.sources.filter((s) => s.id !== id) };
  }
  if (doc.receivers.some((r) => r.id === id)) {
    return { ...doc, receivers: doc.receivers.filter((r) => r.id !== id) };
  }
  return reject('Object not found');
}

export interface SourcePatch {
  name?: string;
  pattern?: SourcePattern;
  yawDeg?: number;
  pitchDeg?: number;
  level?: Partial<SourceLevel>;
}

/** Normalises yaw to (-180, 180] and clamps pitch to [-90, 90]. */
export function normalizeAim(yawDeg: number, pitchDeg: number): { yawDeg: number; pitchDeg: number } {
  let yaw = ((((yawDeg + 180) % 360) + 360) % 360) - 180;
  if (yaw === -180) yaw = 180;
  return { yawDeg: Math.round(yaw * 10) / 10 || 0, pitchDeg: Math.round(clamp(pitchDeg, -90, 90) * 10) / 10 || 0 };
}

export function updateSource(doc: RoomDoc, id: string, patch: SourcePatch): RoomDoc | Rejection {
  const src = doc.sources.find((s) => s.id === id);
  if (!src) return reject('Source not found');
  let level: SourceLevel = patch.level ? { ...src.level, ...patch.level } : src.level;
  if (level.spectrum === 'Custom' && !level.bandsDb) {
    // Start the custom spectrum flat at the overall level spread over 6 bands.
    const band = Math.round((level.overallDb - 10 * Math.log10(6)) * 10) / 10;
    level = { ...level, bandsDb: [band, band, band, band, band, band] };
  } else if (level.spectrum !== 'Custom' && level.bandsDb) {
    level = { ...level, bandsDb: null };
  }
  const aim = normalizeAim(patch.yawDeg ?? src.yawDeg, patch.pitchDeg ?? src.pitchDeg);
  const next: Source = {
    ...src,
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.pattern !== undefined ? { pattern: patch.pattern } : {}),
    ...aim,
    level,
  };
  return { ...doc, sources: doc.sources.map((s) => (s.id === id ? next : s)) };
}

export function renameReceiver(doc: RoomDoc, id: string, name: string): RoomDoc | Rejection {
  if (!doc.receivers.some((r) => r.id === id)) return reject('Receiver not found');
  return { ...doc, receivers: doc.receivers.map((r) => (r.id === id ? { ...r, name } : r)) };
}
