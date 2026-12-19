import { Plane, Quaternion, Vector3 } from 'three';
import {
  RoomDoc,
  Vec3,
  WallDragStart,
  CutLine,
  allVertices,
  beginWallDrag,
  ceilingY,
  cutDistance,
  endWallDrag,
  floorY,
  hingeEdgeIndex,
  isRejection,
  isSplit,
  leafHeightAt,
  moveSeam,
  nodes,
  panelEdges,
  setPanelHeight,
  setPanelTilt,
  moveCorner,
  moveFurnitureGroup,
  findWindow, updateWindow, wallInfo, WallWindow,
  furnitureExtent,
  selectedIds,
  standingY,
  moveObject,
  moveWall,
  snap,
  updateSource,
} from '../../editor/room-model';
import { PickHit, Picker } from './picking';
import type { SceneManager } from './scene-manager';
import type { EditorPort } from './scene-types';

const CLICK_TOLERANCE_PX = 5;
const UP = new Vector3(0, 1, 0);

interface WallDrag {
  kind: 'wall';
  pointerId: number;
  wallId: string;
  original: RoomDoc;
  start: WallDragStart | null;
  plane: Plane;
  startHit: Vector3;
  normal: Vector3;
  applied: number;
}

interface ObjectDrag {
  kind: 'object';
  pointerId: number;
  id: string;
  original: RoomDoc;
  startPos: Vec3;
  alt: boolean;
  plane: Plane;
  offset: Vector3;
  moved: boolean;
}

interface CornerDrag {
  kind: 'corner';
  pointerId: number;
  id: string;
  original: RoomDoc;
  /** Handle centre minus the floor-plane hit, so the corner doesn't jump to the pointer. */
  offset: Vector3;
  moved: boolean;
}

/** Dragging the selected floor/ceiling panel up and down, or (Shift) tilting it around an edge. */
interface PanelDrag {
  kind: 'panel';
  pointerId: number;
  id: string;
  original: RoomDoc;
  plane: Plane;
  startHit: Vector3;
  /** The panel's height under the pointer when the drag started. */
  startHeight: number;
  tilt: { edgeIndex: number; hingeY: number; distance: number } | null;
  moved: boolean;
}

/** Dragging the selected seam across itself. */
interface SeamDrag {
  kind: 'seam';
  pointerId: number;
  id: string;
  original: RoomDoc;
  plane: Plane;
  startHit: Vector3;
  normal: Vector3;
  moved: boolean;
}

/** Dragging the selected boxes (all of a group) across the floor, or (Alt) up and down. */
interface FurnitureDrag {
  kind: 'furniture';
  pointerId: number;
  /** The box under the pointer: its centre snaps to the grid, the others keep their offsets. */
  id: string;
  ids: readonly string[];
  /** The document the current move is measured from (the drag start, or where Alt was last pressed or released). */
  original: RoomDoc;
  alt: boolean;
  plane: Plane;
  /** Plan: box centre minus the plane hit, so the box doesn't jump to the pointer. Alt: the hit where it started. */
  offset: Vector3;
  moved: boolean;
}

interface PendingClick {
  kind: 'click';
  x: number;
  y: number;
  hit: PickHit | null;
}

interface WindowDrag {
  kind: 'window';
  pointerId: number;
  item: WallWindow;
  original: RoomDoc;
  plane: Plane;
  start: Vector3;
  along: Vector3;
  moved: boolean;
}

type State = WindowDrag | { kind: 'idle' } | WallDrag | ObjectDrag | CornerDrag | PanelDrag | SeamDrag | FurnitureDrag | PendingClick;

const MAX_DRAG_TILT_DEG = 60;

/**
 * Pointer handling for the viewport (spec §4.3–4.4): select, wall drag along the normal,
 * object drag on the floor (Alt = height), placement, and the cardioid aim gizmo.
 */
