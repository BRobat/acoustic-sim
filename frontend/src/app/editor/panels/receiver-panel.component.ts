import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { EditorStore } from '../editor.store';
import { renameReceiver } from '../room-model';
import { PositionFieldsComponent } from './position-fields.component';

@Component({
  selector: 'app-receiver-panel',
  imports: [PositionFieldsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './receiver-panel.component.html',
  styleUrl: './receiver-panel.component.css',
})
export class ReceiverPanelComponent {
  protected readonly store = inject(EditorStore);
  readonly id = input.required<string>();
  protected readonly receiver = computed(() => this.store.room().receivers.find((r) => r.id === this.id()));

  protected rename(name: string): void {
    const id = this.id();
    if (name.trim()) this.store.apply((doc) => renameReceiver(doc, id, name.trim()));
  }
}
