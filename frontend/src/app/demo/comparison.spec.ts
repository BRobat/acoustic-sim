import { TestBed } from '@angular/core/testing';
import { MaterialsStore } from '../core/materials.store';
import { EditorStore } from '../editor/editor.store';
import { STUDIO, TreatmentPreviewService } from '../editor/treatment-preview.service';
import { roomShape } from '../editor/room-model/panel-layout';
import { PANEL, wallPanels } from '../editor/room-model/wall-panels';
import { livingRoom } from './living-room';

describe('Designer comparisons', () => {
  let editor: EditorStore;
  let preview: TreatmentPreviewService;
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [TreatmentPreviewService, { provide: STUDIO, useValue: true }],
    });
    TestBed.inject(MaterialsStore).useLibrary();
    editor = TestBed.inject(EditorStore);
    editor.reset(livingRoom(), { roomType: 'living-room' });
    preview = TestBed.inject(TreatmentPreviewService);
  });

  it('switches the rendered document without modifying history or losing the proposal', () => {
    const furnished = editor.room();
    preview.change({ rugArea: 4, curtain: true, windowPercent: 50 });
    const result = preview.active()!;
    expect(result.option.parts.map((p) => p.area)).toEqual([4, 3]);
    preview.stage.set('empty');
    expect(preview.doc().furniture.map((f) => f.id)).toEqual([
      'demo-speaker-left',
      'demo-speaker-right',
    ]);
    expect(preview.doc().walls).toBe(furnished.walls);
    expect(preview.baseline()).toBe(preview.empty());
    expect(preview.coverage()).toBeUndefined();
    preview.stage.set('furnished');
    expect(preview.doc()).toBe(furnished);
    expect(preview.active()).toBeUndefined();
    preview.stage.set('improved');
    expect(preview.active()).toBe(result);
    expect(editor.room()).toBe(furnished);
    expect(editor.canUndo()).toBe(false);
  });

  it('recomputes the combined effect and permits removing either textile', () => {
    preview.change({ curtain: true, windowPercent: 50 });
    const combined = preview.active()!;
    preview.change({ rug: false });
    expect(preview.active()!.option.key).toBe('curtain');
    expect(preview.coverage()!.map((c) => c.area)).toEqual([3]);
    expect(preview.active()!.after.tMid).toBeGreaterThan(combined.after.tMid);
    preview.change({ rug: true, curtain: false });
    expect(preview.active()!.option.key).toBe('rug');
    preview.change({ rug: false });
    expect(preview.stage()).toBe('furnished');
    expect(preview.active()).toBeUndefined();
  });

  it('pauses the whole comparison when a selected window disappears or the rug is too large', () => {
    preview.change({ curtain: true });
    const original = editor.room();
    editor.room.set({ ...original, walls: original.walls.map((w) => ({ ...w, openings: [] })) });
    expect(preview.paused()).toBe(true);
    expect(preview.coverage()).toBeUndefined();
    editor.room.set(original);
    expect(preview.paused()).toBe(false);
    preview.change({ rugArea: 30 });
    expect(preview.paused()).toBe(true);
    expect(preview.active()).toBeUndefined();
  });

  it('counts only whole panels clear of openings and leaves room around each group', () => {
    preview.change({ panel: true, rug: false });
    const doc = editor.room(),
      shape = roomShape(doc);
    let count = 0;
    for (const wall of doc.walls) {
      const surface = shape.surfaces.find((s) => s.id === wall.id)!;
      const panels = wallPanels(doc, surface);
      count += panels.length;
      const coverage = preview.coverage()!.find((c) => c.id === wall.id);
      expect(coverage?.area ?? 0).toBeCloseTo(panels.length * PANEL.width * PANEL.height);
      for (const { x } of panels) {
        expect(x - PANEL.width / 2).toBeGreaterThanOrEqual(0.19);
        for (const opening of wall.openings ?? []) {
          expect(
            x + PANEL.width / 2 < opening.offset ||
              x - PANEL.width / 2 > opening.offset + opening.width,
          ).toBe(true);
        }
      }
    }
    expect(count).toBe(8);
    expect(preview.active()!.option.parts[0].area).toBeCloseTo(5.76);
  });
});
