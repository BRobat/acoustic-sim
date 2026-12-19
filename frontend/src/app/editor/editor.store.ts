import { Injectable, computed, inject, signal } from '@angular/core';
import { DEFAULT_ROOM_MATERIALS } from '../core/api/built-in-materials';
import { MaterialsStore } from '../core/materials.store';
import { ToastService } from '../core/ui/toast.service';
import type { EditorMode, PlacementKind } from './editor-types';
import {
  DEFAULT_RECEIVER_HEIGHT,
  DEFAULT_SOURCE_HEIGHT,
  Issue,
  MergeSide,
  Rejection,
  RoomDoc,
  Selection,
  SliceLinks,
  addReceiver,
  deleteWindow,
  findWindow,
  BOX,
  FurnitureModel,
  FurnitureClip,
  addFurniture,
  copyFurniture,
  deleteFurnitureGroup,
  fitFurniture,
  pasteFurniture,
  rotateFurnitureGroup,
  selectedIds,
  snap,
  standingY,
  P2,
  addSource,
  createDefaultRoom,
  deleteCorner,
  deleteObject,
  dropLinks,
  hasVertex,
  hasWall,
  panelTreeOf,
  isSplit,
  leaves,
  nodes,
  isRejection,
  mergeWall,
  moveCorner,
  settleRoom,
  prunePanels,
  slicePanel,
  splitPanelAt,
  setPanelHeight,
  setPanelTilt,
  mergePanels,
  parentSplit,
  sliceWall,
  splitWallAt,
  validate,
} from './room-model';

export type { EditorMode, PlacementKind } from './editor-types';

/** A new box at (x, z), on the floor or on `standOn`, nudged off any wall or box it would run into. */
function placeFurniture(doc: RoomDoc, x: number, z: number, model: FurnitureModel, standOn?: number): { doc: RoomDoc; id: string } {
  const added = addFurniture(doc, { x, z }, model.materialId, undefined, standOn, model);
  return { doc: fitFurniture(added.doc, added.id), id: added.id };
}

export const HISTORY_LIMIT = 100;

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x));
}

function selectionExists(doc: RoomDoc, sel: Selection): boolean {
  switch (sel.kind) {
    case 'window':
      return !!findWindow(doc, sel.id);
    case 'wall':
      return hasWall(doc, sel.id);
    case 'floor':
      return leaves(doc.floor).some((l) => l.id === sel.id);
    case 'ceiling':
      return leaves(doc.ceiling).some((l) => l.id === sel.id);
    case 'seam':
      return [...nodes(doc.floor), ...nodes(doc.ceiling)].some((n) => n.id === sel.id && isSplit(n));
    case 'source':
      return doc.sources.some((s) => s.id === sel.id);
    case 'receiver':
      return doc.receivers.some((r) => r.id === sel.id);
    case 'corner':
      return hasVertex(doc, sel.id);
    case 'furniture':
      return doc.furniture.some((f) => f.id === sel.id);
  }
}

/**
 * Editor state (spec §6.1). Every operation returns a new RoomDoc, so history
 * snapshots are cheap and `dirty` is a reference check.
 */
@Injectable({ providedIn: 'root' })
export class EditorStore {
  private readonly materials = inject(MaterialsStore);
  private readonly toast = inject(ToastService);

  readonly room = signal<RoomDoc>(createDefaultRoom(DEFAULT_ROOM_MATERIALS));
  readonly savedRoom = signal<RoomDoc | null>(null);
  readonly versionNo = signal<number | null>(null);
  readonly roomName = signal('Untitled room');
  readonly selection = signal<Selection | null>(null);
  readonly mode = signal<EditorMode>('edit');
  readonly placementModel = signal<FurnitureModel>(BOX);
  readonly placement = signal<PlacementKind | null>(null);
  /** Slice provenance for merge-on-drag-end; not part of the document or the history. */
  readonly sliceLinks = signal<SliceLinks>([]);
  /** Issues the server reported on the last save (422). Cleared by the next edit. */
  readonly serverIssues = signal<readonly Issue[]>([]);
  /** True while an older version is shown; every edit is ignored. */
  readonly readOnly = signal(false);
  /** Copied boxes (Ctrl+C); kept across rooms, not part of the document or the history. */
  readonly clipboard = signal<FurnitureClip | null>(null);
  /** Where the pointer is over the floor or a box top; Ctrl+V pastes there. Not a signal: it changes on every move. */
  private pasteTarget: { x: number; z: number; standOn?: number } | null = null;

