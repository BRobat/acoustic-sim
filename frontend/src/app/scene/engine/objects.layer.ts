import {
  BufferGeometry,
  CanvasTexture,
  Color,
  ConeGeometry,
  Float32BufferAttribute,
  Group,
  LatheGeometry,
  Line,
  LineBasicMaterial,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  OctahedronGeometry,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  Vector2,
} from 'three';
import { Receiver, RoomDoc, Source, airFloorY, floorY } from '../../editor/room-model';
import { PickKind } from './picking';

const SOURCE_COLOUR = new Color(0xf59e0b);
const RECEIVER_COLOUR = new Color(0x22d3ee);
const ISSUE_COLOUR = new Color(0xef4444);
const ACCENT = new Color(0x38bdf8);
const BALLOON_SCALE = 0.6;

export interface ObjectStyle {
  selectedId: string | null;
  hoverId: string | null;
  issueIds: ReadonlySet<string>;
}

interface Entry {
  key: string;
  group: Group;
  body: Mesh<BufferGeometry, MeshStandardMaterial>;
  aim: Object3D | null;
  stem: Line<BufferGeometry, LineBasicMaterial>;
  kind: 'source' | 'receiver';
}

const deg = Math.PI / 180;

/** Sets an object's rotation from yaw (around +Y, from +X towards +Z) and pitch (up from XZ). */
export function setAim(o: Object3D, yawDeg: number, pitchDeg: number): void {
  // three.js rotates +X towards −Z for positive Y rotation, hence −yaw.
  o.rotation.set(0, -yawDeg * deg, pitchDeg * deg, 'YZX');
}

/** Cardioid r(θ) = ½(1 + cos θ) around +X, as a lathe surface. */
function cardioidGeometry(): LatheGeometry {
  const pts: Vector2[] = [];
  const steps = 48;
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI;
    const r = 0.5 * (1 + Math.cos(t));
    pts.push(new Vector2(r * Math.sin(t), r * Math.cos(t)));
  }
  const g = new LatheGeometry(pts, 48);
  g.rotateZ(-Math.PI / 2); // lathe axis +Y → +X
  return g;
}

function labelSprite(text: string): Sprite {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const font = 'bold 40px ui-sans-serif, system-ui, sans-serif';
  canvas.width = 512;
  canvas.height = 64;
  if (ctx) {
    ctx.font = font;
    const w = Math.min(512, ctx.measureText(text).width + 24);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.75)';
    ctx.beginPath();
    ctx.roundRect((512 - w) / 2, 4, w, 56, 12);
    ctx.fill();
    ctx.fillStyle = '#e2e8f0';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 256, 34);
  }
  const tex = new CanvasTexture(canvas);
  const sprite = new Sprite(new SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  sprite.scale.set(1.2, 0.15, 1);
  sprite.renderOrder = 10;
  sprite.raycast = () => undefined;
  return sprite;
}

/** Sources and receivers (spec §4.4). Reconciles by id so gizmo targets stay stable while editing. */
export class ObjectsLayer {
  readonly group = new Group();
  private entries = new Map<string, Entry>();
  private style: ObjectStyle | null = null;

  constructor() {
    this.group.name = 'objects';
  }

  update(doc: RoomDoc): void {
    const seen = new Set<string>();
    for (const s of doc.sources) this.upsert(doc, s, 'source', seen);
    for (const r of doc.receivers) this.upsert(doc, r, 'receiver', seen);
    for (const [id, e] of this.entries) {
      if (!seen.has(id)) {
        this.dispose(e.group);
        this.group.remove(e.group);
        this.entries.delete(id);
      }
    }
    if (this.style) this.applyStyle(this.style);
  }

