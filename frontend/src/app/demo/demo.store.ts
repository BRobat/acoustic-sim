import { addStereo, updateBaseLayout } from '../editor/room-model/stereo';
import { Injectable, signal } from '@angular/core';
import { BUILT_IN } from '../core/api/built-in-materials';
import { QuickOpening, QuickRoomInput } from '../editor/room-model/quick-room';
import { RoomDoc } from '../editor/room-model/types';
import { RoomTypeId, isRoomTypeId } from '../acoustics/targets';

export interface DemoForm extends QuickRoomInput {
  readonly roomType: RoomTypeId;
}

export type DemoStep = 'describe' | 'review';

interface Saved {
  readonly layoutRevision?: number;
  readonly stereoChecked?: boolean;
  readonly version: 1;
  readonly step: DemoStep;
  readonly form: DemoForm;
  readonly doc: RoomDoc | null;
}

export const DEFAULT_DEMO_FORM: DemoForm = {
  roomType: 'living-room',
  length: 5,
  width: 4,
  height: 2.6,
  floorMaterialId: BUILT_IN.parquet,
  wallMaterialId: BUILT_IN.plaster,
  ceilingMaterialId: BUILT_IN.plaster,
  openings: [
    { kind: 'window', wall: 0, width: 1.5, height: 1.5, materialId: BUILT_IN.glass },
    { kind: 'door', wall: 2, width: 0.9, height: 2.0, materialId: BUILT_IN.woodPanel },
  ],
};

const KEY = 'acoustics.showcase.v1';

/**
 * State of the demo page (no sign-in). Saved in this browser only (localStorage); manual C80 calculation sends anonymised geometry to the solver. Storage may be
 * unavailable (private windows), so every access is guarded and the page works without it.
 */
@Injectable({ providedIn: 'root' })
export class DemoStore {
  readonly previous = read('acoustics.demo.v1');
  readonly step = signal<DemoStep>('describe');
  readonly form = signal<DemoForm>(DEFAULT_DEMO_FORM);
  /** The reviewed room, as last edited. */
  readonly doc = signal<RoomDoc | null>(null);

  constructor() {
    const saved = read();
    if (saved) {
      const form = { ...DEFAULT_DEMO_FORM, ...saved.form };
      // A room type saved by an older version of the app may no longer exist: fall back to the default.
      this.form.set(
        isRoomTypeId(form.roomType) ? form : { ...form, roomType: DEFAULT_DEMO_FORM.roomType },
      );
      const doc = saved.doc && !saved.stereoChecked ? addStereo(saved.doc) : saved.doc;
      this.doc.set(
        doc && (saved.layoutRevision ?? 1) < 3 ? updateBaseLayout(doc, saved.layoutRevision) : doc,
      );
      this.step.set(saved.doc ? saved.step : 'describe');
    }
  }

  updateForm(patch: Partial<DemoForm>): void {
    this.form.update((f) => ({ ...f, ...patch }));
    this.save();
  }

  setOpenings(f: (list: readonly QuickOpening[]) => readonly QuickOpening[]): void {
    this.updateForm({ openings: f(this.form().openings) });
  }

  review(doc: RoomDoc): void {
    this.doc.set(doc);
    this.step.set('review');
    this.save();
  }

  /** Keeps the edited room (called on every edit in the review step). */
  keep(doc: RoomDoc): void {
    if (this.step() !== 'review' || doc === this.doc()) return;
    this.doc.set(doc);
    this.save();
  }

  backToForm(): void {
    this.step.set('describe');
    this.save();
  }

  startOver(): void {
    this.form.set(DEFAULT_DEMO_FORM);
    this.doc.set(null);
    this.step.set('describe');
    try {
      localStorage.removeItem(KEY);
    } catch {
      /* storage unavailable: nothing to clear */
    }
  }

  private save(): void {
    const value: Saved = {
      version: 1,
      stereoChecked: true,
      layoutRevision: 3,
      step: this.step(),
      form: this.form(),
      doc: this.doc(),
    };
    try {
      localStorage.setItem(KEY, JSON.stringify(value));
    } catch {
      /* storage unavailable or full: the demo still works for this visit */
    }
  }
}

function read(key = KEY): Saved | null {
  try {
    const raw = localStorage.getItem(key);
    const v = raw ? (JSON.parse(raw) as Saved) : null;
    return v?.version === 1 && v.form ? v : null;
  } catch {
    return null;
  }
}
