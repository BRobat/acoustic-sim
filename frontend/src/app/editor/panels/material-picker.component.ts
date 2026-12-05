import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { MaterialsStore } from '../../core/materials.store';
import { BANDS_HZ } from '../room-model';
import { NewMaterialDialogComponent } from './new-material-dialog.component';

/** Searchable material dropdown with Built-in / My materials groups, α bars and "New material…". */
@Component({
  selector: 'app-material-picker',
  imports: [NewMaterialDialogComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './material-picker.component.html',
  styleUrl: './material-picker.component.css',
})
export class MaterialPickerComponent {
  private readonly materials = inject(MaterialsStore);
  readonly materialId = input.required<string>();
  readonly selected = output<string>();

  protected readonly bands = BANDS_HZ;
  protected readonly query = signal('');
  protected readonly dialogOpen = signal(false);

  private readonly filtered = computed(() => {
    const q = this.query().trim().toLowerCase();
    const id = this.materialId();
    return this.materials
      .materials()
      .filter((m) => !q || m.id === id || m.name.toLowerCase().includes(q) || m.category.toLowerCase().includes(q));
  });
  protected readonly builtIn = computed(() => this.filtered().filter((m) => m.builtIn));
  protected readonly mine = computed(() => this.filtered().filter((m) => !m.builtIn));
  protected readonly current = computed(() => this.materials.byId().get(this.materialId()));

  protected onDialogClosed(createdId: string | null): void {
    this.dialogOpen.set(false);
    if (createdId) this.selected.emit(createdId);
  }
}
