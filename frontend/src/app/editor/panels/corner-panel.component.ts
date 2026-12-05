import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { NumberFieldComponent } from '../../core/ui/number-field.component';
import { EditorStore } from '../editor.store';
import { allLoops, canDeleteCorner, locateVertex } from '../room-model';

/** Corner properties (spec §5.4): snapped X/Z and Delete. */
@Component({
  selector: 'app-corner-panel',
  imports: [NumberFieldComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './corner-panel.component.html',
  styleUrl: './corner-panel.component.css',
})
export class CornerPanelComponent {
  protected readonly store = inject(EditorStore);
  readonly id = input.required<string>();

  protected readonly step = computed(() => this.store.room().snapStep);
  protected readonly corner = computed(() => {
    const doc = this.store.room();
    const ref = locateVertex(doc, this.id());
    if (!ref) return null;
    const v = allLoops(doc)[ref.loop].vertices[ref.index];
    return { index: ref.index, loop: ref.loop, x: v.x, z: v.z };
  });
  protected readonly deletable = computed(() => canDeleteCorner(this.store.room(), this.id()));

  protected set(axis: 'x' | 'z', value: number): void {
    const c = this.corner();
    if (!c) return;
    this.store.setCornerPosition(this.id(), { x: c.x, z: c.z, [axis]: value });
  }
}
