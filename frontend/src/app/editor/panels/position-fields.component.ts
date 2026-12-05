import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { NumberFieldComponent } from '../../core/ui/number-field.component';
import { EditorStore } from '../editor.store';
import { Vec3, moveObject } from '../room-model';

/** Position fields shared by sources and receivers. */
@Component({
  selector: 'app-position-fields',
  imports: [NumberFieldComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './position-fields.component.html',
  styleUrl: './position-fields.component.css',
})
export class PositionFieldsComponent {
  private readonly store = inject(EditorStore);
  readonly id = input.required<string>();
  readonly position = input.required<Vec3>();

  protected readonly problem = computed(() => {
    const id = this.id();
    return this.store.issues().find((i) => i.ids.includes(id))?.message ?? null;
  });

  protected set(axis: 'x' | 'y' | 'z', v: number): void {
    const id = this.id();
    const pos = { ...this.position(), [axis]: Math.round(v * 1000) / 1000 };
    this.store.apply((doc) => moveObject(doc, id, pos));
  }
}
