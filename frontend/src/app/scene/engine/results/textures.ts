import {
  BufferGeometry,
  Color,
  DataTexture,
  DataUtils,
  Float32BufferAttribute,
  HalfFloatType,
  LinearFilter,
  NearestFilter,
  RGFormat,
} from 'three';

/** A horizontal quad over a cell grid at height `y`; uv (0,0) is the corner of cell [0, 0]. */
export function gridQuad(
  g: { originX: number; originZ: number; spacingM: number; nx: number; nz: number },
  y: number,
): BufferGeometry {
  const x0 = g.originX - g.spacingM / 2;
  const z0 = g.originZ - g.spacingM / 2;
  const x1 = x0 + g.nx * g.spacingM;
  const z1 = z0 + g.nz * g.spacingM;
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute([x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z1], 3));
  geo.setAttribute('uv', new Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  geo.setIndex([0, 2, 1, 0, 3, 2]);
  return geo;
}

/** The floor under a cell: given the cell centre, the floor height at any point of that cell. */
export type FloorAt = (cx: number, cz: number) => (x: number, z: number) => number;

/**
 * Like `gridQuad`, but each cell is its own quad at `height` above the floor under it, so the grid
 * follows steps and slopes. Corners use the floor panel under the cell centre: exact on slopes, and
 * steps stay sharp between cells.
 */
export function terrainGrid(
  g: { originX: number; originZ: number; spacingM: number; nx: number; nz: number },
  height: number,
  floorAt: FloorAt,
): BufferGeometry {
  const { nx, nz, spacingM: d } = g;
  const pos = new Float32Array(nx * nz * 12);
  const uv = new Float32Array(nx * nz * 8);
  const index: number[] = [];
  let k = 0;
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++, k++) {
      const cx = g.originX + i * d;
      const cz = g.originZ + j * d;
      const y = floorAt(cx, cz);
      const corners = [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ];
      corners.forEach(([u, v], c) => {
        const x = cx + (u - 0.5) * d;
        const z = cz + (v - 0.5) * d;
        pos.set([x, y(x, z) + height, z], (k * 4 + c) * 3);
        uv.set([(i + u) / nx, (j + v) / nz], (k * 4 + c) * 2);
      });
      const b = k * 4;
      index.push(b, b + 2, b + 1, b, b + 3, b + 2);
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  return geo;
}

/**
 * Two half-float channels: (value · valid, valid). Dividing after filtering gives smooth
 * interpolation that ignores missing cells. Half floats filter linearly without extensions.
 */
export function cellTexture(nx: number, nz: number): DataTexture {
  const tex = new DataTexture(new Uint16Array(nx * nz * 2), nx, nz, RGFormat, HalfFloatType);
  tex.minFilter = tex.magFilter = NearestFilter;
  return tex;
}

export function writeCells(tex: DataTexture, values: Float32Array, map: (v: number) => number): void {
  const out = tex.image.data as unknown as Uint16Array;
  const one = DataUtils.toHalfFloat(1);
  for (let i = 0; i < values.length; i++) {
    const ok = Number.isFinite(values[i]);
    out[i * 2] = ok ? DataUtils.toHalfFloat(map(values[i])) : 0;
    out[i * 2 + 1] = ok ? one : 0;
  }
  tex.needsUpdate = true;
}

export function setSmooth(tex: DataTexture, smooth: boolean): void {
  const filter = smooth ? LinearFilter : NearestFilter;
  if (tex.magFilter === filter) return;
  tex.minFilter = tex.magFilter = filter;
  tex.needsUpdate = true;
}

/** The colour as it appears in CSS; the result shaders write sRGB directly, so blends match the legend. */
export function cssColour(hex: string): Color {
  return new Color(hex).convertLinearToSRGB();
}

export const GRID_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