  readonly past = signal<readonly RoomDoc[]>([]);
  readonly future = signal<readonly RoomDoc[]>([]);

  readonly dirty = computed(() => this.room() !== this.savedRoom());
  readonly issues = computed<Issue[]>(() =>
    validate(this.room(), this.materials.loaded() ? this.materials.materials() : undefined),
  );
  readonly blockingIssues = computed(() => [
    ...this.issues().filter((i) => i.blocking),
    ...this.serverIssues().filter((s) => !this.issues().some((i) => i.code === s.code && sameIds(i.ids, s.ids))),
  ]);
  /** Every id that should be drawn as problematic (red). */
  readonly issueIds = computed<ReadonlySet<string>>(() => {
    const ids = new Set<string>();
    for (const i of [...this.issues(), ...this.serverIssues()]) for (const id of i.ids) ids.add(id);
    return ids;
  });
  readonly canUndo = computed(() => !this.readOnly() && this.past().length > 0);
  readonly canRedo = computed(() => !this.readOnly() && this.future().length > 0);

  private gestureStart: RoomDoc | null = null;

  /** Replaces the whole document (new room, load) and clears history. */
  reset(
    doc: RoomDoc,
    opts: { saved?: boolean; versionNo?: number | null; name?: string; readOnly?: boolean } = {},
  ): void {
    this.gestureStart = null;
    this.room.set(doc);
    this.savedRoom.set(opts.saved ? doc : null);
    this.versionNo.set(opts.versionNo ?? null);
    if (opts.name) this.roomName.set(opts.name);
    this.past.set([]);
    this.future.set([]);
    this.selection.set(null);
    this.placement.set(null);
    this.sliceLinks.set([]);
    this.serverIssues.set([]);
    this.readOnly.set(opts.readOnly ?? false);
  }

  /** Records that `doc` was saved as `versionNo` (edits made while saving stay dirty). */
  markSaved(doc: RoomDoc, versionNo: number): void {
    this.savedRoom.set(doc);
    this.versionNo.set(versionNo);
    this.serverIssues.set([]);
  }

  /** A fresh default room (plasterboard walls and ceiling, parquet floor; built-in ids are fixed). */
  newRoom(): void {
    this.reset(createDefaultRoom(DEFAULT_ROOM_MATERIALS), { name: 'Untitled room' });
  }

  /** Applies a completed action and pushes one undo snapshot. Returns false if rejected. */
  apply(op: (doc: RoomDoc) => RoomDoc | Rejection): boolean {
    if (this.gestureStart || this.readOnly()) return false;
    const before = this.room();
    const result = op(before);
    if (isRejection(result)) {
      this.toast.show(result.reason, 'error');
      return false;
    }
    if (before.walls.some(w => w.windows?.some(item => !findWindow(result, item.id) && this.selection()?.id !== item.id))) {
      this.toast.show('Remove the window before removing its wall.', 'error');
      return false;
    }
    if (result !== before) this.commit(before, result);
    return true;
  }

  private commit(before: RoomDoc, after: RoomDoc): void {
    if (this.serverIssues().length) this.serverIssues.set([]);
    this.past.update((p) => [...p, before].slice(-HISTORY_LIMIT));
    this.future.set([]);
    this.room.set(after);
  }

  // --- Gestures (drags): many previews, one snapshot ---

  get inGesture(): boolean {
    return this.gestureStart !== null;
  }

  beginGesture(): void {
    if (this.readOnly()) return;
    this.gestureStart ??= this.room();
  }

