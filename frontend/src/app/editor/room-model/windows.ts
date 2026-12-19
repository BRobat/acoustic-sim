import { BUILT_IN } from '../../core/api/built-in-materials';
import { wallInfo } from './loops';
import { WINDOW_GAP, windowLayout } from './panel-layout';
import { RoomDoc, WallWindow, Rejection, defaultIdFactory, reject } from './types';

export function findWindow(doc: RoomDoc, id: string) {
  for (const wall of doc.walls) {
    const item = wall.windows?.find(w => w.id === id);
    if (item) return { wall, item };
  }
  return null;
}

function replaceWindows(doc: RoomDoc, wallId: string, windows: readonly WallWindow[]): RoomDoc {
  return { ...doc, walls: doc.walls.map(w => w.id === wallId ? { ...w, windows: windows.length ? windows : undefined } : w) };
}

export function addWindow(doc: RoomDoc, wallId: string, id = defaultIdFactory()): RoomDoc | Rejection {
  const info = wallInfo(doc, wallId);
  if (!info || info.ref.loop !== 0) return reject('Select an exterior wall.');
  const { wall, segment, length } = info;
  const existing = wall.windows ?? [];
  // Prefer a full-size opening. On shorter walls, fit the largest remaining horizontal gap.
  const spaces: { start: number; end: number }[] = [];
  let start = -length / 2 + WINDOW_GAP;
  for (const w of [...existing].sort((a, b) => a.offset - b.offset)) {
    spaces.push({ start, end: w.offset - w.width / 2 - WINDOW_GAP });
    start = Math.max(start, w.offset + w.width / 2 + WINDOW_GAP);
  }
  spaces.push({ start, end: length / 2 - WINDOW_GAP });
  spaces.sort((a, b) => (b.end - b.start) - (a.end - a.start));
  for (const space of spaces) {
    const width = Math.min(1.5, space.end - space.start);
    if (width < .2) continue;
    const offset = (space.start + space.end) / 2;
    for (const [height, sill] of [[1.2, .9], [.6, .5], [.2, .1]]) {
      const item = { id, width, offset, height, sill, panes: width < .7 ? 1 : 2, materialId: BUILT_IN.glass };
      const windows = [...existing, item];
      if (!windowLayout(doc, segment.a, segment.b, windows).errors.length) return replaceWindows(doc, wallId, windows);
    }
  }
  return reject('No room for a window here. Move or resize existing windows, or choose another wall.');
}

export function updateWindow(doc: RoomDoc, id: string, patch: Partial<Omit<WallWindow, 'id'>>): RoomDoc | Rejection {
  const found = findWindow(doc, id);
  if (!found) return reject('Window not found.');
  const { item, wall } = found;
  const { segment } = wallInfo(doc, wall.id)!;
  const windows = wall.windows!.map(w => w === item ? { ...w, ...patch } : w);
  const error = windowLayout(doc, segment.a, segment.b, windows).errors[0];
  return error ? reject(error.message) : replaceWindows(doc, wall.id, windows);
}

export function deleteWindow(doc: RoomDoc, id: string): RoomDoc | Rejection {
  const wall = findWindow(doc, id)?.wall;
  return wall ? replaceWindows(doc, wall.id, wall.windows!.filter(w => w.id !== id)) : reject('Window not found.');
}
