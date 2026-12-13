import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { MaterialsStore } from '../core/materials.store';
import { EditorStore } from '../editor/editor.store';
import { PropertiesPanelComponent } from '../editor/panels/properties-panel.component';
import { OPENING_DEFAULTS } from '../editor/room-model/openings';
import { QUICK_WALLS, QuickOpening, quickRoomDoc } from '../editor/room-model/quick-room';
import { isRejection } from '../editor/room-model/types';
import { ViewportComponent } from '../scene/viewport.component';
import { DemoForm, DemoStore } from './demo.store';
import { ROOM_TYPE_IDS } from '../acoustics/targets';
import { I18nService } from '../i18n/i18n.service';
import { BUILT_IN } from '../core/api/built-in-materials';

/**
 * The demo (no sign-in): describe a room in a few fields, then review the model the app built, correct it, and see
 * the estimate update live. Everything stays in this browser.
 */
@Component({
  selector: 'app-demo-page',
  imports: [RouterLink, ViewportComponent, PropertiesPanelComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex h-screen flex-col', '(document:keydown)': 'onKey($event)' },
  templateUrl: './demo-page.component.html',
})
export class DemoPageComponent {
  protected readonly demo = inject(DemoStore);
  protected readonly editor = inject(EditorStore);
  private readonly materials = inject(MaterialsStore);
  protected readonly i18n = inject(I18nService);
  private readonly viewport = viewChild(ViewportComponent);

  protected readonly roomTypes = ROOM_TYPE_IDS;
  protected readonly walls = QUICK_WALLS;
  protected readonly error = signal<string | null>(null);

  private readonly byCategory = (...cats: string[]) =>
    computed(() => this.materials.materials().filter((m) => cats.includes(m.category)));
  protected readonly floorMaterials = this.byCategory('Floor');
  protected readonly wallMaterials = this.byCategory('Wall');
  protected readonly ceilingMaterials = this.byCategory('Wall', 'Ceiling');
  protected readonly windowMaterials = this.byCategory('Glazing');
  protected readonly doorMaterials = this.byCategory('Wall');

  constructor() {
    this.materials.useLibrary();
    const doc = this.demo.doc();
    if (this.demo.step() === 'review' && doc)
      this.editor.reset(doc, {
        name: this.i18n.t('demo.roomName'),
        roomType: this.demo.form().roomType,
      });
    // Keep every edit made in the review step, including a room type changed on the estimate card.
    effect(() => this.demo.keep(this.editor.room()));
    effect(() => {
      const type = this.editor.roomType();
      if (this.demo.step() === 'review' && type && type !== untracked(this.demo.form).roomType)
        this.demo.updateForm({ roomType: type });
    });
  }

  protected num(v: string): number {
    return v.trim() === '' ? NaN : Number(v.replace(',', '.'));
  }

  protected set<K extends keyof DemoForm>(key: K, value: DemoForm[K]): void {
    this.error.set(null);
    this.demo.updateForm({ [key]: value } as Partial<DemoForm>);
  }

  protected addOpening(kind: QuickOpening['kind']): void {
    const d = OPENING_DEFAULTS[kind];
    const materialId = kind === 'window' ? BUILT_IN.glass : BUILT_IN.woodPanel;
    this.demo.setOpenings((list) => [
      ...list,
      { kind, wall: 0, width: d.width, height: d.height, materialId },
    ]);
  }

  protected updateOpening(i: number, patch: Partial<QuickOpening>): void {
    this.error.set(null);
    this.demo.setOpenings((list) => list.map((o, k) => (k === i ? { ...o, ...patch } : o)));
  }

  protected removeOpening(i: number): void {
    this.demo.setOpenings((list) => list.filter((_, k) => k !== i));
  }

  protected build(): void {
    const result = quickRoomDoc(this.demo.form());
    if (isRejection(result)) {
      this.error.set(result.reason);
      return;
    }
    this.editor.reset(result, {
      name: this.i18n.t('demo.roomName'),
      roomType: this.demo.form().roomType,
    });
    this.demo.review(result);
  }

  protected backToForm(): void {
    if (this.editor.past().length && !confirm(this.i18n.t('demo.confirm.backToForm'))) return;
    this.demo.backToForm();
  }

  protected startOver(): void {
    if (!confirm(this.i18n.t('demo.confirm.startOver'))) return;
    this.demo.startOver();
    this.error.set(null);
  }

  protected onKey(e: KeyboardEvent): void {
    if (this.demo.step() !== 'review') return;
    const t = e.target as HTMLElement | null;
    if (
      t &&
      (t.tagName === 'INPUT' ||
        t.tagName === 'SELECT' ||
        t.tagName === 'TEXTAREA' ||
        t.isContentEditable)
    )
      return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (mod && key === 'z') {
      e.preventDefault();
      if (e.shiftKey) this.editor.redo();
      else this.editor.undo();
    } else if (mod && key === 'y') {
      e.preventDefault();
      this.editor.redo();
    } else if (!mod && key === 'escape') {
      if (!this.viewport()?.cancelDrag()) this.editor.select(null);
    } else if (!mod && key === 'f') {
      this.viewport()?.frameRoom();
    }
  }
}