  /** Updates the document during a gesture without touching history. */
  preview(doc: RoomDoc): void {
    if (this.gestureStart) this.room.set(doc);
  }

  /**
   * Ends the gesture with `doc` (defaults to the last preview) and commits one snapshot.
   * Walls left back to back are cancelled first (spec §3.9); if that would break the room the
   * gesture is undone.
   */
  endGesture(doc: RoomDoc = this.room()): void {
    const start = this.gestureStart;
    if (!start) return;
    this.gestureStart = null;
    const settled = settleRoom(doc);
    if (isRejection(settled)) {
      this.room.set(start);
      this.toast.show(settled.reason, 'error');
      return;
    }
    if (start.walls.some(w => w.windows?.some(item => !findWindow(settled, item.id)))) {
      this.room.set(start);
      this.toast.show('Remove the window before removing its wall.', 'error');
      return;
    }
    doc = prunePanels(settled);
    if (doc === start) {
      this.room.set(start);
      return;
    }
    this.room.set(start);
    this.commit(start, doc);
    this.dropStaleSelection();
  }

  cancelGesture(): void {
    if (!this.gestureStart) return;
    this.room.set(this.gestureStart);
    this.gestureStart = null;
  }

  // --- History ---

  undo(): void {
    const past = this.past();
    if (this.gestureStart || this.readOnly() || past.length === 0) return;
    this.future.update((f) => [this.room(), ...f]);
    this.past.set(past.slice(0, -1));
    this.room.set(past[past.length - 1]);
    this.dropStaleSelection();
  }

  redo(): void {
    const future = this.future();
    if (this.gestureStart || this.readOnly() || future.length === 0) return;
    this.past.update((p) => [...p, this.room()].slice(-HISTORY_LIMIT));
    this.future.set(future.slice(1));
    this.room.set(future[0]);
    this.dropStaleSelection();
  }

  // --- Selection ---

  select(sel: Selection | null): void {
    this.selection.set(sel);
  }

  private dropStaleSelection(): void {
    const sel = this.selection();
    if (sel?.kind === 'furniture' && sel.ids) {
      const doc = this.room();
      const ids = sel.ids.filter((id) => doc.furniture.some((f) => f.id === id));
      if (ids.length !== sel.ids.length) this.selectBoxes(ids, sel.id);
      return;
    }
    if (sel && !selectionExists(this.room(), sel)) this.selection.set(null);
  }

  /** Selects the boxes `ids` (none: nothing); `primary` stays the panel's box when it is among them. */
  private selectBoxes(ids: readonly string[], primary?: string): void {
    if (!ids.length) {
      this.selection.set(null);
      return;
    }
    const id = primary && ids.includes(primary) ? primary : ids[ids.length - 1];
    this.selection.set(ids.length === 1 ? { kind: 'furniture', id } : { kind: 'furniture', id, ids: [...ids] });
  }

  /** The selected boxes (all of a group), or none. */
  selectedFurniture(): readonly string[] {
    const sel = this.selection();
    return sel?.kind === 'furniture' ? selectedIds(sel) : [];
  }

  /** Shift+click: adds a box to the selected group or takes it out (it then becomes the panel's box). */
  toggleFurniture(id: string): void {
    const ids = this.selectedFurniture();
    if (!ids.length) return this.selectBoxes([id]);
    if (ids.includes(id)) this.selectBoxes(ids.filter((x) => x !== id), this.selection()?.id);
    else this.selectBoxes([...ids, id], id);
  }

  setPasteTarget(target: { x: number; z: number; standOn?: number } | null): void {
    this.pasteTarget = target;
  }

  // --- Clipboard (furniture) ---

  /** Copies the selected boxes. Returns false when no box is selected. */
  copySelection(): boolean {
    const clip = copyFurniture(this.room(), this.selectedFurniture());
    if (!clip) return false;
    this.clipboard.set(clip);
    return true;
  }

  cutSelection(): void {
    if (this.readOnly() || this.gestureStart || !this.copySelection()) return;
    this.deleteSelectedObject();
  }

