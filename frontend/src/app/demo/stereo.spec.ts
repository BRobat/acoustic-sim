import { TestBed } from '@angular/core/testing';
import { MaterialsStore } from '../core/materials.store';
import { EditorStore } from '../editor/editor.store';
import { STUDIO, TreatmentPreviewService } from '../editor/treatment-preview.service';
import {
  addStereo,
  isSpeaker,
  pair,
  stereoPaths,
  updateBaseLayout,
} from '../editor/room-model/stereo';
import { livingRoom } from './living-room';
import { DemoStore } from './demo.store';
import { livingForm } from './living-room';
import audio from '../../../../shared/living-audio.json';

it('keeps reference C80 only for matching cabinets, listener, shell and finishes', () => {
  TestBed.configureTestingModule({
    providers: [TreatmentPreviewService, { provide: STUDIO, useValue: true }],
  });
  TestBed.inject(MaterialsStore).useLibrary();
  const editor = TestBed.inject(EditorStore);
  const doc = livingRoom();
  editor.reset(doc, { roomType: 'living-room' });
  const p = TestBed.inject(TreatmentPreviewService);
  for (const stage of ['empty', 'furnished'] as const) {
    p.stage.set(stage);
    expect(p.paths().length).toBe(2);
    p.paths().forEach((path, i) => {
      expect(path.c80).toBe(audio.results[stage === 'empty' ? 0 : 1].channels[i][0].bands[3]);
      expect(path.source.x).toBeCloseTo(audio.speakers[i].x);
      expect(path.source.z).toBeCloseTo(audio.speakers[i].z);
      expect(path.source.y).toBeCloseTo(audio.speakers[i].y);
      expect(path.blocked).toBe(false);
    });
  }
  p.stage.set('improved');
  expect(p.paths()[0].c80).toBeNull();
  p.stage.set('furnished');
  editor.room.set({ ...doc, height: 3 });
  expect(p.paths()[0].c80).toBeNull();
  editor.room.set({
    ...doc,
    furniture: doc.furniture.map((f) => (f.id === 'demo-armchair' ? { ...f, x: 3 } : f)),
  });
  expect(p.paths()[0].seat.x).toBe(3);
  p.stage.set('empty');
  expect(p.paths()[0].seat.x).toBe(3);
  expect(p.paths()[0].c80).toBeNull();
});

it('updates path clearance and distances after moving the shelf or a speaker', () => {
  const doc = livingRoom();
  const changed = {
    ...doc,
    furniture: doc.furniture.map((f) =>
      f.id === 'demo-bookshelf-full'
        ? { ...f, x: 3.65, z: 0.97 }
        : f.id === 'demo-speaker-right'
          ? { ...f, x: 4.9 }
          : f,
    ),
  };
  const paths = stereoPaths(changed, false, false);
  expect(paths[0].blocked).toBe(true);
  expect(paths[1].blocked).toBe(false);
  // The cabinet faces toward the sofa along negative X.
  expect(paths[1].source.x).toBeCloseTo(4.9 - 0.28);
  expect(paths[1].c80).toBeNull();
});

it('upgrades a saved example once, preserving choices and skipping occupied positions', () => {
  const room = livingRoom();
  const old = { ...room, furniture: room.furniture.filter((f) => !isSpeaker(f)) };
  const key = 'acoustics.showcase.v1';
  try {
    localStorage.setItem(
      key,
      JSON.stringify({ version: 1, step: 'review', form: livingForm, doc: old }),
    );
    const store = new DemoStore();
    expect(store.doc()?.furniture).toEqual([...old.furniture, ...pair]);
    store.review(old);
    expect(new DemoStore().doc()?.furniture).toEqual(old.furniture);
    const occupied = { ...old, furniture: [...old.furniture, { ...pair[0], id: 'other' }] };
    expect(addStereo(occupied)).toBe(occupied);
  } finally {
    localStorage.removeItem(key);
  }
});

it('refreshes only an untouched original layout and leaves user changes alone', () => {
  const doc = livingRoom();
  const oldPositions: Record<string, number[]> = {
    'demo-table': [2.24, 2.36, -90],
    'demo-armchair': [3.65, 3.35, 131],
    'demo-speaker-left': [1.52, 0.62, 0],
    'demo-speaker-right': [4.04, 0.62, 0],
  };
  const old = {
    ...doc,
    furniture: doc.furniture.map((f) => {
      const pos = oldPositions[f.id];
      return pos ? { ...f, x: pos[0], z: pos[1], yawDeg: pos[2] } : f;
    }),
  };
  expect(updateBaseLayout(old)).toEqual(doc);
  const edited = {
    ...old,
    furniture: old.furniture.map((f) => (f.id === 'demo-sofa' ? { ...f, x: 0.75 } : f)),
  };
  expect(updateBaseLayout(edited)).toBe(edited);
  const resized = { ...old, height: 3.1 };
  expect(updateBaseLayout(resized)).toBe(resized);
});
