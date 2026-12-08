import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  EdgesGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  Path,
  Shape,
  ShapeGeometry,
  Vector2,
  Vector3,
} from 'three';
import { RoomDoc, allVertices, allWalls, bounds, boundsCentre, leaves } from '../../editor/room-model';
import { EPS } from '../../editor/room-model/grid';
import { PickKind } from './picking';

/** Walls are extruded this far outward so their inner faces lie on the acoustic surface. */
export const WALL_THICKNESS = 0.1;
const CUTAWAY_HEIGHT = 0.3;
const CUTAWAY_OPACITY = 0.25;
const CUTAWAY_THRESHOLD = 0.2;
const CORNER_RADIUS = 0.09;
const CORNER_HEIGHT = 0.05;
const CORNER_COLOUR = new Color(0xe2e8f0);

export const ACCENT = new Color(0x38bdf8);
const ISSUE = new Color(0xef4444);

export interface SurfaceStyle {
  selectedId: string | null;
  hoverId: string | null;
  issueIds: ReadonlySet<string>;
  showCeiling: boolean;
  /** Fade the room (results mode). */
  faded: boolean;
  /** Show corner handles (edit mode, editable). */
  showCorners: boolean;
}

interface WallEntry {
  mesh: Mesh<BoxGeometry, MeshStandardMaterial>;
  outline: LineSegments;
  normal: Vector3;
  height: number;
  /** Outer walls are cut away when they face the camera; column walls stay solid. */
  cutaway: boolean;
}

/** Renders walls, floor and ceiling from a RoomDoc (spec §4.2). */
export class RoomLayer {
  readonly group = new Group();
  private walls = new Map<string, WallEntry>();
  private floor: Mesh<ShapeGeometry, MeshStandardMaterial> | null = null;
  private ceiling: Mesh<ShapeGeometry, MeshStandardMaterial> | null = null;
  private corners = new Map<string, Mesh<CylinderGeometry, MeshStandardMaterial>>();
  private surfaceOutlines = new Map<string, LineSegments>();
  private centre = new Vector3();
  private style: SurfaceStyle | null = null;
  private lastCamera = new Vector3(0, 10, 10);

  constructor() {
    this.group.name = 'room';
  }

  /** Rebuilds all meshes; cheap with this few walls. */
  build(doc: RoomDoc, colour: (materialId: string) => string): void {
    this.clear();
    const h = doc.height;
    const b = bounds(doc.vertices);
    const c = boundsCentre(b);
    this.centre.set(c.x, h / 2, c.z);

    for (const { wall, segment: seg, length: len, normal: n, ref } of allWalls(doc)) {
      if (len < EPS) continue; // zero-length connector mid-drag
      const geom = new BoxGeometry(len, h, WALL_THICKNESS);
      const mat = new MeshStandardMaterial({ color: colour(wall.materialId), roughness: 0.85 });
      const mesh = new Mesh(geom, mat);
      mesh.position.set(
        (seg.a.x + seg.b.x) / 2 + (n.x * WALL_THICKNESS) / 2,
        h / 2,
        (seg.a.z + seg.b.z) / 2 + (n.z * WALL_THICKNESS) / 2,
      );
      // The box's length runs along local +X; rotating by θ about Y maps it to (cos θ, 0, −sin θ).
      mesh.rotation.y = Math.atan2(-(seg.b.z - seg.a.z), seg.b.x - seg.a.x);
      mesh.userData = { id: wall.id, kind: 'wall' satisfies PickKind, normal: n };
      const outline = new LineSegments(new EdgesGeometry(geom), new LineBasicMaterial({ color: ACCENT }));
      outline.visible = false;
      outline.raycast = () => undefined;
      mesh.add(outline);
      this.group.add(mesh);
      this.walls.set(wall.id, { mesh, outline, normal: new Vector3(n.x, 0, n.z), height: h, cutaway: ref.loop === 0 });
    }

    const shape = new Shape(doc.vertices.map((v) => new Vector2(v.x, -v.z)));
    shape.holes = doc.holes.map((l) => new Path(l.vertices.map((v) => new Vector2(v.x, -v.z))));
    const floorGeom = new ShapeGeometry(shape);
    floorGeom.rotateX(-Math.PI / 2);
    this.floor = this.surface(floorGeom, leaves(doc.floor)[0].id, 'floor', colour(leaves(doc.floor)[0].materialId), 0);
    const ceilGeom = new ShapeGeometry(shape);
    ceilGeom.rotateX(-Math.PI / 2);
    this.ceiling = this.surface(ceilGeom, leaves(doc.ceiling)[0].id, 'ceiling', colour(leaves(doc.ceiling)[0].materialId), h);

    // Corner handles at floor level (spec §3.7); one shared geometry per build.
    const cornerGeom = new CylinderGeometry(CORNER_RADIUS, CORNER_RADIUS, CORNER_HEIGHT, 20);
    for (const v of allVertices(doc)) {
      const mesh = new Mesh(cornerGeom, new MeshStandardMaterial({ color: CORNER_COLOUR, roughness: 0.5 }));
      mesh.position.set(v.x, CORNER_HEIGHT / 2 + 0.005, v.z);
      mesh.userData = { id: v.id, kind: 'corner' satisfies PickKind };
      mesh.renderOrder = 2;
      this.group.add(mesh);
      this.corners.set(v.id, mesh);
    }

    if (this.style) this.applyStyle(this.style);
    this.updateCutaway(this.lastCamera);
  }

