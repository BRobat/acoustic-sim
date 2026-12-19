import { DataTexture, DoubleSide, Group, Mesh, ShaderMaterial } from 'three';
import type { HeatLayer } from '../../../results/result-types';
import { HEAT_BASE, heatRamp, methodTint } from '../../../results/heat-scale';
import type { HeatmapView } from '../scene-types';
import { FloorAt, GRID_VERTEX, cellTexture, cssColour, gridQuad, setSmooth, terrainGrid, writeCells } from './textures';

const FRAGMENT = /* glsl */ `
  uniform sampler2D firstMap;
  uniform sampler2D secondMap;
  uniform vec3 stops[5];
  uniform vec3 base;
  uniform vec3 firstTint;
  uniform vec3 secondTint;
  uniform float opacity;
  uniform bool contours;
  uniform bool compare;
  varying vec2 vUv;

  // Interpolate valid neighbours only. Keep the centre cell's mask sharp.
  vec2 sampleField(sampler2D field) {
    ivec2 size = textureSize(field, 0);
    ivec2 cell = clamp(ivec2(vUv * vec2(size)), ivec2(0), size - 1);
    vec2 s = texture2D(field, vUv).rg;
    float valid = texelFetch(field, cell, 0).g;
    return vec2(valid * clamp(s.r / max(s.g, 1e-3), 0.0, 1.0), valid);
  }

  void main() {
    vec2 first = sampleField(firstMap);
    if (compare) {
      vec2 second = sampleField(secondMap);
      if (first.y + second.y < 0.5) discard;
      vec3 rgb = base + firstTint * first.x + secondTint * second.x;
      gl_FragColor = vec4(min(rgb, vec3(1.0)), opacity);
      return;
    }
    float level = first.x * 4.0;
    float pixel = max(fwidth(level), 1e-5);
    if (first.y < 0.5) discard;
    int i = min(int(level), 3);
    vec3 rgb = mix(stops[i], stops[i+1], level - float(i));
    if (contours) {
      float dist = abs(level - clamp(floor(level + 0.5), 1.0, 3.0));
      float line = 1.0 - smoothstep(0.0, min(0.25, pixel * 1.35), dist);
      rgb = mix(rgb, vec3(1.0), line * 0.68);
    }
    gl_FragColor = vec4(rgb, opacity);
  }
`;

/** Both methods of a run share a measurement grid. Composite once so opacity is independent of method count. */
export class HeatmapLayer {
  readonly group = new Group();
  private field: Mesh<ReturnType<typeof gridQuad>, ShaderMaterial> | null = null;
  private textures: DataTexture[] = [];
  private layers: readonly HeatLayer[] = [];
  private range: HeatmapView['range'] = null;

  update(view: HeatmapView, floorAt: FloorAt | null): void {
    const { layers, range, smooth, palette, opacity, contours } = view;
    if (!range || !layers.length) return this.clear();
    const [first, second] = layers;
    // Keep uploaded data and terrain geometry while adjusting the presentation.
    if (!this.field || range !== this.range || first !== this.layers[0] || second !== this.layers[1]) {
      this.clear();
      this.layers = layers;
      this.range = range;
      this.textures = layers.map(({ grid, values }) => {
        const tex = cellTexture(grid.nx, grid.nz);
        // Keep outliers finite in half-float storage. Clamp colours only after interpolation.
        writeCells(tex, values, v => Math.max(-65504, Math.min(65504, (v - range.min) / (range.max - range.min))));
        return tex;
      });
      const { grid } = first;
      const geom = floorAt ? terrainGrid(grid, grid.heightM, floorAt) : gridQuad(grid, grid.heightM);
      const material = new ShaderMaterial({
        vertexShader: GRID_VERTEX,
        fragmentShader: FRAGMENT,
        uniforms: {
          firstMap: { value: this.textures[0] },
          secondMap: { value: this.textures[1] ?? this.textures[0] },
          compare: { value: !!second },
          base: { value: cssColour(HEAT_BASE) },
          stops: { value: [] }, firstTint: { value: null }, secondTint: { value: null },
          opacity: { value: opacity }, contours: { value: false },
        },
        transparent: true, depthWrite: false, side: DoubleSide, forceSinglePass: true,
      });
      this.field = new Mesh(geom, material);
      this.field.renderOrder = 2;
      this.group.add(this.field);
    }
    for (const texture of this.textures) setSmooth(texture, smooth);
    const uniforms = this.field.material.uniforms;
    uniforms['stops'].value = heatRamp(first.method, palette).map(cssColour);
    uniforms['firstTint'].value = cssColour(methodTint(first.method, palette));
    uniforms['secondTint'].value = cssColour(methodTint((second ?? first).method, palette));
    uniforms['contours'].value = contours && smooth && !second;
    uniforms['opacity'].value = opacity;
  }

  clear(): void {
    this.field?.geometry.dispose();
    this.field?.material.dispose();
    this.field = null;
    this.group.clear();
    for (const t of this.textures) t.dispose();
    this.textures = [];
    this.layers = [];
    this.range = null;
  }
}