  private upsert(doc: RoomDoc, o: Source | Receiver, kind: 'source' | 'receiver', seen: Set<string>): void {
    seen.add(o.id);
    const pattern = kind === 'source' ? (o as Source).pattern : '';
    const key = `${kind}|${pattern}|${o.name}`;
    let e = this.entries.get(o.id);
    if (e && e.key !== key) {
      this.dispose(e.group);
      this.group.remove(e.group);
      e = undefined;
    }
    if (!e) {
      e = this.create(o, kind, key);
      this.entries.set(o.id, e);
      this.group.add(e.group);
    }
    e.group.position.set(o.position.x, o.position.y, o.position.z);
    if (e.aim && kind === 'source') setAim(e.aim, (o as Source).yawDeg, (o as Source).pitchDeg);
    const pos = e.stem.geometry.getAttribute('position');
    // The stem drops to the floor under the object; it stops on a box top when the object is above one.
    const air = airFloorY(doc, o.position.x, o.position.z);
    const ground = air < o.position.y ? air : floorY(doc, o.position.x, o.position.z);
    pos.setY(0, ground - o.position.y);
    pos.needsUpdate = true;
    e.stem.geometry.computeBoundingSphere();
  }

  private create(o: Source | Receiver, kind: 'source' | 'receiver', key: string): Entry {
    const group = new Group();
    group.userData = { id: o.id, kind: kind satisfies PickKind };
    const colour = kind === 'source' ? SOURCE_COLOUR : RECEIVER_COLOUR;
    let body: Mesh<BufferGeometry, MeshStandardMaterial>;
    let aim: Object3D | null = null;

    if (kind === 'source' && (o as Source).pattern === 'Cardioid') {
      aim = new Group();
      body = new Mesh(new ConeGeometry(0.12, 0.3, 24), new MeshStandardMaterial({ color: colour }));
      body.geometry.rotateZ(-Math.PI / 2); // cone tip along +X (aim direction)
      const balloon = new Mesh(
        cardioidGeometry(),
        new MeshStandardMaterial({ color: colour, transparent: true, opacity: 0.18, depthWrite: false }),
      );
      balloon.scale.setScalar(BALLOON_SCALE);
      balloon.raycast = () => undefined;
      aim.add(body, balloon);
      group.add(aim);
    } else if (kind === 'source') {
      body = new Mesh(new SphereGeometry(0.14, 24, 16), new MeshStandardMaterial({ color: colour }));
      group.add(body);
    } else {
      body = new Mesh(new OctahedronGeometry(0.11), new MeshStandardMaterial({ color: colour, flatShading: true }));
      body.scale.y = 1.4;
      group.add(body);
    }
    const label = labelSprite(o.name);
    label.position.y = 0.32;
    group.add(label);

    const stemGeom = new BufferGeometry();
    stemGeom.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 0, 0, 0], 3));
    const stem = new Line(stemGeom, new LineBasicMaterial({ color: 0x64748b, transparent: true, opacity: 0.6 }));
    stem.raycast = () => undefined;
    group.add(stem);
    return { key, group, body, aim, stem, kind };
  }

  applyStyle(style: ObjectStyle): void {
    this.style = style;
    for (const [id, e] of this.entries) {
      const base = e.kind === 'source' ? SOURCE_COLOUR : RECEIVER_COLOUR;
      const bad = style.issueIds.has(id);
      e.body.material.color.copy(bad ? ISSUE_COLOUR : base);
      e.body.material.emissive
        .copy(id === style.selectedId ? ACCENT : id === style.hoverId ? base : new Color(0))
        .multiplyScalar(id === style.selectedId ? 0.6 : 0.3);
      e.stem.material.color.set(bad ? ISSUE_COLOUR : new Color(0x64748b));
    }
  }

  /** The aim group of a cardioid source (target for the rotate gizmo). */
  aimObject(id: string): Object3D | null {
    return this.entries.get(id)?.aim ?? null;
  }

  pickables(): Object3D[] {
    return [...this.entries.values()].map((e) => e.group);
  }

  private dispose(root: Object3D): void {
    root.traverse((o) => {
      const m = o as Partial<Mesh>;
      m.geometry?.dispose();
      const mat = m.material as (MeshStandardMaterial & SpriteMaterial) | undefined;
      mat?.map?.dispose();
      mat?.dispose();
    });
  }
}
