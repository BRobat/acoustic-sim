import {
  BufferGeometry,
  DoubleSide,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  ShaderMaterial,
  Vector2,
} from 'three';
import type { Opening } from '../../editor/room-model';

// Clip one polygon against a centred rectangle. Signed shoelace areas also work
// when a concave outline crosses a clipping edge multiple times.
function areaIn(ring: Vector2[], centre: Vector2, half: Vector2) {
  let points = ring;
  for (const axis of ['x', 'y'] as const)
    for (const sign of [-1, 1]) {
      const dist = (p: Vector2) => half[axis] - sign * (p[axis] - centre[axis]);
      const next: Vector2[] = [];
      points.forEach((a, i) => {
        const b = points[(i + 1) % points.length],
          da = dist(a),
          db = dist(b);
        if (da >= 0) next.push(a);
        if (Math.sign(da) * Math.sign(db) < 0) next.push(a.clone().lerp(b, da / (da - db)));
      });
      points = next;
    }
  return (
    Math.abs(points.reduce((sum, p, i) => sum + p.cross(points[(i + 1) % points.length]), 0)) / 2
  );
}

export function coverageBounds(rings: Vector2[][], area: number) {
  const lo = new Vector2(Infinity, Infinity),
    hi = new Vector2(-Infinity, -Infinity);
  for (const p of rings[0]) {
    lo.min(p);
    hi.max(p);
  }
  const centre = lo.clone().lerp(hi, 0.5),
    extent = hi.sub(lo).multiplyScalar(0.5);
  let a = 0,
    b = 1;
  for (let i = 0; i < 24; i++) {
    const m = (a + b) / 2,
      half = extent.clone().multiplyScalar(m);
    const covered = rings.reduce((sum, r, j) => sum + (j ? -1 : 1) * areaIn(r, centre, half), 0);
    if (covered < area) a = m;
    else b = m;
  }
  return { centre, half: extent.multiplyScalar(b) };
}

// Reuse the triangulated host surface so edges, steps and columns stay clipped.
// The wall overlay sits behind the opaque door and window meshes.
export function treatmentMesh(
  geometry: BufferGeometry,
  rings: Vector2[][],
  area: number,
  wall: boolean,
) {
  const { centre, half } = coverageBounds(rings, area);
  const shader = new ShaderMaterial({
    side: DoubleSide,
    uniforms: { centre: { value: centre }, halfSize: { value: half }, wall: { value: wall } },
    vertexShader: `uniform bool wall; varying vec2 coord;
    void main(){coord=wall?position.xy:position.xz;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `varying vec2 coord;uniform vec2 centre,halfSize;uniform bool wall;
    void main(){
     vec2 p=coord-centre;
     vec2 edge=halfSize-abs(p);
     float d=min(edge.x,edge.y);
     if(d<0.)discard;
     float grain=fract(sin(dot(floor(coord*220.),vec2(12.9898,78.233)))*43758.5453);
     vec3 col;
     if(wall){
       vec2 grid=(p+halfSize)/(2.*halfSize)*max(vec2(1.),round(2.*halfSize/vec2(.65,1.2)));
       vec2 seam=min(fract(grid),1.-fract(grid))/max(fwidth(grid),vec2(.0001));
       col=mix(vec3(.015,.055,.06),vec3(.07,.34,.33),smoothstep(.15,1.5,min(seam.x,seam.y)));
       col*=.94+.06*cos(floor(grid.x)*4.);
     }else{
       col=vec3(.56,.19,.085);
       if(d<.025||abs(d-.11)<.012||abs(d-.16)<.007)col=vec3(.98,.73,.43);
       else if(d<.1)col=vec3(.27,.064,.035);
       else {
        vec2 tile=abs(fract(p/vec2(.34,.48))-.5);
        col+=vec3(.12,.07,.04)*(1.-smoothstep(.01,.04,abs(tile.x+tile.y-.38)));
       }
     }
     gl_FragColor=vec4(col*(.92+.16*grain),1.);
     #include <colorspace_fragment>
    }`,
  });
  const mesh = new Mesh(geometry, shader);
  mesh.raycast = () => undefined;
  return mesh;
}

export function drape(o: Opening, area: number, y0: number, inward: number) {
  const width = Math.min(o.width, area / o.height);
  const folds = Math.max(2, Math.round(width / 0.14));
  const geometry = new PlaneGeometry(width, o.height, folds * 10, 1);
  const pos = geometry.getAttribute('position');
  for (let i = 0; i < pos.count; i++)
    pos.setZ(i, 0.033 * Math.cos((pos.getX(i) / width) * folds * 2 * Math.PI));
  geometry.computeVertexNormals();
  const mesh = new Mesh(
    geometry,
    new MeshStandardMaterial({ color: 0x366979, side: DoubleSide, roughness: 1 }),
  );
  mesh.position.set(o.offset + o.width / 2, o.sill - y0 + o.height / 2, inward * 0.062);
  mesh.raycast = () => undefined;
  return mesh;
}
