import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { NumberFieldComponent } from '../../core/ui/number-field.component';
import { EditorStore } from '../editor.store';
import { BANDS_HZ, SourcePatch, SourcePattern, SpectrumKind, updateSource } from '../room-model';
import { PositionFieldsComponent } from './position-fields.component';

@Component({
  selector: 'app-source-panel',
  imports: [NumberFieldComponent, PositionFieldsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './source-panel.component.html',
  styleUrl: './source-panel.component.css',
})
export class SourcePanelComponent {
  protected readonly store = inject(EditorStore);
  readonly id = input.required<string>();

  protected readonly patterns: SourcePattern[] = ['Omni', 'Cardioid'];
  protected readonly spectra: SpectrumKind[] = ['Pink', 'Speech', 'Flat', 'Custom'];
  protected readonly bands = BANDS_HZ;
  protected readonly source = computed(() => this.store.room().sources.find((s) => s.id === this.id()));

  protected patch(p: SourcePatch): void {
    const id = this.id();
    this.store.apply((doc) => updateSource(doc, id, p));
  }

  protected setBand(bands: readonly number[], i: number, v: number): void {
    this.patch({ level: { bandsDb: bands.map((x, j) => (j === i ? v : x)) } });
  }
}