  private surface(
    geom: ShapeGeometry,
    id: string,
    kind: PickKind,
    colour: string,
    y: number,
  ): Mesh<ShapeGeometry, MeshStandardMaterial> {
    const mesh = new Mesh(
      geom,
      new MeshStandardMaterial({
        color: colour,
        roughness: 0.9,
        side: DoubleSide,
      }),
    );
    mesh.position.y = y;
    mesh.userData = { id, kind };
    const outline = new LineSegments(new EdgesGeometry(geom), new LineBasicMaterial({ color: ACCENT }));
    outline.visible = false;
    outline.raycast = () => undefined;
    mesh.add(outline);
    this.surfaceOutlines.set(id, outline);
    this.group.add(mesh);
    return mesh;
  }

  applyStyle(style: SurfaceStyle): void {
    this.style = style;
    const tint = (mat: MeshStandardMaterial, id: string) => {
      if (style.issueIds.has(id)) mat.emissive.copy(ISSUE).multiplyScalar(0.6);
      else if (id === style.selectedId) mat.emissive.copy(ACCENT).multiplyScalar(0.35);
      else if (id === style.hoverId) mat.emissive.copy(ACCENT).multiplyScalar(0.15);
      else mat.emissive.setRGB(0, 0, 0);
    };
    for (const [id, w] of this.walls) {
      tint(w.mesh.material, id);
      w.outline.visible = id === style.selectedId;
    }
    if (this.floor) {
      tint(this.floor.material, this.floor.userData['id']);
      this.floor.material.transparent = style.faded;
      this.floor.material.opacity = style.faded ? 0.5 : 1;
    }
    if (this.ceiling) {
      const id = this.ceiling.userData['id'];
      tint(this.ceiling.material, id);
      this.ceiling.visible = style.showCeiling || id === style.selectedId;
      this.ceiling.material.transparent = true;
      this.ceiling.material.opacity = 0.35;
      this.ceiling.material.depthWrite = false;
    }
    for (const [id, o] of this.surfaceOutlines) o.visible = id === style.selectedId;
    for (const [id, c] of this.corners) {
      c.visible = style.showCorners;
      c.material.color.copy(id === style.selectedId || id === style.hoverId ? ACCENT : CORNER_COLOUR);
      if (style.issueIds.has(id)) c.material.color.copy(ISSUE);
    }
    this.updateCutaway(this.lastCamera);
  }

  /** Cuts walls between the camera and the room down to a low, translucent strip (spec §4.2). */
  updateCutaway(cameraPos: Vector3): void {
    this.lastCamera.copy(cameraPos);
    const dir = cameraPos.clone().sub(this.centre).normalize();
    const faded = this.style?.faded ?? false;
    for (const [id, w] of this.walls) {
      const cut = w.cutaway && w.normal.dot(dir) > CUTAWAY_THRESHOLD && id !== this.style?.selectedId;
      const scale = cut ? CUTAWAY_HEIGHT / w.height : 1;
      w.mesh.scale.y = scale;
      w.mesh.position.y = (w.height * scale) / 2;
      const opacity = cut ? CUTAWAY_OPACITY : faded ? 0.5 : 1;
      w.mesh.material.transparent = opacity < 1;
      w.mesh.material.opacity = opacity;
      w.mesh.material.depthWrite = opacity === 1;
    }
  }

  pickables(): Object3D[] {
    const list: Object3D[] = [...[...this.corners.values()].filter((c) => c.visible)];
    list.push(...[...this.walls.values()].map((w) => w.mesh));
    if (this.floor) list.push(this.floor);
    if (this.ceiling?.visible) list.push(this.ceiling);
    return list;
  }

  private clear(): void {
    const disposed = new Set<unknown>();
    for (const child of [...this.group.children]) {
      child.traverse((o) => {
        const m = o as Partial<Mesh>;
        if (m.geometry && !disposed.has(m.geometry)) {
          disposed.add(m.geometry);
          m.geometry.dispose();
        }
        const mat = m.material;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else mat?.dispose();
      });
      this.group.remove(child);
    }
    this.walls.clear();
    this.corners.clear();
    this.surfaceOutlines.clear();
    this.floor = null;
    this.ceiling = null;
  }
}
