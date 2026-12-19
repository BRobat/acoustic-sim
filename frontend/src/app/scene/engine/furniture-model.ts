import {
  CylinderGeometry, DataTexture, DoubleSide, Group, LinearFilter, LinearMipmapLinearFilter, Mesh,
  MeshStandardMaterial, PlaneGeometry, RepeatWrapping,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { FurnitureModel } from '../../editor/room-model';

type Size = { width: number; height: number; depth: number };

// Seamless, deterministic surface variation. Each model owns its texture.
function finish(wood: boolean, w: number, h: number): DataTexture {
  const n = 128;
  const pixels = new Uint8Array(n * n * 4);
  let seed = 43;
  const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let y = 0; y < n; y++) {
    const grain = rand() * 35;
    for (let x = 0; x < n; x++) {
      const t = x * Math.PI * 2 / n;
      const shade = wood
        ? 238 - grain + 10 * Math.sin(y * Math.PI / 8 + Math.sin(t)) + rand() * 7
        : 204 + ((x + y) % 2) * 15 + rand() * 34;
      pixels.set([shade, shade, shade, 255], (y * n + x) * 4);
    }
  }
  const map = new DataTexture(pixels, n, n);
  map.wrapS = map.wrapT = RepeatWrapping;
  map.repeat.set(Math.max(1, w / (wood ? 1 : .35)), Math.max(1, h / .45));
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.generateMipmaps = map.needsUpdate = true;
  return map;
}

