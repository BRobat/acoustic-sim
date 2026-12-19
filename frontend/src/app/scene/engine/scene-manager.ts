import {
  Color,
  DirectionalLight,
  HemisphereLight,
  PerspectiveCamera,
  Plane,
  Raycaster,
  Scene,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { bounds, leafAt, leaves, panelY, selectedIds } from '../../editor/room-model';
import { SceneInteraction } from './interaction';
import { ObjectsLayer } from './objects.layer';
import { HeatmapLayer } from './results/heatmap.layer';
import { RaysLayer } from './results/rays.layer';
import type { FloorAt } from './results/textures';
import { WaveSliceLayer } from './results/waveslice.layer';
import { RoomLayer } from './room.layer';
import type { AnimationView, EditorPort, EditorView, HeatmapView, ProbePoint, SceneEvents } from './scene-types';

type Listener<T> = (value: T) => void;

/**
 * Owns everything three.js (spec §4.1): renderer, camera, controls, gizmo, layers, pointer
 * interaction and the render loop. Plain TypeScript: no Angular, no signals, no stores.
 * The Angular app talks to it only through `SceneService`.
 *
 * Renders on demand: `requestRender()` schedules one frame; frames keep coming only while
 * the orbit controls are still settling (damping).
 */
export class SceneManager {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(50, 1, 0.05, 500);
  readonly roomLayer = new RoomLayer();
  readonly objectsLayer = new ObjectsLayer();

  renderer: WebGLRenderer | null = null;
  controls: OrbitControls | null = null;
  gizmo: TransformControls | null = null;
  /** Height of the heatmap plane the pointer probe intersects. */
  probeHeight = 0;

  private heatView: HeatmapView | null = null;
  private readonly heatmap = new HeatmapLayer();
  private readonly wave = new WaveSliceLayer();
  private readonly rays = new RaysLayer();

  private interaction: SceneInteraction | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private frame = 0;

  private view: EditorView | null = null;
  private hover: string | null = null;
  private lastRoom: EditorView['room'] | null = null;
  private lastMaterials: unknown = null;
  private framed = false;

  private readonly listeners: { [K in keyof SceneEvents]: Set<Listener<SceneEvents[K]>> } = {
    hover: new Set(),
    probe: new Set(),
  };

  constructor() {
    this.scene.background = new Color(0xecebe6);
    this.scene.add(new HemisphereLight(0xffffff, 0xd4c4ae, 1.95));
    const sun = new DirectionalLight(0xffffff, 1.75);
    sun.position.set(6, 9, -3);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.normalBias = 0.014;
    sun.shadow.radius = 4;
    Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8 });
    sun.shadow.camera.updateProjectionMatrix();
    this.scene.add(sun);
    this.scene.add(
      this.roomLayer.group,
      this.objectsLayer.group,
      this.heatmap.group,
      this.wave.group,
      this.rays.group,
    );
    this.camera.position.set(3, 9, 12);
  }

  // --- Lifecycle ---

  attach(canvas: HTMLCanvasElement, port: EditorPort): void {
    this.detach();
    const renderer = new WebGLRenderer({ canvas, antialias: true });
    renderer.shadowMap.enabled = true;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer = renderer;

    const controls = new OrbitControls(this.camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.15;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.addEventListener('change', () => this.onCameraChange());
    this.controls = controls;

    const gizmo = new TransformControls(this.camera, canvas);
    gizmo.setMode('rotate');
    gizmo.setSpace('local');
    gizmo.showX = false; // roll around the aim axis is meaningless
    gizmo.setSize(0.8);
    gizmo.addEventListener('dragging-changed', (e) => {
      controls.enabled = !e.value;
    });
    gizmo.addEventListener('change', () => this.requestRender());
    this.scene.add(gizmo.getHelper());
    this.gizmo = gizmo;

    this.interaction = new SceneInteraction(canvas, this, port);

    const host = canvas.parentElement ?? canvas;
    this.resizeObserver = new ResizeObserver(([entry]) =>
      this.resize(entry.contentRect.width, entry.contentRect.height),
    );
    this.resizeObserver.observe(host);

    this.sync();
    this.requestRender();
  }

  detach(): void {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.interaction?.dispose();
    this.interaction = null;
    if (this.gizmo) {
      this.gizmo.detach();
      this.scene.remove(this.gizmo.getHelper());
      this.gizmo.dispose();
      this.gizmo = null;
    }
    this.controls?.dispose();
    this.controls = null;
    this.roomLayer.clear();
    this.renderer?.dispose();
    this.renderer = null;
    this.lastRoom = null;
    this.framed = false;
    this.setHover(null);
    this.setProbe(null);
  }

  // --- Events out ---

  on<K extends keyof SceneEvents>(event: K, listener: Listener<SceneEvents[K]>): () => void {
    this.listeners[event].add(listener);
    return () => this.listeners[event].delete(listener);
  }

  private emit<K extends keyof SceneEvents>(event: K, value: SceneEvents[K]): void {
    for (const l of this.listeners[event]) l(value);
  }

  // --- State in ---

  setEditorView(view: EditorView): void {
    this.view = view;
    this.sync();
  }

  setHeatmap(v: HeatmapView): void {
    const refreshRoom = this.heatView?.showFurniture !== v.showFurniture ||
      !!this.heatView?.layers.length !== !!v.layers.length || !!this.heatView?.range !== !!v.range;
    this.heatView = v;
    this.heatmap.update(v, this.floorAt());
    if (refreshRoom) this.applyStyles();
    this.probeHeight = v.probeHeight;
    this.requestRender();
  }

  setAnimation(v: AnimationView): void {
    this.wave.update(v.wave, v.timeMs, v.waveColour, this.floorAt());
    this.rays.update(v.rays, v.timeMs, v.rayColour, v.showPaths);
    this.requestRender();
  }

  clearResults(): void {
    this.heatView = null;
    this.heatmap.clear();
    this.wave.clear();
    this.rays.clear();
    this.requestRender();
  }

  // --- Commands ---

  /** Points the camera at the room from the front-right, above (the `F` shortcut). */
  frameRoom(): void {
    if (!this.view) return;
    const doc = this.view.room;
    const box = bounds(doc.vertices);
    const centre = new Vector3((box.minX + box.maxX) / 2, doc.height / 2, (box.minZ + box.maxZ) / 2);
    const size = Math.max(box.maxX - box.minX, box.maxZ - box.minZ, doc.height);
    const dist = (size / 2 / Math.tan((this.camera.fov * Math.PI) / 360)) * 1.6;
    const dir = new Vector3(0.62, 0.69, 1).normalize();
    this.camera.position.copy(centre).addScaledVector(dir, dist);
    this.camera.near = Math.max(0.01, dist / 200);
    this.camera.far = dist * 20;
    this.camera.updateProjectionMatrix();
    if (this.controls) {
      this.controls.target.copy(centre);
      this.controls.update();
    } else {
      this.camera.lookAt(centre);
    }
    this.onCameraChange();
  }

  /** Esc during a drag. Returns true if something was cancelled. */
  cancelDrag(): boolean {
    const dragging = this.interaction?.dragging ?? false;
    this.interaction?.cancel();
    return dragging;
  }

  requestRender(): void {
    if (!this.frame && this.renderer) this.frame = requestAnimationFrame(this.renderFrame);
  }

  /** The floor under result grids, or null for a flat floor at 0 (the plain quad is cheaper). */
  private floorAt(): FloorAt | null {
    const doc = this.view?.room;
    if (!doc || !leaves(doc.floor).some((l) => l.plane)) return null;
    return (cx, cz) => {
      const leaf = leafAt(doc.floor, cx, cz);
      return (x, z) => panelY(leaf, 0, x, z);
    };
  }

  /** Where a ray meets the heatmap (it follows the floor), or the plane at the probe height. */
  probePoint(ray: Raycaster): Vector3 | null {
    const hit = ray.intersectObject(this.heatmap.group, true)[0];
    if (hit) return hit.point.clone();
    return ray.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), -this.probeHeight), new Vector3());
  }

  // --- Used by SceneInteraction ---

  /** @internal */
  setHover(id: string | null): void {
    if (id === this.hover) return;
    this.hover = id;
    this.emit('hover', id);
    this.applyStyles();
  }

  /** @internal */
  setProbe(p: ProbePoint | null): void {
    this.emit('probe', p);
  }

  // --- Internals ---

  private resize(width: number, height: number): void {
    if (!this.renderer || width === 0 || height === 0) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.zoom = Math.min(1, this.camera.aspect);
    this.camera.updateProjectionMatrix();
    this.requestRender();
  }

  private onCameraChange(): void {
    this.roomLayer.updateCutaway(this.camera.position);
    this.requestRender();
  }

  private readonly renderFrame = (): void => {
    this.frame = 0;
    if (!this.renderer) return;
    // With damping, update() keeps reporting changes until the camera settles.
    const moving = this.controls?.update() ?? false;
    this.renderer.render(this.scene, this.camera);
    if (moving) this.requestRender();
  };

  /** Rebuilds what changed in the editor view, then restyles. */
  private sync(): void {
    const v = this.view;
    if (!v || !this.renderer) return;
    const doc = v.room;
    const last = this.lastRoom;
    if (doc !== last || v.materials !== this.lastMaterials) {
      if (!last || doc.walls !== last.walls || doc.vertices !== last.vertices || doc.holes !== last.holes || doc.height !== last.height ||
          doc.floor !== last.floor || doc.ceiling !== last.ceiling || doc.furniture !== last.furniture ||
          v.materials !== this.lastMaterials) {
        this.roomLayer.build(doc, v.materialColour);
      }
      this.objectsLayer.update(doc);
      this.lastRoom = doc;
      this.lastMaterials = v.materials;
    }
    if (!this.framed) {
      this.framed = true;
      this.frameRoom();
    }
    this.applyStyles();
  }

  private applyStyles(): void {
    const v = this.view;
    if (!v || !this.renderer) return;
    const sel = v.selection;
    const editable = v.mode === 'edit' && !v.readOnly;
    const style = { selectedId: sel?.id ?? null, hoverId: this.hover, issueIds: v.issueIds };
    this.roomLayer.applyStyle({
      ...style,
      selectedIds: new Set(sel?.kind === 'furniture' ? selectedIds(sel) : []),
      showCeiling: v.showCeiling,
      faded: v.mode === 'results',
      heatmap: v.mode === 'results' && !!this.heatView?.layers.length && !!this.heatView.range,
      showFurniture: this.heatView?.showFurniture ?? true,
      showCorners: editable,
    });
    this.roomLayer.updateCutaway(this.camera.position);
    this.objectsLayer.applyStyle(style);

    // Aim gizmo on the selected cardioid source while editing.
    const gizmo = this.gizmo;
    if (gizmo) {
      const aim = editable && sel?.kind === 'source' ? this.objectsLayer.aimObject(sel.id) : null;
      if (aim && gizmo.object !== aim) gizmo.attach(aim);
      else if (!aim && gizmo.object) gizmo.detach();
    }
    this.requestRender();
  }
}
