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