  /**
   * Pastes the copied boxes as one undo step and selects them: centred under the pointer (on the box top there,
   * if any) or, with the pointer outside the view, where they were copied from (nudged off the originals).
   */
  paste(): void {
    const clip = this.clipboard();
    if (!clip || this.readOnly() || this.gestureStart) return;
    const doc = this.room();
    const target = this.pasteTarget;
    let at = target ?? clip.centre;
    if (target) {
      // Snap the first box's centre, so a snapped layout stays on the grid.
      const first = clip.boxes[0].box;
      const step = doc.snapStep;
      at = { x: snap(at.x + first.x, step) - first.x, z: snap(at.z + first.z, step) - first.z };
    }
    const result = pasteFurniture(doc, clip, at, target?.standOn);
    this.commit(doc, result.doc);
    this.placement.set(null);
    this.selectBoxes(result.ids);
  }

  // --- Higher-level actions ---

  sliceSelectedWall(): void {
    const sel = this.selection();
    if (sel?.kind !== 'wall' || this.readOnly()) return;
    const result = sliceWall(this.room(), sel.id);
    if (isRejection(result)) {
      this.toast.show(result.reason, 'error');
      return;
    }
    this.commit(this.room(), result.doc);
    this.sliceLinks.update((l) => [...l, result.link]);
    this.selection.set({ kind: 'wall', id: result.newWallId });
  }

  /** Splits the selected wall at the grid point nearest `p` (spec §3.7 "Split here"). */
  splitSelectedWallAt(p: P2): void {
    const sel = this.selection();
    if (sel?.kind !== 'wall' || this.readOnly() || this.gestureStart) return;
    const result = splitWallAt(this.room(), sel.id, p);
    if (isRejection(result)) {
      this.toast.show(result.reason, 'error');
      return;
    }
    this.commit(this.room(), result.doc);
    this.sliceLinks.update((l) => [...l, result.link]);
    this.selection.set({ kind: 'wall', id: result.newWallId });
  }

  /** Moves a corner to typed coordinates (Corner panel). */
  setCornerPosition(vertexId: string, p: P2): void {
    this.apply((doc) => {
      const moved = moveCorner(doc, vertexId, p);
      const settled = isRejection(moved) ? moved : settleRoom(moved);
      return isRejection(settled) ? settled : prunePanels(settled);
    });
    this.dropStaleSelection();
  }

  /** Merges the selected wall with a neighbour (spec §3.9); the surviving wall is selected. */
  mergeSelectedWall(side: MergeSide): void {
    const sel = this.selection();
    if (sel?.kind !== 'wall' || this.readOnly() || this.gestureStart) return;
    const result = mergeWall(this.room(), sel.id, side);
    if (isRejection(result)) {
      this.toast.show(result.reason, 'error');
      return;
    }
    this.commit(this.room(), result.doc);
    this.sliceLinks.update((l) => dropLinks(l, result.removedWallId));
    this.selection.set({ kind: 'wall', id: result.keptWallId });
  }

  /** Deletes the selected corner; the longer wall survives and is selected (spec §3.7). */
  deleteSelectedCorner(): void {
    const sel = this.selection();
    if (sel?.kind !== 'corner' || this.readOnly() || this.gestureStart) return;
    const result = deleteCorner(this.room(), sel.id);
    if (isRejection(result)) {
      this.toast.show(result.reason, 'error');
      return;
    }
    this.commit(this.room(), result.doc);
    this.sliceLinks.update((l) => dropLinks(l, result.removedWallId));
    this.selection.set({ kind: 'wall', id: result.keptWallId });
  }

  // --- Floor and ceiling panels ---

  private selectedPanel(): Selection | null {
    const sel = this.selection();
    return (sel?.kind === 'floor' || sel?.kind === 'ceiling') && !this.readOnly() && !this.gestureStart ? sel : null;
  }

  /** Slices the selected floor/ceiling panel in two across its longer side; the new half is selected. */
  sliceSelectedPanel(): void {
    const sel = this.selectedPanel();
    if (!sel) return;
    const result = slicePanel(this.room(), sel.id);
    if (isRejection(result)) {
      this.toast.show(result.reason, 'error');
      return;
    }
    this.commit(this.room(), result.doc);
    this.selection.set({ kind: sel.kind, id: result.newPanelId });
  }

