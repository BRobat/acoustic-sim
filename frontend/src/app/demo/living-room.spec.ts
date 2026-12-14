import { TestBed } from '@angular/core/testing';
import { MaterialsStore } from '../core/materials.store';
import { EditorStore } from '../editor/editor.store';
import { TreatmentPreviewService } from '../editor/treatment-preview.service';
import { DemoStore } from './demo.store';
import { livingForm, livingRoom } from './living-room';

describe('Living room demo', () => {
  it('offers treatments for a valid example without inventing furniture ratings', () => {
    TestBed.inject(MaterialsStore).useLibrary();
    const editor = TestBed.inject(EditorStore);
    const room = livingRoom();
    editor.reset(room, { roomType: livingForm.roomType });
    expect(room.furniture.some((f) => f.furnishingType && !f.rating)).toBe(true);
    expect(editor.issues().filter((i) => i.blocking && i.code.startsWith('geometry.'))).toEqual([]);
    const preview = TestBed.inject(TreatmentPreviewService);
    expect(preview.baseline().kind).toBe('ok');
    expect(preview.fixes().length).toBeGreaterThan(0);
  });

  it('restores edits separately from the previous demo', () => {
    const doc = livingRoom();
    const old = JSON.stringify({ version: 1, step: 'review', form: livingForm, doc });
    localStorage.setItem('acoustics.demo.v1', old);
    try {
      const edited = { ...doc, furniture: [] };
      new DemoStore().review(edited);
      const restored = new DemoStore();
      expect(restored.doc()?.furniture).toEqual([]);
      expect(restored.previous?.doc?.furniture.length).toBe(doc.furniture.length);
      expect(localStorage.getItem('acoustics.demo.v1')).toBe(old);
    } finally {
      localStorage.removeItem('acoustics.demo.v1');
      localStorage.removeItem('acoustics.showcase.v1');
    }
  });
});
