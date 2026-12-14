import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { canMergePanels } from '../room-model';
import { EditorStore } from '../editor.store';
import { CornerPanelComponent } from './corner-panel.component';
import { FurniturePanelComponent } from './furniture-panel.component';
import { ReceiverPanelComponent } from './receiver-panel.component';
import { ReverbCardComponent } from './reverb-card.component';
import { SourcePanelComponent } from './source-panel.component';
import { RoomPanelComponent } from './room-panel.component';
import { SurfacePanelComponent } from './surface-panel.component';

/** The Edit-mode side panel: properties of the selected item, or the room. */
@Component({
  selector: 'app-properties-panel',
  imports: [
    SurfacePanelComponent,
    SourcePanelComponent,
    ReceiverPanelComponent,
    RoomPanelComponent,
    CornerPanelComponent,
    FurniturePanelComponent,
    ReverbCardComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './properties-panel.component.html',
  styleUrl: './properties-panel.component.css',
})
export class PropertiesPanelComponent {
  readonly includeEstimate=input(true);
  protected readonly store = inject(EditorStore);

  protected readonly seamMergeable = computed(() => {
    const sel = this.store.selection();
    return sel?.kind === 'seam' && canMergePanels(this.store.room(), sel.id);
  });
}
