import { isSpeaker } from '../../editor/room-model/stereo';
import { PANEL } from '../../editor/room-model/wall-panels';
import {
  BoxGeometry,
  CanvasTexture,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  SphereGeometry,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { Furniture } from '../../editor/room-model/types';

const oak = 0xa46943,
  dark = 0x53392d,
  linen = 0xf5ebd6,
  sage = 0x768771,
  clay = 0xc86641;
function piece(
  g: Group,
  geo: BoxGeometry | CylinderGeometry | SphereGeometry,
  c: number,
  x: number,
  y: number,
  z: number,
) {
  const m = new Mesh(geo, new MeshStandardMaterial({ color: c, roughness: 0.88 }));
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  g.add(m);
  return m;
}
function block(
  g: Group,
  c: number,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  r = 0,
) {
  return piece(g, r ? new RoundedBoxGeometry(w, h, d, 3, r) : new BoxGeometry(w, h, d), c, x, y, z);
}
function plant(g: Group, x: number, y: number, z: number) {
  piece(g, new CylinderGeometry(0.12, 0.085, 0.19, 24), linen, x, y + 0.095, z);
  for (let i = 0; i < 11; i++) {
    const a = i * 2.4,
      r = 0.08 + 0.04 * Math.sin(i);
    const leaf = piece(
      g,
      new SphereGeometry(1, 10, 8),
      i % 2 ? 0x527049 : 0x839656,
      x + r * Math.cos(a),
      y + 0.27 + i * 0.009,
      z + r * Math.sin(a),
    );
    leaf.scale.set(0.045, 0.15, 0.035);
    leaf.rotation.z = -r * 7;
    leaf.rotation.y = -a;
    leaf.rotation.order = 'YXZ';
  }
}

/** Original presentation meshes. Furniture dimensions and the acoustic model remain independent. */
export function interiorModel(f: Furniture, base: number) {
  const g = new Group();
  g.position.set(f.x, base, f.z);
  g.rotation.y = (-f.yawDeg * Math.PI) / 180;
  if (isSpeaker(f)) {
    const cabinet = loudspeaker(false);
    cabinet.scale.set(f.width / 0.44, f.height / 1.2, f.depth / 0.42);
    g.add(cabinet);
    return g;
  }
  const box = block.bind(null, g);
  const chair = f.furnishingType === 'armchair';
  if (chair || f.furnishingType === 'sofa') {
    const w = chair ? 0.94 : 2.68,
      n = chair ? 1 : 3,
      c = chair ? sage : linen;
    const seat = (w - 0.28) / n;
    for (const x of [-1, 1])
      for (const z of [-1, 1]) box(dark, x * (w / 2 - 0.13), 0.085, z * 0.35, 0.065, 0.17, 0.065);
    box(c, 0, 0.235, 0, w, 0.22, 0.96, 0.08);
    box(c, 0, 0.54, -0.405, w, 0.63, 0.18, 0.07);
    for (const x of [-1, 1]) box(c, x * (w / 2 - 0.08), 0.46, 0.025, 0.16, 0.46, 0.91, 0.075);
    for (let i = 0; i < n; i++) {
      const x = (i - (n - 1) / 2) * seat;
      box(c, x, 0.4, 0.065, seat - 0.009, 0.19, 0.81, 0.078);
      box(c, x, 0.68, -0.255, seat - 0.009, 0.46, 0.22, 0.09).rotation.x = -0.14;
    }
    if (!chair)
      for (const side of [-1, 1]) {
        const pillow = box(
          side === 1 ? clay : sage,
          side * 0.95,
          0.68,
          -0.02,
          0.41,
          0.42,
          0.18,
          0.089,
        );
        pillow.rotation.set(-0.3, side * -0.24, side * 0.23);
      }
    g.scale.set(f.width / w, f.height / 0.92, f.depth / 0.98);
  } else if (f.furnishingType === 'bookshelf-full') {
    box(dark, 0, 1, -0.17, 1, 2, 0.03);
    for (const x of [-0.49, 0.49]) box(oak, x, 1, 0, 0.04, 2, 0.36);
    for (let i = 0; i <= 5; i++) {
      box(oak, 0, 0.03 + i * 0.39, 0, 1, 0.038, 0.36);
      if (i === 5) break;
      for (let j = 0; j < 7 + (i % 3); j++) {
        const h = 0.19 + 0.13 * Math.abs(Math.sin(j * 3.7 + i));
        box(
          [linen, sage, clay, 0x293f47, 0xd3a765][(i + j) % 5],
          (i % 2 ? -1 : 1) * (0.425 - j * 0.082),
          0.05 + i * 0.39 + h / 2,
          0.016,
          0.076,
          h,
          0.23,
        );
      }
    }
    g.scale.set(f.width / 1.02, f.height / 2, f.depth / 0.36);
  } else if (f.id === 'listening-console') {
    for (const x of [-0.8, 0.8])
      for (const z of [-0.16, 0.16]) box(dark, x, 0.06, z, 0.07, 0.12, 0.07);
    box(dark, 0, 0.305, 0, f.width, 0.39, f.depth, 0.018);
    box(oak, 0, 0.505, 0, f.width, 0.03, f.depth, 0.01);
    for (const x of [-0.65, 0.65]) box(oak, x, 0.3, 0.23, 0.635, 0.35, 0.025, 0.01);
    for (const y of [0.23, 0.37]) {
      box(0x282e31, 0, y, 0.19, 0.56, 0.11, 0.095, 0.01);
      box(0x83cfba, 0.19, y, 0.24, 0.065, 0.016, 0.009);
    }
  } else if (f.id === 'demo-table') {
    for (const x of [-0.44, 0.44])
      piece(g, new CylinderGeometry(0.22, 0.24, 0.34, 32), dark, x, 0.17, 0);
    box(oak, 0, 0.355, 0, 1.35, 0.07, 0.76, 0.034);
    box(0x293f47, -0.28, 0.417, 0.05, 0.38, 0.05, 0.27).rotation.y = 0.15;
    box(linen, -0.28, 0.46, 0.05, 0.33, 0.04, 0.24).rotation.y = -0.06;
    plant(g, 0.32, 0.39, 0);
    g.scale.set(f.width / 1.35, f.height / 0.39, f.depth / 0.76);
  } else return null;
  return g;
}

let boards: CanvasTexture | undefined;
export function oakTexture() {
  if (boards) return boards;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;
  let seed = 8;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  ctx.fillStyle = '#956946';
  ctx.fillRect(0, 0, 1024, 1024);
  for (let i = 0; i < 16; i++) {
    const offset = Math.floor(rand() * 512);
    for (let j = -1; j < 2; j++) {
      const x = offset + 512 * j,
        y = i * 64;
      ctx.fillStyle = 'hsl(32 45% ' + (66 + rand() * 12) + '%)';
      ctx.fillRect(x, y, 511, 63);
      for (let k = 0; k < 110; k++) {
        const v = y + rand() * 63;
        ctx.strokeStyle = rand() < 0.5 ? '#67381116' : '#fff7dd25';
        ctx.beginPath();
        ctx.moveTo(x, v);
        ctx.bezierCurveTo(x + 200, v + rand() * 8 - 4, x + 340, v + rand() * 8 - 4, x + 510, v);
        ctx.stroke();
      }
    }
  }
  boards = new CanvasTexture(canvas);
  boards.colorSpace = SRGBColorSpace;
  boards.wrapS = boards.wrapT = RepeatWrapping;
  boards.repeat.set(0.32, 0.32);
  boards.anisotropy = 4;
  return boards;
}

export function fabricPanels(centres: { x: number; y: number }[], inward: number) {
  const group = new Group();
  group.name = 'treatment';
  const geometry = new RoundedBoxGeometry(PANEL.width, PANEL.height, PANEL.depth, 3, 0.016);
  const colours = [0x617970, 0xb88967, 0x899981];
  centres.forEach(({ x, y }, i) => {
    const panel = new Mesh(geometry, new MeshStandardMaterial({ color: colours[i], roughness: 1 }));
    panel.position.set(x, y, (inward * PANEL.depth) / 2);
    panel.castShadow = panel.receiveShadow = true;
    panel.raycast = () => undefined;
    group.add(panel);
  });
  return group;
}

export function loudspeaker(active: boolean) {
  const g = new Group();
  const graphite = 0x262b30;
  block(g, graphite, 0, 0.025, 0, 0.44, 0.05, 0.4, 0.02);
  block(g, graphite, 0, 0.29, 0, 0.12, 0.54, 0.12);
  block(g, dark, 0, 0.86, 0, 0.37, 0.68, 0.35, 0.018);
  block(g, graphite, 0, 0.86, 0.177, 0.34, 0.65, 0.022, 0.01);
  for (const [y, r] of [
    [0.76, 0.126],
    [1, 0.062],
  ]) {
    for (const [scale, colour, z] of [
      [1, 0x15191b, 0.19],
      [0.85, 0xb7aa94, 0.202],
      [0.4, graphite, 0.213],
    ]) {
      piece(g, new CylinderGeometry(r * scale, r * scale, 0.019, 32), colour, 0, y, z).rotation.x =
        Math.PI / 2;
    }
  }
  if (active) piece(g, new CylinderGeometry(0.36, 0.36, 0.016, 48), 0x298d77, 0, 0.01, 0);
  return g;
}
