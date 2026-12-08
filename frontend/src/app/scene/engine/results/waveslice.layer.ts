import { DataTexture, DoubleSide, Group, Mesh, ShaderMaterial } from 'three';
import { waveFrameAt } from '../../../results/result-data';
import type { WaveData } from '../../../results/result-types';
import { FloorAt, GRID_VERTEX, cellTexture, cssColour, gridQuad, setSmooth, terrainGrid, writeCells } from './textures';

/** Diverging: positive pressure in the method colour, negative dark; alpha grows with |p|. */
const FRAGMENT = /* glsl */ `
  uniform sampler2D map;
  uniform vec3 tint;
  varying vec2 vUv;
  void main() {
    float p = clamp(texture2D(map, vUv).r, -1.0, 1.0);
    gl_FragColor = vec4(p > 0.0 ? tint : tint * 0.12, 0.9 * sqrt(abs(p)));
  }
`;

export class WaveSliceLayer {
  readonly group = new Group();
  private source: WaveData | null = null;
  private texture: DataTexture | null = null;
  private mesh: Mesh<ReturnType<typeof gridQuad>, ShaderMaterial> | null = null;
  private frame = new Float32Array(0);

  update(wave: WaveData | null, timeMs: number, colour: string, floorAt: FloorAt | null = null): void {
    if (wave !== this.source) this.build(wave, floorAt);
    if (!wave || !this.texture || !this.mesh) return;
    this.mesh.material.uniforms['tint'].value = cssColour(colour);
    const { nx, nz, frames, frameIntervalMs } = wave.anim;
    waveFrameAt(wave.data, wave.scale, nx * nz, frames, frameIntervalMs, timeMs, this.frame);
    // Clamped: a loud first pulse would overflow a half float.
    writeCells(this.texture, this.frame, (p) => Math.max(-1, Math.min(1, p / wave.reference)));
  }

  private build(wave: WaveData | null, floorAt: FloorAt | null): void {
    this.clear();
    this.source = wave;
    if (!wave) return;
    const { nx, nz, heightM } = wave.anim;
    this.frame = new Float32Array(nx * nz);
    this.texture = cellTexture(nx, nz);
    setSmooth(this.texture, true);
    const material = new ShaderMaterial({
      vertexShader: GRID_VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: { map: { value: this.texture }, tint: { value: cssColour('#ffffff') } },
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
    });
    this.mesh = new Mesh(floorAt ? terrainGrid(wave.anim, heightM, floorAt) : gridQuad(wave.anim, heightM), material);
    this.mesh.renderOrder = 2;
    this.group.add(this.mesh);
  }

  clear(): void {
    this.mesh?.geometry.dispose();
    this.mesh?.material.dispose();
    this.texture?.dispose();
    this.group.clear();
    this.mesh = null;
    this.texture = null;
    this.source = null;
  }
}
