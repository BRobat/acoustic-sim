import { I18nService } from '../../i18n/i18n.service';
import { furnishingTypes } from '../../acoustics/furnishings';
import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { NumberFieldComponent } from '../../core/ui/number-field.component';
import { EditorStore } from '../editor.store';
import {
  FurniturePatch,
  MIN_FURNITURE_SIZE,
  furnitureExtent,
  setFurnitureMaterial,
  updateFurniture,
} from '../room-model';
import { MaterialPickerComponent } from './material-picker.component';

/**
 * Properties of the selected furniture box: name, material, position, elevation, size and rotation. With several
 * boxes selected: their shared material, turning them together, copy and delete.
 */
@Component({
  selector: 'app-furniture-panel',
  imports: [MaterialPickerComponent, NumberFieldComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './furniture-panel.component.html',
  styleUrl: './furniture-panel.component.css',
})
export class FurniturePanelComponent {
  protected readonly t = inject(I18nService).t;
  protected readonly types = furnishingTypes;
  protected readonly invalid = signal(false);
  protected saveRating(source: string, values: string) {
    const absorptionArea = values
      .trim()
      .split(/\s+/)
      .map((v) => Number(v.replace(',', '.')));
    this.invalid.set(
      !source.trim() ||
        absorptionArea.length !== 6 ||
        absorptionArea.some((v) => !Number.isFinite(v) || v < 0),
    );
    if (!this.invalid()) this.set({ rating: { source: source.trim(), absorptionArea } });
  }
  protected readonly store = inject(EditorStore);
  readonly id = input.required<string>();
  protected readonly minSize = MIN_FURNITURE_SIZE;
  protected readonly box = computed(() =>
    this.store.room().furniture.find((f) => f.id === this.id()),
  );
  /** Every selected box (a group when more than one). */
  protected readonly group = computed(() => {
    const ids = new Set(this.store.selectedFurniture());
    return this.store.room().furniture.filter((f) => ids.has(f.id));
  });
  /** The group's material when all boxes share one, else the first box's (the picker needs one). */
  protected readonly groupMaterial = computed(() => this.group()[0]?.materialId ?? '');
  protected readonly mixedMaterials = computed(
    () => new Set(this.group().map((f) => f.materialId)).size > 1,
  );
  /** Where the box stands: the floor under it (it rests on the highest point) and its top. */
  protected readonly extent = computed(() => {
    const box = this.box();
    return box ? furnitureExtent(this.store.room(), box) : null;
  });
  protected readonly problem = computed(() => {
    const ids = this.store.selectedFurniture();
    return this.store.issues().find((i) => i.ids.some((x) => ids.includes(x)))?.message ?? null;
  });

  protected set(patch: FurniturePatch): void {
    const id = this.id();
    this.store.apply((doc) => updateFurniture(doc, id, patch));
  }

  protected rename(name: string): void {
    if (name.trim()) this.set({ name: name.trim() });
  }

  /** Sets the material of every selected box. */
  protected setMaterial(materialId: string): void {
    const ids = this.store.selectedFurniture();
    this.store.apply((doc) => setFurnitureMaterial(doc, ids, materialId));
  }
}
