import { wallPanels } from '../../editor/room-model/wall-panels';
import {fabricPanels,interiorModel,oakTexture} from './interior';
import {BUILT_IN} from '../../core/api/built-in-materials';
import {furnitureExtent} from '../../editor/room-model/panel-layout';
import {drape,treatmentMesh} from './treatment';
import type {EditorView} from './scene-types';
import {
  BoxGeometry,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  EdgesGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  Line, LineDashedMaterial, SphereGeometry,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  Path,
  PlaneGeometry,
  Quaternion,
  Shape,
  ShapeGeometry,
  Vector2,
  Vector3,
} from 'three';
import {
  Opening,
  RoomDoc,
  ShapeSurface,
  Vec3,
  allVertices,
  allWalls,
  bounds,
  boundsCentre,
  floorY,
  panelTreeOf,
  roomShape,
  seamSegments,
} from '../../editor/room-model';
import { EPS } from '../../editor/room-model/grid';
import { PickKind } from './picking';

/** Walls are extruded this far outward so their inner faces lie on the acoustic surface. */
export const WALL_THICKNESS = 0.1;
const OPENING_FRAME = 0x334155;
const CUTAWAY_HEIGHT = 0.3;
const CUTAWAY_OPACITY = 0.25;
const CUTAWAY_THRESHOLD = 0.2;
const CORNER_RADIUS = 0.09;
const CORNER_HEIGHT = 0.05;
const CORNER_COLOUR = new Color(0xe2e8f0);
const SEAM_WIDTH = 0.12;
const SEAM_THICKNESS = 0.03;
const SEAM_COLOUR = new Color(0xfbbf24);
const CEILING_OPACITY = 0.35;

export const ACCENT = new Color(0x38bdf8);
const ISSUE = new Color(0xef4444);

export interface SurfaceStyle {
  selectedId: string | null;
  /** Every selected box (a group); includes `selectedId` when that is a box. */
  selectedIds?: ReadonlySet<string>;
  hoverId: string | null;
  issueIds: ReadonlySet<string>;
  showCeiling: boolean;
  /** Fade the room (results mode). */
  faded: boolean;
  /** Show corner handles (edit mode, editable). */
  showCorners: boolean;
}

interface WallEntry {
  mesh: Mesh<BufferGeometry, MeshStandardMaterial>;
  outline: LineSegments;
  normal: Vector3;
  height: number;
  /** Outer walls are cut away when they face the camera; column walls stay solid. */
  cutaway: boolean;
}

/** A floor or ceiling panel, or a riser (whose `id` is the panel it belongs to). */
interface PanelEntry {
  mesh: Mesh<BufferGeometry, MeshStandardMaterial>;
  id: string;
  tree: 'floor' | 'ceiling';
  outline: LineSegments | null;
}

/** A furniture box: its faces share one material; the outline shows when it is selected. */
interface FurnitureEntry {
  group: Group;
  material: MeshStandardMaterial;
  outline: LineSegments;
}

interface SeamEntry {
  mesh: Mesh<BoxGeometry, MeshStandardMaterial>;
  id: string;
  tree: 'floor' | 'ceiling';
}

/** Height of a point (x, z) on a non-vertical surface's plane. */
function planeY(s: ShapeSurface, x: number, z: number): number {
  const p = s.polygon[0];
  return p.y - (s.normal.x * (x - p.x) + s.normal.z * (z - p.z)) / s.normal.y;
}

/** A sloped or flat panel: triangulated in plan, then lifted onto its plane. */
function panelGeometry(s: ShapeSurface): BufferGeometry {
  const ring = (r: readonly Vec3[]) => r.map((p) => new Vector2(p.x, -p.z));
  const shape = new Shape(ring(s.polygon));
  shape.holes = s.holes.map((h) => new Path(ring(h)));
  const geom = new ShapeGeometry(shape);
  geom.rotateX(-Math.PI / 2);
  const pos = geom.getAttribute('position');
  for (let i = 0; i < pos.count; i++) pos.setY(i, planeY(s, pos.getX(i), pos.getZ(i)));
  geom.computeVertexNormals();
  return geom;
}

