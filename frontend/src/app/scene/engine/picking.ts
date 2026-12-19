import { Camera, Intersection, Object3D, Raycaster, Vector2 } from 'three';

export type PickKind = 'window' | 'wall' | 'floor' | 'ceiling' | 'seam' | 'source' | 'receiver' | 'corner' | 'furniture';

export interface PickHit {
  id: string;
  kind: PickKind;
  intersection: Intersection;
}

function visibleInScene(o: Object3D): boolean {
  for (let p: Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
  return true;
}

/** Walks up from a hit object to the ancestor tagged with `userData.id`/`kind`. */
function tagged(o: Object3D): { id: string; kind: PickKind } | null {
  for (let p: Object3D | null = o; p; p = p.parent) {
    const { id, kind } = p.userData as { id?: string; kind?: PickKind };
    if (id && kind) return { id, kind };
  }
  return null;
}

export class Picker {
  readonly raycaster = new Raycaster();
  private readonly ndc = new Vector2();

  /** Sets the ray from a pointer event relative to `el`. */
  setFromEvent(e: { clientX: number; clientY: number }, el: HTMLElement, camera: Camera): Raycaster {
    const rect = el.getBoundingClientRect();
    this.ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, camera);
    this.raycaster.camera = camera;
    return this.raycaster;
  }

  /** Nearest tagged, visible hit among `roots`; objects (sources/receivers) win ties over surfaces. */
  pick(roots: Object3D[]): PickHit | null {
    const hits = this.raycaster.intersectObjects(roots, true).filter((h) => visibleInScene(h.object));
    for (const h of hits) {
      const t = tagged(h.object);
      if (t) return { ...t, intersection: h };
    }
    return null;
  }
}