export class SceneInteraction {
  private state: State = { kind: 'idle' };
  private readonly picker = new Picker();
  private readonly hit = new Vector3();
  private gizmoStart: RoomDoc | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly scene: SceneManager,
    private readonly editor: EditorPort,
  ) {
    // Capture phase: runs before OrbitControls' own listener on the same element.
    canvas.addEventListener('pointerdown', this.onDown, { capture: true });
    canvas.addEventListener('pointermove', this.onMove);
    canvas.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('pointercancel', this.onCancel);
    canvas.addEventListener('pointerleave', this.onLeave);
    this.setupGizmo();
  }

  dispose(): void {
    this.canvas.removeEventListener('pointerdown', this.onDown, { capture: true });
    this.canvas.removeEventListener('pointermove', this.onMove);
    this.canvas.removeEventListener('pointerup', this.onUp);
    this.canvas.removeEventListener('pointercancel', this.onCancel);
    this.canvas.removeEventListener('pointerleave', this.onLeave);
  }

  get dragging(): boolean {
    const k = this.state.kind;
    return k === 'window' || k === 'wall' || k === 'object' || k === 'corner' || k === 'panel' || k === 'seam' || k === 'furniture';
  }

  /** Esc during a drag: put everything back. */
  cancel(): void {
    if (this.dragging) {
      this.editor.cancelGesture();
      this.endDrag();
    }
  }

  private pickAt(e: PointerEvent): PickHit | null {
    this.picker.setFromEvent(e, this.canvas, this.scene.camera);
    return this.picker.pick([...this.scene.objectsLayer.pickables(), ...this.scene.roomLayer.pickables()]);
  }

  private pickReceiver(e: PointerEvent): PickHit | null {
    this.picker.setFromEvent(e, this.canvas, this.scene.camera);
    const hit = this.picker.pick(this.scene.objectsLayer.pickables());
    return hit?.kind === 'receiver' ? hit : null;
  }

  private rayPlane(e: PointerEvent, plane: Plane): Vector3 | null {
    this.picker.setFromEvent(e, this.canvas, this.scene.camera);
    return this.picker.raycaster.ray.intersectPlane(plane, this.hit);
  }

  private readonly onDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    if (this.editor.mode() === 'results') {
      // Clicking a receiver opens its plots; anything else closes them.
      const hit = this.pickReceiver(e);
      this.state = { kind: 'click', x: e.clientX, y: e.clientY, hit };
      return;
    }
    if (this.editor.mode() !== 'edit') return;
    if (this.scene.gizmo?.object && this.scene.gizmo.axis !== null) return; // gizmo handles it

    const editable = !this.editor.readOnly();
    const placement = this.editor.placement();
    if (placement && editable) {
      const p = this.standPoint(e);
      if (p) {
        const step = this.editor.room().snapStep;
        this.editor.placeObject(placement, snap(p.x, step), snap(p.z, step), p.standOn);
      }
      e.stopImmediatePropagation();
      return;
    }

    const hit = this.pickAt(e);
    const sel = this.editor.selection();
    if (!editable) {
      this.state = { kind: 'click', x: e.clientX, y: e.clientY, hit };
      return;
    }
    const panel = hit?.kind === 'floor' || hit?.kind === 'ceiling';
    if (hit && sel && hit.id === sel.id && (hit.kind === 'wall' || panel) && e.altKey) {
      // Alt+click on the selected wall or panel: split it here (spec §3.7).
      const p = hit.intersection.point;
      if (panel) this.editor.splitSelectedPanelAt({ x: p.x, z: p.z });
      else this.editor.splitSelectedWallAt({ x: p.x, z: p.z });
      e.stopImmediatePropagation();
      return;
    } else if (hit && sel && hit.id === sel.id && panel) {
      this.startPanelDrag(e, hit, e.shiftKey);
    } else if (hit && sel && hit.id === sel.id && hit.kind === 'seam') {
      this.startSeamDrag(e, hit);
    } else if (hit?.kind === 'window' && hit.id === sel?.id) {
      const original = this.editor.room();
      const { item, wall } = findWindow(original, hit.id)!;
      const { normal } = wallInfo(original, wall.id)!;
      const start = hit.intersection.point.clone();
      const plane = new Plane().setFromNormalAndCoplanarPoint(new Vector3(normal.x, 0, normal.z), start);
      this.editor.beginGesture();
      this.state = { kind: 'window', pointerId: e.pointerId, item, original, plane, start,
        along: new Vector3(-normal.z, 0, normal.x), moved: false };
    } else if (hit?.kind === 'corner') {
      // Corners drag straight away; a click without movement selects the corner.
      this.startCornerDrag(e, hit.id);
    } else if (hit && sel && hit.id === sel.id && hit.kind === 'wall') {
      this.startWallDrag(e, hit);
    } else if (hit && sel && hit.id === sel.id && (hit.kind === 'source' || hit.kind === 'receiver')) {
      this.startObjectDrag(e, hit.id);
    } else if (hit?.kind === 'furniture' && sel?.kind === 'furniture' && selectedIds(sel).includes(hit.id) && !e.shiftKey) {
      // Dragging any box of the selection moves the whole group.
      this.startFurnitureDrag(e, hit.id, selectedIds(sel), e.altKey);
    } else {
      this.state = { kind: 'click', x: e.clientX, y: e.clientY, hit };
      return;
    }
    e.stopImmediatePropagation();
    this.canvas.setPointerCapture(e.pointerId);
    if (this.scene.controls) this.scene.controls.enabled = false;
  };

  private startWallDrag(e: PointerEvent, hit: PickHit): void {
    const n = hit.intersection.object.userData['normal'] as { x: number; z: number };
    const point = hit.intersection.point.clone();
    this.editor.beginGesture();
    this.state = {
      kind: 'wall',
      pointerId: e.pointerId,
      wallId: hit.id,
      original: this.editor.room(),
      start: null,
      plane: new Plane(UP, -point.y),
      startHit: point,
      normal: new Vector3(n.x, 0, n.z),
      applied: 0,
    };
  }

  /**
   * Where the pointer meets the floor panels or a box (or the plane y = 0 when it misses them all). `standOn` is
   * the height of the box top under that point, when there is one, so things placed there stand on it.
   */
  private standPoint(e: PointerEvent): { x: number; z: number; standOn?: number } | null {
    this.picker.setFromEvent(e, this.canvas, this.scene.camera);
    const targets = [...this.scene.roomLayer.floorMeshes(), ...this.scene.roomLayer.furnitureGroups()];
    const hit = this.picker.raycaster.intersectObjects(targets, true)[0];
    const p = hit ? hit.point.clone() : this.rayPlane(e, new Plane(UP, 0));
    if (!p) return null;
    const doc = this.editor.room();
    // The highest surface at or just below the hit: the box top it landed on, or the floor.
    const y = standingY(doc, p.x, p.z, p.y + 1e-3);
    return y > floorY(doc, p.x, p.z) + 1e-6 ? { x: p.x, z: p.z, standOn: y } : { x: p.x, z: p.z };
  }

  /** A vertical plane through `p` facing the camera, for dragging things up and down. */
  private verticalPlane(p: Vector3): Plane {
    const n = this.scene.camera.getWorldDirection(new Vector3()).setY(0);
    if (n.lengthSq() < 1e-6) n.set(0, 0, 1);
    return new Plane().setFromNormalAndCoplanarPoint(n.normalize(), p);
  }

  private startPanelDrag(e: PointerEvent, hit: PickHit, tilt: boolean): void {
    const doc = this.editor.room();
    const point = hit.intersection.point.clone();
    const startHeight = leafHeightAt(doc, hit.id, { x: point.x, z: point.z });
    if (startHeight === null) return;
    let tiltInfo: PanelDrag['tilt'] = null;
    if (tilt) {
      const edges = panelEdges(doc, hit.id);
      let edgeIndex = hingeEdgeIndex(doc, hit.id);
      if (edgeIndex < 0) {
        // A flat panel hinges on the edge farthest from where it was grabbed.
        const far = (c: CutLine) => Math.abs(cutDistance(c, point.x, point.z));
        edgeIndex = edges.reduce((best, ed, i) => (far(ed.line) > far(edges[best].line) ? i : best), 0);
      }
      const edge = edges[edgeIndex];
      if (!edge) return;
      const mid = { x: (edge.line.ax + edge.line.bx) / 2, z: (edge.line.az + edge.line.bz) / 2 };
      const distance = Math.abs(cutDistance(edge.line, point.x, point.z));
      if (distance < doc.snapStep) return; // grabbed right on the hinge: nothing to lift
      tiltInfo = { edgeIndex, hingeY: leafHeightAt(doc, hit.id, mid) ?? startHeight, distance };
    }
    this.editor.beginGesture();
    this.state = {
      kind: 'panel',
      pointerId: e.pointerId,
      id: hit.id,
      original: doc,
      plane: this.verticalPlane(point),
      startHit: point,
      startHeight,
      tilt: tiltInfo,
      moved: false,
    };
  }

  private movePanelDrag(e: PointerEvent, s: PanelDrag): void {
    const p = this.rayPlane(e, s.plane);
    if (!p) return;
    const dy = p.y - s.startHit.y;
    let next: RoomDoc | ReturnType<typeof setPanelHeight>;
    if (s.tilt) {
      const rise = s.startHeight + dy - s.tilt.hingeY;
      const deg = Math.round((Math.atan2(rise, s.tilt.distance) * 180) / Math.PI);
      next = setPanelTilt(s.original, s.id, s.tilt.edgeIndex, Math.max(-MAX_DRAG_TILT_DEG, Math.min(MAX_DRAG_TILT_DEG, deg)));
    } else {
      // The panel's own height (its hinge height when tilted) moves by the same amount.
      const leaf = nodes(s.original.floor).concat(nodes(s.original.ceiling)).find((n) => n.id === s.id);
      const base = leaf && !isSplit(leaf) && leaf.plane ? leaf.plane.y : s.startHeight;
      next = setPanelHeight(s.original, s.id, base + dy);
    }
    if (isRejection(next)) return;
    s.moved = next !== s.original;
    this.editor.preview(next);
  }

  private startSeamDrag(e: PointerEvent, hit: PickHit): void {
    const doc = this.editor.room();
    const split = [...nodes(doc.floor), ...nodes(doc.ceiling)].find((n) => n.id === hit.id);
    if (!split || !isSplit(split)) return;
    const c = split.cut;
    const len = Math.hypot(c.bx - c.ax, c.bz - c.az);
    const point = hit.intersection.point.clone();
    this.editor.beginGesture();
    this.state = {
      kind: 'seam',
      pointerId: e.pointerId,
      id: hit.id,
      original: doc,
      plane: new Plane(UP, -point.y),
      startHit: point,
      normal: new Vector3(-(c.bz - c.az) / len, 0, (c.bx - c.ax) / len),
      moved: false,
    };
  }

  private moveSeamDrag(e: PointerEvent, s: SeamDrag): void {
    const p = this.rayPlane(e, s.plane);
    if (!p) return;
    const next = moveSeam(s.original, s.id, p.sub(s.startHit).dot(s.normal));
    if (isRejection(next)) return;
    s.moved = next !== s.original;
    this.editor.preview(next);
  }

  private startCornerDrag(e: PointerEvent, id: string): void {
    const doc = this.editor.room();
    const v = allVertices(doc).find((x) => x.id === id);
    const hit = v && this.rayPlane(e, new Plane(UP, -floorY(doc, v.x, v.z)));
    if (!v || !hit) return;
    this.editor.beginGesture();
    this.state = {
      kind: 'corner',
      pointerId: e.pointerId,
      id,
      original: doc,
      offset: new Vector3(v.x - hit.x, 0, v.z - hit.z),
      moved: false,
    };
  }

  private moveCornerDrag(e: PointerEvent, s: CornerDrag): void {
    const v = allVertices(s.original).find((x) => x.id === s.id);
    const p = this.rayPlane(e, new Plane(UP, v ? -floorY(s.original, v.x, v.z) : 0));
    if (!p) return;
    const target = p.add(s.offset);
    // Invalid positions are skipped: the corner stays at the last valid one (spec §3.7).
    const next = moveCorner(s.original, s.id, { x: target.x, z: target.z });
    if (isRejection(next)) return;
    s.moved = next !== s.original;
    this.editor.preview(next);
  }

  private startFurnitureDrag(e: PointerEvent, id: string, ids: readonly string[], alt: boolean): void {
    const doc = this.editor.room();
    const drag = this.furniturePlane(e, doc, id, alt);
    if (!drag) return;
    this.editor.beginGesture();
    this.state = { kind: 'furniture', pointerId: e.pointerId, id, ids, original: doc, alt, moved: false, ...drag };
  }

  /** The plane a box drag runs in: its base (plan moves) or a vertical one through it facing the camera (Alt). */
  private furniturePlane(e: PointerEvent, doc: RoomDoc, id: string, alt: boolean): { plane: Plane; offset: Vector3 } | null {
    const box = doc.furniture.find((f) => f.id === id);
    if (!box) return null;
    const { base, bottom } = furnitureExtent(doc, box);
    const plane = alt ? this.verticalPlane(new Vector3(box.x, bottom, box.z)) : new Plane(UP, -base);
    const hit = this.rayPlane(e, plane);
    if (!hit) return null;
    return { plane, offset: alt ? hit.clone() : new Vector3(box.x - hit.x, 0, box.z - hit.z) };
  }

  private moveFurnitureDrag(e: PointerEvent, s: FurnitureDrag): void {
    if (e.altKey !== s.alt) {
      // Switching between plan and height moves: carry on from where the boxes are now.
      const now = this.editor.room();
      const drag = this.furniturePlane(e, now, s.id, e.altKey);
      if (!drag) return;
      Object.assign(s, { alt: e.altKey, original: now }, drag);
    }
    const p = this.rayPlane(e, s.plane);
    if (!p) return;
    const step = s.original.snapStep;
    const box = s.original.furniture.find((f) => f.id === s.id);
    if (!box) return;
    let next: RoomDoc | ReturnType<typeof moveFurnitureGroup>;
    if (s.alt) {
      // Up and down: whole snap steps, never below the floor.
      next = moveFurnitureGroup(s.original, s.ids, 0, 0, snap(p.y - s.offset.y, step));
    } else {
      const target = p.add(s.offset);
      next = moveFurnitureGroup(s.original, s.ids, snap(target.x, step) - box.x, snap(target.z, step) - box.z);
    }
    if (isRejection(next)) return;
    if (next !== s.original) s.moved = true;
    this.editor.preview(next);
  }

  private objectPosition(doc: RoomDoc, id: string): Vec3 | null {
    return (doc.sources.find((s) => s.id === id) ?? doc.receivers.find((r) => r.id === id))?.position ?? null;
  }

  private dragPlane(e: PointerEvent, pos: Vec3, alt: boolean): { plane: Plane; offset: Vector3 } {
    const p = new Vector3(pos.x, pos.y, pos.z);
    let plane: Plane;
    if (alt) {
      plane = this.verticalPlane(p);
    } else {
      plane = new Plane(UP, -pos.y);
    }
    const hit = this.rayPlane(e, plane);
    return { plane, offset: hit ? p.sub(hit) : new Vector3() };
  }

  private startObjectDrag(e: PointerEvent, id: string): void {
    const doc = this.editor.room();
    const pos = this.objectPosition(doc, id);
    if (!pos) return;
    this.editor.beginGesture();
    this.state = {
      kind: 'object',
      pointerId: e.pointerId,
      id,
      original: doc,
      startPos: pos,
      alt: e.altKey,
      moved: false,
      ...this.dragPlane(e, pos, e.altKey),
    };
  }

  private readonly onMove = (e: PointerEvent): void => {
    const s = this.state;
    if (s.kind === 'window') {
      const p = this.rayPlane(e, s.plane);
      if (!p) return;
      const delta = p.sub(s.start);
      const offset = s.item.offset + snap(delta.dot(s.along), s.original.snapStep);
      const sill = s.item.sill + snap(delta.y, s.original.snapStep);
      const next = updateWindow(s.original, s.item.id, { offset, sill });
      if (!isRejection(next)) {
        s.moved = offset !== s.item.offset || sill !== s.item.sill;
        this.editor.preview(next);
      }
      return;
    }
    if (s.kind === 'wall') return this.moveWallDrag(e, s);
    if (s.kind === 'object') return this.moveObjectDrag(e, s);
    if (s.kind === 'corner') return this.moveCornerDrag(e, s);
    if (s.kind === 'panel') return this.movePanelDrag(e, s);
    if (s.kind === 'seam') return this.moveSeamDrag(e, s);
    if (s.kind === 'furniture') return this.moveFurnitureDrag(e, s);
    if (e.buttons === 0) this.updateHover(e);
  };

  private moveWallDrag(e: PointerEvent, s: WallDrag): void {
    const p = this.rayPlane(e, s.plane);
    if (!p) return;
    const raw = p.clone().sub(s.startHit).dot(s.normal);
    if (!s.start) {
      // Connectors are only inserted once the wall actually moves.
      if (Math.abs(raw) < s.original.snapStep / 2) return;
      const start = beginWallDrag(s.original, s.wallId);
      if (isRejection(start)) return;
      s.start = start;
    }
    const r = moveWall(s.start.doc, s.wallId, raw);
    s.applied = r.appliedD;
    this.editor.preview(r.doc);
  }

  private moveObjectDrag(e: PointerEvent, s: ObjectDrag): void {
    if (e.altKey !== s.alt) {
      const current = this.objectPosition(this.editor.room(), s.id) ?? s.startPos;
      Object.assign(s, { alt: e.altKey }, this.dragPlane(e, current, e.altKey));
    }
    const p = this.rayPlane(e, s.plane);
    if (!p) return;
    const doc = this.editor.room();
    const step = doc.snapStep;
    const cur = this.objectPosition(doc, s.id) ?? s.startPos;
    const target = p.add(s.offset);
    const pos: Vec3 = s.alt
      ? {
          x: cur.x,
          y: Math.min(ceilingY(doc, cur.x, cur.z), Math.max(floorY(doc, cur.x, cur.z), snap(target.y, step))),
          z: cur.z,
        }
      : { x: snap(target.x, step), y: cur.y, z: snap(target.z, step) };
    if (pos.x === cur.x && pos.y === cur.y && pos.z === cur.z) return;
    const next = moveObject(s.original, s.id, pos);
    if (isRejection(next)) return;
    s.moved = pos.x !== s.startPos.x || pos.y !== s.startPos.y || pos.z !== s.startPos.z;
    this.editor.preview(next);
  }

  private readonly onUp = (e: PointerEvent): void => {
    const s = this.state;
    if (s.kind === 'wall') {
      if (!s.start || s.applied === 0) {
        this.editor.cancelGesture();
      } else {
        const end = endWallDrag(this.editor.room(), s.wallId, this.editor.sliceLinks());
        this.editor.endGesture(end.doc);
        this.editor.setSliceLinks(end.sliceLinks);
        this.editor.select({ kind: 'wall', id: end.wallId });
      }
      this.endDrag(e.pointerId);
    } else if (s.kind === 'object') {
      if (s.moved) this.editor.endGesture();
      else this.editor.cancelGesture();
      this.endDrag(e.pointerId);
    } else if (s.kind === 'panel' || s.kind === 'seam' || s.kind === 'window' || s.kind === 'furniture') {
      if (s.moved) this.editor.endGesture();
      else this.editor.cancelGesture();
      this.endDrag(e.pointerId);
    } else if (s.kind === 'corner') {
      if (s.moved) this.editor.endGesture();
      else this.editor.cancelGesture();
      this.editor.select({ kind: 'corner', id: s.id });
      this.endDrag(e.pointerId);
    } else if (s.kind === 'click') {
      this.state = { kind: 'idle' };
      if (Math.hypot(e.clientX - s.x, e.clientY - s.y) > CLICK_TOLERANCE_PX) return;
      const sel = this.editor.selection();
      if (e.shiftKey && s.hit?.kind === 'furniture' && sel?.kind === 'furniture' && this.editor.mode() === 'edit') {
        this.editor.toggleFurniture(s.hit.id); // Shift+click adds a box to the group or takes it out
        return;
      }
      this.editor.select(s.hit ? { kind: s.hit.kind, id: s.hit.id } : null);
    }
  };

  private readonly onCancel = (e: PointerEvent): void => {
    if (this.dragging) {
      this.editor.cancelGesture();
      this.endDrag(e.pointerId);
    }
    this.state = { kind: 'idle' };
  };

  private readonly onLeave = (): void => {
    this.editor.setPasteTarget(null);
    if (!this.dragging) this.scene.setHover(null);
    this.scene.setProbe(null);
  };

  private endDrag(pointerId?: number): void {
    if (pointerId !== undefined && this.canvas.hasPointerCapture(pointerId)) {
      this.canvas.releasePointerCapture(pointerId);
    }
    this.state = { kind: 'idle' };
    if (this.scene.controls) this.scene.controls.enabled = true;
  }

  private updateHover(e: PointerEvent): void {
    const mode = this.editor.mode();
    if (mode === 'results') {
      const hit = this.pickReceiver(e);
      this.scene.setHover(hit?.id ?? null);
      this.canvas.style.cursor = hit ? 'pointer' : '';
      this.picker.setFromEvent(e, this.canvas, this.scene.camera);
      const p = this.scene.probePoint(this.picker.raycaster);
      this.scene.setProbe(p && { x: p.x, z: p.z, px: e.offsetX, py: e.offsetY });
      return;
    }
    if (mode !== 'edit') {
      this.scene.setHover(null);
      this.canvas.style.cursor = '';
      return;
    }
    // Ctrl+V pastes under the pointer.
    this.editor.setPasteTarget(this.standPoint(e));
    if (this.editor.placement()) {
      this.scene.setHover(null);
      this.canvas.style.cursor = 'crosshair';
      return;
    }
    const hit = this.pickAt(e);
    this.scene.setHover(hit?.id ?? null);
    const selected = hit && !this.editor.readOnly() && selectedIds(this.editor.selection()).includes(hit.id);
    let cursor = '';
    if (hit?.kind === 'wall') {
      const n = hit.intersection.object.userData['normal'] as { x: number; z: number };
      cursor = selected ? (Math.abs(n.x) > Math.abs(n.z) ? 'ew-resize' : 'ns-resize') : 'pointer';
    } else if (hit?.kind === 'corner') {
      cursor = 'move';
    } else if (hit?.kind === 'floor' || hit?.kind === 'ceiling') {
      cursor = selected ? 'ns-resize' : 'pointer';
    } else if (hit?.kind === 'seam') {
      cursor = selected ? 'move' : 'pointer';
    } else if (hit?.kind === 'source' || hit?.kind === 'receiver' || hit?.kind === 'window' || hit?.kind === 'furniture') {
      cursor = selected ? 'move' : 'pointer';
    } else if (hit) {
      cursor = 'pointer';
    }
    this.canvas.style.cursor = cursor;
  }

  // --- Cardioid aim gizmo (TransformControls, rotate mode) ---

  private setupGizmo(): void {
    const gizmo = this.scene.gizmo;
    if (!gizmo) return;
    gizmo.addEventListener('mouseDown', () => {
      this.editor.beginGesture();
      this.gizmoStart = this.editor.room();
    });
    gizmo.addEventListener('objectChange', () => {
      const sel = this.editor.selection();
      const aim = gizmo.object;
      if (!this.gizmoStart || sel?.kind !== 'source' || !aim) return;
      const q = aim.getWorldQuaternion(new Quaternion());
      const v = new Vector3(1, 0, 0).applyQuaternion(q);
      const yawDeg = (Math.atan2(v.z, v.x) * 180) / Math.PI;
      const pitchDeg = (Math.asin(Math.max(-1, Math.min(1, v.y))) * 180) / Math.PI;
      const next = updateSource(this.gizmoStart, sel.id, { yawDeg, pitchDeg });
      if (!isRejection(next)) this.editor.preview(next);
    });
    gizmo.addEventListener('mouseUp', () => {
      this.gizmoStart = null;
      this.editor.endGesture();
    });
  }
}