  /** Splits the selected panel through the grid point nearest `p` (Alt+click). */
  splitSelectedPanelAt(p: P2): void {
    const sel = this.selectedPanel();
    if (!sel) return;
    const result = splitPanelAt(this.room(), sel.id, p);
    if (isRejection(result)) {
      this.toast.show(result.reason, 'error');
      return;
    }
    this.commit(this.room(), result.doc);
    this.selection.set({ kind: sel.kind, id: result.newPanelId });
  }

  setSelectedPanelHeight(y: number): void {
    const sel = this.selectedPanel();
    if (sel) this.apply((doc) => setPanelHeight(doc, sel.id, y));
  }

  setSelectedPanelTilt(edgeIndex: number, deg: number): void {
    const sel = this.selectedPanel();
    if (sel) this.apply((doc) => setPanelTilt(doc, sel.id, edgeIndex, deg));
  }

  /** Merges the selected panel with its sibling; the merged panel is selected. */
  mergeSelectedPanel(): void {
    const sel = this.selectedPanel();
    const split = sel && parentSplit(this.room(), sel.id);
    if (!sel || !split) return;
    const result = mergePanels(this.room(), split.id);
    if (isRejection(result)) {
      this.toast.show(result.reason, 'error');
      return;
    }
    this.commit(this.room(), result.doc);
    this.selection.set({ kind: sel.kind, id: result.panelId });
  }

  /** Merges the two panels on either side of the selected seam; the merged panel is selected. */
  mergeSelectedSeam(): void {
    const sel = this.selection();
    if (sel?.kind !== 'seam' || this.readOnly() || this.gestureStart) return;
    const tree = panelTreeOf(this.room(), sel.id);
    const result = mergePanels(this.room(), sel.id);
    if (isRejection(result)) {
      this.toast.show(result.reason, 'error');
      return;
    }
    this.commit(this.room(), result.doc);
    this.selection.set(tree ? { kind: tree, id: result.panelId } : null);
  }

  deleteSelectedObject(): void {
    const sel = this.selection();
    if (sel?.kind === 'window') {
      const wall = findWindow(this.room(), sel.id)?.wall;
      if (wall && this.apply(doc => deleteWindow(doc, sel.id))) this.select({ kind: 'wall', id: wall.id });
      return;
    }
    if (sel?.kind === 'furniture') {
      if (this.apply((doc) => deleteFurnitureGroup(doc, selectedIds(sel)))) this.selection.set(null);
      return;
    }
    if (sel?.kind !== 'source' && sel?.kind !== 'receiver') return;
    if (this.apply((doc) => deleteObject(doc, sel.id))) this.selection.set(null);
  }

  /** Turns the selected box around its centre, or a group around the centre of its plan (R / Shift+R). */
  rotateSelectedFurniture(deltaDeg: number): void {
    const ids = this.selectedFurniture();
    if (!ids.length || this.gestureStart) return;
    this.apply((doc) => rotateFurnitureGroup(doc, ids, deltaDeg));
  }

  /**
   * Drops a new source, receiver or furniture box at a floor position (placement mode, spec §4.4).
   * Sources and receivers placed over a box stand on its top.
   */
  placeObject(kind: PlacementKind, x: number, z: number, standOn?: number): void {
    if (this.readOnly()) return;
    const doc = this.room();
    const ground = standOn ?? standingY(doc, x, z);
    const result =
      kind === 'furniture'
        ? placeFurniture(doc, x, z, this.placementModel(), standOn)
        : kind === 'source'
          ? addSource(doc, { x, y: ground + DEFAULT_SOURCE_HEIGHT, z })
          : addReceiver(doc, { x, y: ground + DEFAULT_RECEIVER_HEIGHT, z });
    this.commit(doc, result.doc);
    this.placement.set(null);
    this.selection.set({ kind, id: result.id });
  }
}