/** Local origin at bottom centre, facing +Z. All trim fits inside the acoustic bounds. */
export function buildModel(id: Exclude<FurnitureModel['id'], 'box'>, { width: w, height: h, depth: d }: Size) {
  const group = new Group();
  const materials = new Set<MeshStandardMaterial>();
  const map = finish(!['sofa', 'armchair', 'curtains', 'bed'].includes(id), w, h);
  function surface(color: number, textured = true, metalness = 0) {
    const mat = new MeshStandardMaterial({
      color, map: textured ? map : null, roughness: metalness ? .4 : .88, metalness,
    });
    return mat;
  }
  function part(mat: MeshStandardMaterial, x: number, y: number, z: number,
                width: number, height: number, depth: number, radius: number) {
    const geometry = new RoundedBoxGeometry(width, height, depth, radius > .025 ? 3 : 1,
      Math.min(radius, width * .45, height * .45, depth * .45));
    materials.add(mat);
    const mesh = new Mesh(geometry, mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  const dark = surface(0x443832, false, .35);
  if (id === 'sofa' || id === 'armchair') {
    const cloth = surface(id === 'armchair' ? 0x63786e : 0xaaa79a);
    const seat = surface(id === 'armchair' ? 0x85988c : 0xc9c5b8);
    const arm = Math.min(.155, w * .17);
    const foot = Math.min(.075, h * .1);
    const back = Math.min(.24, d * .32);
    const n = id === 'armchair' ? 1 : Math.min(12, Math.max(1, Math.round((w - 2 * arm) / .64)));
    const span = (w - 2 * arm) / n;
    const seam = Math.min(.009, span * .04);
    part(cloth, 0, (foot + .34 * h) / 2, 0, w, .34 * h - foot, d, .035);
    for (const sign of [-1, 1]) {
      for (const end of [-1, 1]) {
        part(dark, sign * .41 * w, foot / 2, end * .39 * d, Math.min(.07, w * .1), foot, Math.min(.07, d * .12), .006);
      }
      part(cloth, sign * (w - arm) / 2, .54 * h, 0, arm, .4 * h, d, .046);
    }
    part(cloth, 0, .59 * h, (back * .4 - d) / 2, w - 2 * arm, .5 * h, back * .4, .035);
    for (let i = 0; i < n; i++) {
      const x = (i + .5 - n / 2) * span;
      part(seat, x, .445 * h, back / 2, span - seam, .21 * h, d - back, .052);
      part(seat, x, .67 * h, -.5 * d + .7 * back, span - seam, .66 * h, .6 * back, .064);
    }
  } else if (id === 'drawers' || id === 'nightstand') {
    const oak = surface(0xc4986c);
    const trim = surface(0x946c4c);
    const plinth = Math.min(.08, h * .12);
    const top = Math.min(.03, h * .07);
    const face = Math.min(.024, d * .12);
    const pull = Math.min(.03, d * .15);
    const inside = h - plinth - top;
    const count = Math.min(12, Math.max(1, Math.round(inside / .2)));
    const step = inside / count;
    const gap = Math.min(.005, step * .05, w * .03);
    part(trim, 0, plinth / 2, -pull / 2, w * .91, plinth, d * .8, .004);
    part(oak, 0, h - top / 2, -pull / 2, w, top, d - pull, .004);
    part(trim, 0, plinth + inside / 2, -(face + pull) / 2, w, inside, d - face - pull, .003);
    for (let i = 0; i < count; i++) {
      const y = plinth + (i + .5) * step;
      part(oak, 0, y, d / 2 - pull - face / 2, w - 2 * gap, step - gap, face, .003);
      part(dark, 0, y + .14 * step, (d - pull) / 2, Math.min(.19, w * .38), Math.min(.015, step * .1), pull, .004);
    }
  } else if (id === 'curtains') {
    const fabric = surface(0xb7a58d);
    fabric.side = DoubleSide;
    const rail = Math.min(.035, h * .08, d * .6);
    part(dark, 0, h - rail / 2, 0, w, rail, rail, rail / 2);
    const folds = Math.min(160, Math.max(2, Math.round(w / .14)));
    const geometry = new PlaneGeometry(w, h - rail, folds * 12, 12);
    const pos = geometry.attributes['position'];
    for (let i = 0; i < pos.count; i++) {
      const v = geometry.attributes['uv'].getY(i);
      const phase = i % (folds * 12 + 1) * Math.PI / 6;
      pos.setZ(i, d * .5 * Math.sin(phase + .23 * v * Math.sin(phase / 2)) * (1 - .27 * v));
    }
    geometry.computeVertexNormals();
    materials.add(fabric);
    const sheet = new Mesh(geometry, fabric);
    sheet.position.y = (h - rail) / 2;
    sheet.castShadow = sheet.receiveShadow = true;
    group.add(sheet);
  } else {
    // Fractions of the footprint and height, with physical caps on edge radii and hardware.
    const block = (mat: MeshStandardMaterial, x: number, y: number, z: number,
                   width: number, height: number, depth: number, radius = .006) =>
      part(mat, x * w, y * h, z * d, width * w, height * h, depth * d, radius);
    function round(mat: MeshStandardMaterial, x: number, y: number, z: number,
                   width: number, height: number, depth: number, taper = 1) {
      materials.add(mat);
      const mesh = new Mesh(new CylinderGeometry(taper / 2, .5, 1, 32), mat);
      mesh.scale.set(w * width, h * height, d * depth);
      mesh.position.set(w * x, h * y, d * z);
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
    }
    const oak = surface(0xc89c70);
    const walnut = surface(0x896045);
    const ivory = surface(0xeee9df, false);
    const sage = surface(0x82968a, false);
    const black = surface(0x252a30, false, .18);
    const steel = surface(0xb9bec1, false, .3);
    const sides = [-1, 1];
    const legs = (height: number, mat: MeshStandardMaterial) => {
      const xSize = Math.min(.09, .055 / w);
      const zSize = Math.min(.09, .055 / d);
      for (const x of sides) for (const z of sides)
        block(mat, x * .415, height / 2, z * .405, xSize, height, zSize);
    };

    switch (id) {
      case 'bed': {
        const linen = surface(0xe4dacf);
        const duvet = surface(0x94a39e);
        block(walnut, 0, .06, .02, .89, .12, .88);
        block(oak, 0, .19, .035, 1, .14, .93, .025);
        block(linen, 0, .5, -.465, 1, 1, .07, .065);
        block(ivory, 0, .355, .035, .96, .19, .91, .055);
        const pillows = Math.min(4, Math.max(1, Math.round(w / .9)));
        for (let i = 0; i < pillows; i++) {
          block(ivory, ((i + .5) / pillows - .5) * .9, .52, -.29, .85 / pillows, .14, .22, .09);
        }
        block(duvet, 0, .505, .165, .99, .11, .65, .065);
        block(linen, 0, .585, -.105, .985, .05, .115, .03);
        block(sage, 0, .575, .33, .99, .03, .17, .018);
        break;
      }
      case 'coffee-table':
      case 'dining-table':
      case 'desk': {
        const top = Math.min(.12, .045 / h);
        legs(1 - top, id === 'desk' ? dark : walnut);
        block(oak, 0, 1 - top / 2, 0, 1, top, 1, .018);
        if (id === 'coffee-table') block(walnut, 0, .24, 0, .89, .065, .7);
        if (id === 'desk') {
          block(walnut, .195, 1 - top - .095, 0, .32, .19, .89);
          block(oak, .195, 1 - top - .095, .46, .315, .17, .03);
          block(dark, .195, 1 - top - .095, .485, .1, .022, .02);
        }
        break;
      }
      case 'chair':
        legs(.48, walnut);
        block(oak, 0, .505, 0, 1, .05, 1, .018);
        block(sage, 0, .56, .055, .96, .06, .85, .035);
        for (const sign of sides) block(walnut, sign * .415, .68, -.45, .085, .3, .085);
        block(oak, 0, .915, -.45, 1, .17, .1, .035);
        break;
      case 'floor-lamp':
        round(dark, 0, .015, 0, .72, .03, .72);
        round(walnut, 0, .41, 0, .055, .76, .055);
        round(ivory, 0, .89, 0, 1, .22, 1, .72);
        break;
      case 'tv':
        block(black, 0, .02, 0, .46, .04, 1);
        block(dark, 0, .075, 0, .12, .07, .21);
        block(black, 0, .555, 0, 1, .89, .23, .014);
        block(surface(0x344452, false, .22), 0, .56, .125, .976, .85, .02);
        break;
      case 'media-unit':
        legs(.23, dark);
        block(oak, 0, .27, 0, 1, .08, 1);
        block(oak, 0, .96, 0, 1, .08, 1);
        block(walnut, 0, .615, -.47, 1, .61, .06);
        for (const sign of sides) {
          block(oak, sign * .33, .615, .01, .34, .61, .94);
          block(dark, sign * .33, .86, .49, .1, .022, .02);
        }
        block(walnut, 0, .615, 0, .32, .055, .97);
        block(black, 0, .397, .04, .23, .174, .74);
        break;
      case 'bookcase': {
        const rows = Math.min(10, Math.max(1, Math.round(h / .35)));
        const t = Math.min(.035, .025 / h);
        const step = (1 - t) / rows;
        block(walnut, 0, .5, -.475, 1, 1, .05);
        for (const sign of sides) block(oak, sign * .48, .5, .025, .04, 1, .95);
        for (let row = 0; row <= rows; row++) {
          block(oak, 0, row * step + t / 2, .025, .92, t, .95);
          if (row === rows) break;
          const books = [sage, ivory, dark, walnut, ivory, sage];
          const bw = Math.min(.075, .047 / w);
          for (let i = 0; i < books.length; i++) {
            const bh = (step - t) * (.58 + ((i + row) % 4) * .09);
            block(books[i], (row % 2 ? 1 : -1) * (.46 - (i + .5) * bw),
              row * step + t + bh / 2, .01, bw * .97, bh, .71, .002);
          }
        }
        break;
      }
      case 'fridge':
        block(dark, 0, .5, -.07, 1, 1, .86, .018);
        for (const [low, high] of [[.01, .31], [.32, 1]]) {
          block(steel, 0, (high + low) / 2, .4, 1, high - low, .08, .016);
          block(black, -.4, low + (high - low) * .5, .47, .03, (high - low) * .59, .06);
        }
        break;
      case 'range':
        block(steel, 0, .48, -.04, 1, .96, .92);
        block(black, 0, .975, -.04, 1, .03, .92);
        for (const x of sides) for (const z of sides) {
          const diameter = x === z ? .34 : .28;
          round(steel, x * .23, .993, z * .21 - .04, diameter, .006, diameter);
          round(black, x * .23, .998, z * .21 - .04, diameter * .92, .004, diameter * .92);
        }
        block(black, 0, .415, .435, .93, .64, .03);
        block(surface(0x40484c, false), 0, .405, .455, .76, .4, .01);
        block(steel, 0, .68, .475, .8, .035, .05);
        for (const x of [-.35, -.18, .18, .35]) block(dark, x, .85, .45, .09, .06, .06, .022);
        block(black, 0, .85, .435, .19, .075, .03);
        break;
      case 'wardrobe':
      case 'base-cabinet':
      case 'wall-cabinet':
      case 'island':
      case 'sink': {
        const wardrobe = id === 'wardrobe';
        const upper = id === 'wall-cabinet';
        const counter = id === 'sink' ? .75 : 1;
        const top = upper || wardrobe ? 0 : .04 * counter;
        const base = upper ? 0 : Math.min(.09 / h, .1 * counter);
        const body = counter - base - top;
        const mid = base + body / 2;
        const scale = id === 'island' ? .88 : 1;
        if (base) block(walnut, 0, base / 2, -.04, .96 * scale, base, .78);
        block(walnut, 0, mid, -.06, scale, body, .88 * scale);
        if (top) block(ivory, 0, counter - top / 2, 0, 1, top, 1);
        const count = Math.min(10, Math.max(1, Math.ceil(w / .6 - 1e-6)));
        const span = scale / count;
        const front = -.06 + .44 * scale;
        for (let i = 0; i < count; i++) {
          const x = (i + .5 - count / 2) * span;
          block(wardrobe ? oak : upper ? ivory : sage, x, mid, front + .035,
            span - Math.min(.004 / w, span * .04), body, .07);
          const edge = (i % 2 ? -1 : 1) * span * .37;
          block(dark, x + edge, mid + body * (wardrobe ? 0 : upper ? -.34 : .34), front + .095,
            Math.min(.016 / w, span * .06), Math.min(.25 * body, .17 / h), .05);
        }
        if (id === 'sink') {
          block(steel, 0, .754, .05, .78, .008, .62, .025);
          block(black, 0, .76, .05, .7, .004, .54, .02);
          round(steel, 0, .875, -.34, .045, .25, .06);
          block(steel, 0, .985, -.17, .045, .03, .34, .014);
          round(steel, 0, .95, 0, .045, .1, .06);
        }
        break;
      }
      default: {
        const unhandled: never = id;
        throw new Error('Missing furniture builder ' + unhandled);
      }
    }
  }
  return { group, materials: [...materials], map };
}