/** A convex vertical polygon (a riser) as a triangle fan. */
function fanGeometry(points: readonly Vec3[]): BufferGeometry {
  const v: number[] = [];
  for (let i = 1; i + 1 < points.length; i++) {
    for (const p of [points[0], points[i], points[i + 1]]) v.push(p.x, p.y, p.z);
  }
  const geom = new BufferGeometry();
  geom.setAttribute('position', new Float32BufferAttribute(v, 3));
  geom.computeVertexNormals();
  return geom;
}

/**
 * A vertical polygon (a box side, whose bottom follows the floor) triangulated in its own plane, so
 * steps in the floor don't need a convex outline.
 */
function verticalGeometry(points: readonly Vec3[]): BufferGeometry {
  const a = points[0];
  let far = points[0];
  for (const p of points) if (Math.hypot(p.x - a.x, p.z - a.z) > Math.hypot(far.x - a.x, far.z - a.z)) far = p;
  const len = Math.hypot(far.x - a.x, far.z - a.z) || 1;
  const ux = (far.x - a.x) / len;
  const uz = (far.z - a.z) / len;
  const geom = new ShapeGeometry(new Shape(points.map((p) => new Vector2((p.x - a.x) * ux + (p.z - a.z) * uz, p.y))));
  const pos = geom.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const s = pos.getX(i);
    const y = pos.getY(i);
    pos.setXYZ(i, a.x + ux * s, y, a.z + uz * s);
  }
  geom.computeVertexNormals();
  return geom;
}

/** Renders walls, floor and ceiling panels, risers, seams and furniture from a RoomDoc (spec §4.2). */
export class RoomLayer {
  readonly group = new Group();
  private showcase=false;
  private coverage=new Map<string,number>();
  private walls = new Map<string, WallEntry>();
  private panels: PanelEntry[] = [];
  private seams: SeamEntry[] = [];
  private furniture = new Map<string, FurnitureEntry>();
  private corners = new Map<string, Mesh<CylinderGeometry, MeshStandardMaterial>>();
  private doc: RoomDoc | null = null;
  private centre = new Vector3();
  private style: SurfaceStyle | null = null;
  private lastCamera = new Vector3(0, 10, 10);

  constructor() {
    this.group.name = 'room';
  }

  /** Rebuilds all meshes; cheap with this few surfaces. */
  build(doc: RoomDoc, colour: (materialId: string) => string, coverage:EditorView['coverage']=[],showcase=false,paths:EditorView['paths']=[]): void {
    this.showcase=showcase;
    this.clear();
    this.coverage=new Map(coverage.map(c=>[c.id,c.area]));
    this.doc = doc;
    if(paths.length){
      const point=new Mesh(new SphereGeometry(.065,20,16),new MeshStandardMaterial({color:0x148070}));
      point.position.copy(paths[0].seat);
      point.raycast=()=>undefined;
      this.group.add(point);
      for(const path of paths){
        const line=new Line(new BufferGeometry().setFromPoints([new Vector3().copy(path.source),point.position]),new LineDashedMaterial({
          color:path.blocked?0xb34b23:0x006d58,dashSize:.09,gapSize:.045
        }));
        line.computeLineDistances();
        line.raycast=()=>undefined;
        this.group.add(line);
      }
    }
    const shape = roomShape(doc);
    const c = boundsCentre(bounds(doc.vertices));
    this.centre.set(c.x, (shape.minY + shape.maxY) / 2, c.z);
    const byId = new Map(shape.surfaces.map((s) => [s.id, s]));

    for (const { wall, segment: seg, length: len, normal: n, ref } of allWalls(doc)) {
      const surface = byId.get(wall.id);
      if (len < EPS || !surface) continue; // zero-length connector mid-drag
      this.addWall(surface, seg.a, seg.b, n, ref.loop === 0, colour(wall.materialId), wall.openings ?? [], colour);
    }

    for (const s of shape.surfaces) {
      if (s.kind === 'wall' || s.kind === 'furniture') continue;
      const riser = s.riserOf !== undefined;
      const geom = riser ? fanGeometry(s.polygon) : panelGeometry(s);
      const mesh = new Mesh(geom, new MeshStandardMaterial({ color: colour(s.materialId), roughness: 0.9, side: DoubleSide }));
      if(this.showcase && s.kind==='floor'){
        mesh.receiveShadow=true;
        if(s.materialId===BUILT_IN.parquet){
          mesh.material.color.set(0xffffff);
          mesh.material.map=oakTexture();
        }
      }
      const id = s.riserOf ?? s.id;
      mesh.userData = { id, kind: s.kind satisfies PickKind };
      let outline: LineSegments | null = null;
      if (!riser) {
        outline = new LineSegments(new EdgesGeometry(geom), new LineBasicMaterial({ color: ACCENT }));
        outline.visible = false;
        outline.raycast = () => undefined;
        mesh.add(outline);
      }
      this.group.add(mesh);
      const area=this.coverage.get(s.id);
      if(area && s.kind==='floor'&&!riser){
        const rings=[s.polygon,...s.holes].map(r=>r.map(p=>new Vector2(p.x,p.z)));
        const rug=treatmentMesh(geom,rings,area*Math.abs(s.normal.y),false);
        rug.position.y=.012;
        mesh.add(rug);
      }
      this.panels.push({ mesh, id, tree: s.kind, outline });
    }

    for (const f of doc.furniture) this.addFurniture(f.id, shape.surfaces.filter((s) => s.boxOf === f.id), colour(f.materialId));

    for (const [tree, root] of [
      ['floor', doc.floor],
      ['ceiling', doc.ceiling],
    ] as const) {
      for (const seg of seamSegments(doc, root, tree === 'ceiling')) this.addSeam(seg.splitId, tree, seg.a, seg.b);
    }

    // Corner handles on the floor (spec §3.7); one shared geometry per build.
    const cornerGeom = new CylinderGeometry(CORNER_RADIUS, CORNER_RADIUS, CORNER_HEIGHT, 20);
    for (const v of allVertices(doc)) {
      const mesh = new Mesh(cornerGeom, new MeshStandardMaterial({ color: CORNER_COLOUR, roughness: 0.5 }));
      mesh.position.set(v.x, floorY(doc, v.x, v.z) + CORNER_HEIGHT / 2 + 0.005, v.z);
      mesh.userData = { id: v.id, kind: 'corner' satisfies PickKind };
      mesh.renderOrder = 2;
      this.group.add(mesh);
      this.corners.set(v.id, mesh);
    }

    if (this.style) this.applyStyle(this.style);
    this.updateCutaway(this.lastCamera);
  }

