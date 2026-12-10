import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { NumberFieldComponent } from '../../core/ui/number-field.component';
import { EditorStore } from '../editor.store';
import { FurniturePatch, MIN_FURNITURE_SIZE, furnitureExtent, setSurfaceMaterial, updateFurniture } from '../room-model';
import { MaterialPickerComponent } from './material-picker.component';

/** Properties of the selected furniture box: name, material, position, size and rotation. */
@Component({
  selector: 'app-furniture-panel',
  imports: [MaterialPickerComponent, NumberFieldComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './furniture-panel.component.html',
  styleUrl: './furniture-panel.component.css',
})
export class FurniturePanelComponent {
  protected readonly store = inject(EditorStore);
  readonly id = input.required<string>();
  protected readonly minSize = MIN_FURNITURE_SIZE;
  protected readonly box = computed(() => this.store.room().furniture.find((f) => f.id === this.id()));
  /** Where the box stands: the floor under it (it rests on the highest point) and its top. */
  protected readonly extent = computed(() => {
    const box = this.box();
    return box ? furnitureExtent(this.store.room(), box) : null;
  });
  protected readonly problem = computed(() => {
    const id = this.id();
    return this.store.issues().find((i) => i.ids.includes(id))?.message ?? null;
  });

  protected set(patch: FurniturePatch): void {
    const id = this.id();
    this.store.apply((doc) => updateFurniture(doc, id, patch));
  }

  protected rename(name: string): void {
    if (name.trim()) this.set({ name: name.trim() });
  }

  protected setMaterial(materialId: string): void {
    const id = this.id();
    this.store.apply((doc) => setSurfaceMaterial(doc, id, materialId));
  }
}
