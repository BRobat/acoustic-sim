import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineSegments,
  Points,
  PointsMaterial,
} from 'three';
import { allPathSegments, raysAt } from '../../../results/result-data';
import type { RayData } from '../../../results/result-types';

/** Trail length: the last few ms of each path (3 ms ≈ 1 m). */
const TRAIL_S = 0.003;

/** Ray particles with fading trails, and optionally the full paths drawn faintly. */
export class RaysLayer {
  readonly group = new Group();
  private source: RayData | null = null;
  private readonly points = new Points(
    new BufferGeometry(),
    new PointsMaterial({ size: 5, sizeAttenuation: false, transparent: true, depthWrite: false }),
  );
  private readonly trails = new LineSegments(
    new BufferGeometry(),
    new LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }),
  );
  private readonly paths = new LineSegments(
    new BufferGeometry(),
    new LineBasicMaterial({ transparent: true, opacity: 0.06, depthWrite: false }),
  );

  constructor() {
    for (const o of [this.paths, this.trails, this.points]) {
      o.frustumCulled = false; // the geometry changes every frame
      o.renderOrder = 5;
      this.group.add(o);
    }
  }

  update(rays: RayData | null, timeMs: number, colour: string, showPaths: boolean): void {
    this.group.visible = !!rays;
    if (!rays) {
      this.source = null;
      return;
    }
    const { paths, maxPoints } = rays.anim;
    if (rays !== this.source) {
      this.source = rays;
      this.replace(this.paths, { position: [allPathSegments(rays.data, paths, maxPoints), 3] });
    }
    const c = new Color(colour);
    this.points.material.color.copy(c);
    this.paths.material.color.copy(c);
    this.paths.visible = showPaths;

    const f = raysAt(rays.data, paths, maxPoints, timeMs / 1000, TRAIL_S);
    this.replace(this.points, { position: [f.points, 3] });
    this.replace(this.trails, {
      position: [f.trail, 3],
      color: [f.age.flatMap((a) => [c.r, c.g, c.b, a * 0.7]), 4],
    });
  }

  private replace(o: Points | LineSegments, attrs: Record<string, [number[] | Float32Array, number]>): void {
    o.geometry.dispose();
    o.geometry = new BufferGeometry();
    for (const [name, [data, size]] of Object.entries(attrs)) {
      o.geometry.setAttribute(name, new Float32BufferAttribute(data, size));
    }
  }

  clear(): void {
    this.source = null;
    for (const o of [this.paths, this.trails, this.points]) {
      o.geometry.dispose();
      o.material.dispose();
    }
  }
}
