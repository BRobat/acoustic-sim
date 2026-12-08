import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { EditorStore } from '../editor.store';
import { Selection, canMergeWall, canSlice, leaves, segAngleDeg, setSurfaceMaterial, wallInfo } from '../room-model';
import { MaterialPickerComponent } from './material-picker.component';

const NOT_A_WALL = { length: null, angle: null, sliceable: false, mergePrevious: false, mergeNext: false };

/** Wall / floor / ceiling properties (spec §5.1, §3.9). */
@Component({
  selector: 'app-surface-panel',
  imports: [MaterialPickerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './surface-panel.component.html',
  styleUrl: './surface-panel.component.css',
})
export class SurfacePanelComponent {
  protected readonly store = inject(EditorStore);
  readonly selection = input.required<Selection>();

  protected readonly info = computed(() => {
    const doc = this.store.room();
    const sel = this.selection();
    if (sel.kind === 'floor') {
      return { ...NOT_A_WALL, title: 'Floor', materialId: leaves(doc.floor).find((l) => l.id === sel.id)?.materialId ?? '' };
    }
    if (sel.kind === 'ceiling') {
      return { ...NOT_A_WALL, title: 'Ceiling', materialId: leaves(doc.ceiling).find((l) => l.id === sel.id)?.materialId ?? '' };
    }
    const w = wallInfo(doc, sel.id);
    if (!w) return null;
    const { loop, index } = w.ref;
    return {
      title: loop === 0 ? `Wall ${index + 1}` : `Column ${loop}, wall ${index + 1}`,
      materialId: w.wall.materialId,
      length: w.length,
      angle: segAngleDeg(w.segment),
      sliceable: canSlice(doc, sel.id),
      mergePrevious: canMergeWall(doc, sel.id, 'previous'),
      mergeNext: canMergeWall(doc, sel.id, 'next'),
    };
  });

  protected setMaterial(materialId: string): void {
    const id = this.selection().id;
    this.store.apply((doc) => setSurfaceMaterial(doc, id, materialId));
  }
}
