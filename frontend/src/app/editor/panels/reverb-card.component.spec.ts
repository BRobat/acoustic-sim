import { TestBed } from '@angular/core/testing';
import { MaterialsStore } from '../../core/materials.store';
import { DEFAULT_DEMO_FORM } from '../../demo/demo.store';
import { I18nService } from '../../i18n/i18n.service';
import { EditorStore } from '../editor.store';
import { quickRoomDoc } from '../room-model/quick-room';
import { isRejection } from '../room-model/types';
import { ReverbCardComponent } from './reverb-card.component';

describe('ReverbCardComponent', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.inject(MaterialsStore).useLibrary();
    const doc = quickRoomDoc(DEFAULT_DEMO_FORM);
    if (isRejection(doc)) throw new Error(doc.reason);
    TestBed.inject(EditorStore).reset(doc, { name: 'Demo room' });
  });

  const render = () => {
    const f = TestBed.createComponent(ReverbCardComponent);
    f.detectChanges();
    return f;
  };
  const text = (f: ReturnType<typeof render>) => (f.nativeElement as HTMLElement).textContent ?? '';

  it('asks for the room type instead of guessing one', () => {
    const f = render();
    expect(text(f)).toContain('Choose the room type');
    expect(text(f)).not.toContain('Download PDF');
    expect((f.nativeElement as HTMLElement).querySelector('[role=status]')).toBeNull();
    expect(text(f)).toContain('not certified acoustic compliance');
  });

  it('shows a plain-language headline, the basis of the target and the disclaimer', () => {
    TestBed.inject(EditorStore).roomType.set('living-room');
    const f = render();
    // The default demo room (plaster, parquet, one window, one door, no furnishings) is very echoey.
    expect(text(f)).toContain('The living room will sound echoey');
    expect(text(f)).toContain('of extra sound absorption');
    expect(text(f)).toContain('Guidance value: no standard sets a reverberation requirement');
    expect(text(f)).toContain('Not yet checked against the printed source');
    expect(text(f)).toContain('not certified acoustic compliance');
  });

  it('only offers a report for a valid room with known materials', () => {
    const store = TestBed.inject(EditorStore);
    store.roomType.set('living-room');
    const f = render();
    expect(text(f)).toContain('Download PDF');
    store.apply((doc) => ({ ...doc, floor: { id: 'floor', materialId: 'missing' } }));
    f.detectChanges();
    expect(text(f)).not.toContain('Download PDF');
  });

  it('previews six bands, undoes and clears stale previews on edits', () => {
    const store = TestBed.inject(EditorStore);
    store.roomType.set('living-room');
    const original = store.room();
    const f = render();
    const click = (label: string) => {
      const buttons = Array.from((f.nativeElement as HTMLElement).querySelectorAll('button'));
      buttons.find((b) => b.textContent.trim() === label)!.click();
      f.detectChanges();
    };
    const before = text(f);
    click('Preview');
    expect(text(f)).toContain('Undo preview');
    expect(f.nativeElement.querySelectorAll('tbody tr')).toHaveLength(6);
    expect(store.room()).toBe(original);
    click('Undo preview');
    expect(text(f)).toBe(before);
    click('Preview');
    store.roomType.set('bedroom');
    f.detectChanges();
    expect(text(f)).not.toContain('Undo preview');
  });

  it('follows the language (Polish number format while the Polish texts are still empty)', () => {
    TestBed.inject(EditorStore).roomType.set('bedroom');
    TestBed.inject(I18nService).setLang('pl');
    const f = render();
    expect(text(f)).toMatch(/0,3–0,5 s/);
  });
});