  /**
   * A wall as its polygon (bottom along the floor, top along the ceiling) extruded outward. Local
   * axes: x along the wall, y up from its lowest point, z across it; scaling y cuts it down.
   */
  private addWall(
    surface: ShapeSurface,
    a: { x: number; z: number },
    b: { x: number; z: number },
    n: { x: number; z: number },
    cutaway: boolean,
    colour: string,
    openings: readonly Opening[] = [],
    colourOf: (materialId: string) => string = () => colour,
  ): void {
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const along = new Vector3((b.x - a.x) / len, 0, (b.z - a.z) / len);
    const up = new Vector3(0, 1, 0);
    const across = new Vector3().crossVectors(along, up);
    const y0 = Math.min(...surface.polygon.map((p) => p.y));
    const height = Math.max(...surface.polygon.map((p) => p.y)) - y0;
    const outline2d = surface.polygon.map((p) => new Vector2((p.x - a.x) * along.x + (p.z - a.z) * along.z, p.y - y0));
    const geom = new ExtrudeGeometry(new Shape(outline2d), { depth: WALL_THICKNESS, bevelEnabled: false });
    // Extrusion runs along local +z; make it end up outside the room.
    const flipped = across.x * n.x + across.z * n.z < 0;
    if (flipped) geom.translate(0, 0, -WALL_THICKNESS);
    const mesh = new Mesh<BufferGeometry, MeshStandardMaterial>(geom, new MeshStandardMaterial({ color: colour, roughness: 0.85 }));
    // Windows and doors: thin panels just in front of the wall's room-side face (z = 0 in wall space), drawn in
    // their material's colour with a dark frame. They don't take picks: clicking one selects its wall.
    const inward = flipped ? 1 : -1;
    const area=this.coverage.get(surface.id);
    if(area && this.showcase && this.doc){
      mesh.receiveShadow=true;
      mesh.add(fabricPanels(wallPanels(this.doc,surface),inward));
    } else if(area){
      const holes=openings.map(o=>{
        const x=o.offset,y=o.sill-y0;
        return [new Vector2(x,y),new Vector2(x+o.width,y),new Vector2(x+o.width,y+o.height),new Vector2(x,y+o.height)];
      });
      const panels=treatmentMesh(new ShapeGeometry(new Shape(outline2d)),[outline2d,...holes],area,true);
      panels.position.z=inward*.006;
      panels.name='treatment';
      mesh.add(panels);
    }
    for (const o of openings) {
      const covered=this.coverage.get(o.id);
      if(covered){
        const curtain=drape(o,covered,y0,inward);
        curtain.name='treatment';
        mesh.add(curtain);
      }
      const panel = new Mesh(
        new PlaneGeometry(o.width, o.height),
        new MeshStandardMaterial({ color: colourOf(o.materialId), roughness: o.kind === 'window' ? 0.2 : 0.7, side: DoubleSide }),
      );
      panel.position.set(o.offset + o.width / 2, o.sill - y0 + o.height / 2, inward * 0.012);
      panel.raycast = () => undefined;
      const frame = new LineSegments(new EdgesGeometry(panel.geometry), new LineBasicMaterial({ color: OPENING_FRAME }));
      frame.raycast = () => undefined;
      panel.add(frame);
      if(this.showcase && o.kind==='window'){
        panel.material.color.set(0xd0e4e6);
        panel.material.emissive.set(0x86999c);
        const trim=new MeshStandardMaterial({color:0xfaf6ee});
        const bar=(x:number,y:number,w:number,h:number)=>{
          const part=new Mesh(new BoxGeometry(w,h,.055),trim);
          part.position.set(x,y,0);
          part.raycast=()=>undefined;
          panel.add(part);
        };
        for(const side of [-1,1]){
          bar(side*o.width/2,0,.06,o.height);
          bar(side*o.width/6,0,.035,o.height);
          bar(0,side*o.height/2,o.width+.08,.06);
        }
      }
      mesh.add(panel);
    }
    mesh.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(along, up, across));
    mesh.position.set(a.x, y0, a.z);
    mesh.userData = { id: surface.id, kind: 'wall' satisfies PickKind, normal: n };
    const outline = new LineSegments(new EdgesGeometry(geom), new LineBasicMaterial({ color: ACCENT }));
    outline.visible = false;
    outline.raycast = () => undefined;
    mesh.add(outline);
    this.group.add(mesh);
    this.walls.set(surface.id, { mesh, outline, normal: new Vector3(n.x, 0, n.z), height: Math.max(height, EPS), cutaway });
  }

  /** A box from its faces (sides, top, and the bottom of a floating box); the group carries the pick tag. */
  private addFurniture(id: string, faces: readonly ShapeSurface[], colour: string): void {
    if (!faces.length) return;
    const group = new Group();
    group.userData = { id, kind: 'furniture' satisfies PickKind };
    const material = new MeshStandardMaterial({ color: colour, roughness: 0.8, side: DoubleSide });
    const f=this.doc?.furniture.find(x=>x.id===id);
    const model=this.showcase&&this.doc&&f?interiorModel(f,furnitureExtent(this.doc,f).bottom):null;
    if(model) group.add(model);
    const edges: number[] = [];
    for (const s of faces) {
      if(!model){
        const geom = Math.abs(s.normal.y) > 0.5 ? fanGeometry(s.polygon) : verticalGeometry(s.polygon);
        group.add(new Mesh(geom, material));
      }
      for (let i = 0; i < s.polygon.length; i++) {
        const p = s.polygon[i];
        const q = s.polygon[(i + 1) % s.polygon.length];
        edges.push(p.x, p.y, p.z, q.x, q.y, q.z);
      }
    }
    const lines = new BufferGeometry();
    lines.setAttribute('position', new Float32BufferAttribute(edges, 3));
    const outline = new LineSegments(lines, new LineBasicMaterial({ color: ACCENT }));
    outline.visible = false;
    outline.raycast = () => undefined;
    group.add(outline);
    this.group.add(group);
    this.furniture.set(id, { group, material, outline });
  }

  /** A seam as a thin strip on the panels' surface, slightly into the room so it wins picks. */
  private addSeam(id: string, tree: 'floor' | 'ceiling', a: Vec3, b: Vec3): void {
    const d = new Vector3(b.x - a.x, b.y - a.y, b.z - a.z);
    const len = d.length();
    if (len < EPS) return;
    const mesh = new Mesh(
      new BoxGeometry(len, SEAM_THICKNESS, SEAM_WIDTH),
      new MeshStandardMaterial({ color: SEAM_COLOUR, roughness: 0.6 }),
    );
    mesh.quaternion.copy(new Quaternion().setFromUnitVectors(new Vector3(1, 0, 0), d.clone().normalize()));
    const lift = tree === 'floor' ? SEAM_THICKNESS : -SEAM_THICKNESS;
    mesh.position.set((a.x + b.x) / 2, (a.y + b.y) / 2 + lift, (a.z + b.z) / 2);
    mesh.userData = { id, kind: 'seam' satisfies PickKind };
    mesh.renderOrder = 1;
    this.group.add(mesh);
    this.seams.push({ mesh, id, tree });
  }

  applyStyle(style: SurfaceStyle): void {
    this.style = style;
    const tint = (mat: MeshStandardMaterial, id: string) => {
      if (style.issueIds.has(id)) mat.emissive.copy(ISSUE).multiplyScalar(0.6);
      else if (id === style.selectedId || style.selectedIds?.has(id)) mat.emissive.copy(ACCENT).multiplyScalar(0.35);
      else if (id === style.hoverId) mat.emissive.copy(ACCENT).multiplyScalar(0.15);
      else mat.emissive.setRGB(0, 0, 0);
    };
    for (const [id, w] of this.walls) {
      tint(w.mesh.material, id);
      w.outline.visible = id === style.selectedId;
    }

    // The tree the selection is in (a panel or a seam): its seams show, and a ceiling shows itself.
    const tree = this.doc && style.selectedId ? panelTreeOf(this.doc, style.selectedId) : null;
    const ceilingVisible = style.showCeiling || tree === 'ceiling';
    for (const p of this.panels) {
      tint(p.mesh.material, p.id);
      if (p.outline) p.outline.visible = p.id === style.selectedId;
      const mat = p.mesh.material;
      if (p.tree === 'ceiling') {
        p.mesh.visible = ceilingVisible;
        mat.transparent = true;
        mat.opacity = CEILING_OPACITY;
        mat.depthWrite = false;
      } else {
        mat.transparent = style.faded;
        mat.opacity = style.faded ? 0.5 : 1;
      }
    }
    for (const [id, f] of this.furniture) {
      tint(f.material, id);
      f.outline.visible = style.issueIds.has(id) || id === style.selectedId || !!style.selectedIds?.has(id);
      f.material.transparent = style.faded;
      f.material.opacity = style.faded ? 0.5 : 1;
    }
    for (const s of this.seams) {
      s.mesh.visible = !style.faded && s.tree === tree;
      s.mesh.material.color.copy(s.id === style.selectedId || s.id === style.hoverId ? ACCENT : SEAM_COLOUR);
    }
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
      for(const child of w.mesh.children)if(child.name==="treatment")child.visible=!cut;
      w.mesh.visible=!(this.showcase && cut && !this.style?.showCorners);
      w.mesh.scale.y = cut ? Math.min(1, CUTAWAY_HEIGHT / w.height) : 1;
      const opacity = cut ? CUTAWAY_OPACITY : faded ? 0.5 : 1;
      w.mesh.material.transparent = opacity < 1;
      w.mesh.material.opacity = opacity;
      w.mesh.material.depthWrite = opacity === 1;
    }
  }

  pickables(): Object3D[] {
    const list: Object3D[] = [...this.corners.values()].filter((c) => c.visible);
    list.push(...this.seams.filter((s) => s.mesh.visible).map((s) => s.mesh));
    list.push(...[...this.walls.values()].map((w) => w.mesh));
    list.push(...[...this.furniture.values()].map((f) => f.group));
    list.push(...this.panels.filter((p) => p.mesh.visible).map((p) => p.mesh));
    return list;
  }

  /** The floor meshes, for placing objects where the pointer meets the floor. */
  floorMeshes(): Object3D[] {
    return this.panels.filter((p) => p.tree === 'floor').map((p) => p.mesh);
  }

  /** The furniture boxes, for placing and pasting onto their tops. */
  furnitureGroups(): Object3D[] {
    return [...this.furniture.values()].map((f) => f.group);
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
    this.panels = [];
    this.seams = [];
    this.furniture.clear();
  }
}
