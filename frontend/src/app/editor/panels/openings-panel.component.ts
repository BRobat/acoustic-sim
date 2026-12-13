import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { BUILT_IN } from '../../core/api/built-in-materials';
import { NumberFieldComponent } from '../../core/ui/number-field.component';
import { EditorStore } from '../editor.store';
import {
  Opening,
  OpeningKind,
  addOpening,
  removeOpening,
  updateOpening,
  outerWallLength,
} from '../room-model';
import { MaterialPickerComponent } from './material-picker.component';

/** Default materials of a new window (ordinary glass) and door (wood panel). */
const DEFAULT_OPENING_MATERIAL: Record<OpeningKind, string> = {
  window: BUILT_IN.glass,
  door: BUILT_IN.woodPanel,
};

/** Windows and doors of an outer wall (schema v5). */
@Component({
  selector: 'app-openings-panel',
  imports: [NumberFieldComponent, MaterialPickerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="panel-section">
      <h3 class="panel-title">Windows and doors</h3>
      @for (o of openings(); track o.id; let i = $index) {
        <div
          class="mb-3 rounded border border-slate-700 p-2"
          [class.border-red-500]="store.issueIds().has(o.id)"
        >
          <div class="mb-1 flex items-center justify-between">
            <span class="text-sm">{{ o.kind === 'door' ? 'Door' : 'Window' }} {{ i + 1 }}</span>
            <button class="text-xs text-red-400 hover:underline" (click)="remove(o)">Remove</button>
          </div>
          <div class="grid grid-cols-2 gap-2">
            <app-number-field
              label="Width"
              unit="m"
              [value]="o.width"
              [step]="0.05"
              [min]="0.1"
              (commit)="update(o, { width: $event })"
            />
            <app-number-field
              label="Height"
              unit="m"
              [value]="o.height"
              [step]="0.05"
              [min]="0.1"
              (commit)="update(o, { height: $event })"
            />
            <app-number-field
              label="From wall start"
              unit="m"
              [value]="o.offset"
              [step]="0.05"
              [min]="0"
              (commit)="update(o, { offset: $event })"
            />
            <app-number-field
              label="Above floor"
              unit="m"
              [value]="o.sill"
              [step]="0.05"
              [min]="0"
              (commit)="update(o, { sill: $event })"
            />
          </div>
          <div class="mt-2">
            <app-material-picker
              [materialId]="o.materialId"
              (selected)="update(o, { materialId: $event })"
            />
          </div>
        </div>
      } @empty {
        <p class="mb-2 text-xs text-slate-400">
          None. Windows matter: glass reflects most mid and high frequencies.
        </p>
      }
      <div class="grid grid-cols-2 gap-2">
        <button class="btn" (click)="add('window')">+ Window</button>
        <button class="btn" (click)="add('door')">+ Door</button>
      </div>
      <p class="mt-2 text-xs text-slate-400">
        Wall length {{ length().toFixed(2) }} m, measured from its start corner.
      </p>
    </section>
  `,
})
export class OpeningsPanelComponent {
  protected readonly store = inject(EditorStore);
  readonly wallId = input.required<string>();

  protected readonly openings = computed<readonly Opening[]>(
    () => this.store.room().walls.find((w) => w.id === this.wallId())?.openings ?? [],
  );
  protected readonly length = computed(() => {
    const doc = this.store.room();
    return outerWallLength(
      doc,
      doc.walls.findIndex((w) => w.id === this.wallId()),
    );
  });

  protected add(kind: OpeningKind): void {
    this.store.apply((doc) => addOpening(doc, this.wallId(), kind, DEFAULT_OPENING_MATERIAL[kind]));
  }

  protected update(o: Opening, patch: Partial<Omit<Opening, 'id'>>): void {
    this.store.apply((doc) => updateOpening(doc, this.wallId(), o.id, patch));
  }

  protected remove(o: Opening): void {
    this.store.apply((doc) => removeOpening(doc, this.wallId(), o.id));
  }
}
