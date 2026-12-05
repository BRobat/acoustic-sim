import { AdditiveBlending, DataTexture, DoubleSide, Group, Mesh, NormalBlending, ShaderMaterial } from 'three';
import type { HeatLayer } from '../../../results/result-types';
import { GRID_VERTEX, cellTexture, cssColour, gridQuad, setSmooth, writeCells } from './textures';

/** Tinted layer (spec §8.2): colour = tint · t, alpha = 0.15 + 0.6 · t. */
const FRAGMENT = /* glsl */ `
  uniform sampler2D map;
  uniform vec2 size;
  uniform vec3 tint;
  uniform bool backing;
  varying vec2 vUv;
  void main() {
    ivec2 cell = clamp(ivec2(vUv * size), ivec2(0), ivec2(size) - 1);
    if (texelFetch(map, cell, 0).g < 0.5) discard;
    if (backing) {
      gl_FragColor = vec4(0.04, 0.06, 0.11, 0.85);
      return;
    }
    vec2 s = texture2D(map, vUv).rg;
    float t = clamp(s.r / max(s.g, 1e-3), 0.0, 1.0);
    gl_FragColor = vec4(tint * t, 0.15 + 0.6 * t);
  }
`;

/**
 * One additive plane per method, 1 mm apart. A dark backing sits underneath, so the
 * additive colours read the same over any floor material.
 */
export class HeatmapLayer {
  readonly group = new Group();
  private textures: DataTexture[] = [];

  update(
    layers: readonly HeatLayer[],
    range: { min: number; max: number } | null,
    colour: (m: HeatLayer['method']) => string,
    smooth: boolean,
  ): void {
    this.clear();
    if (!range) return;
    layers.forEach((l, i) => {
      const tex = cellTexture(l.grid.nx, l.grid.nz);
      writeCells(tex, l.values, (v) => (v - range.min) / (range.max - range.min));
      setSmooth(tex, smooth);
      this.textures.push(tex);
      if (i === 0) this.add(l, tex, l.grid.heightM - 0.001, '#000000', true, 1);
      this.add(l, tex, l.grid.heightM + i * 0.001, colour(l.method), false, 2 + i);
    });
  }

  private add(l: HeatLayer, tex: DataTexture, y: number, hex: string, backing: boolean, order: number): void {
    const material = new ShaderMaterial({
      vertexShader: GRID_VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        map: { value: tex },
        size: { value: [l.grid.nx, l.grid.nz] },
        tint: { value: cssColour(hex) },
        backing: { value: backing },
      },
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      blending: backing ? NormalBlending : AdditiveBlending,
    });
    const mesh = new Mesh(gridQuad(l.grid, y), material);
    mesh.renderOrder = order;
    this.group.add(mesh);
  }

  clear(): void {
    for (const m of this.group.children as Mesh<ReturnType<typeof gridQuad>, ShaderMaterial>[]) {
      m.geometry.dispose();
      m.material.dispose();
    }
    this.group.clear();
    for (const t of this.textures) t.dispose();
    this.textures = [];
  }
}
