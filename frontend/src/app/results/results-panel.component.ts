import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { SimMethod } from '../core/api/dto';
import { SettingsService } from '../core/settings/settings.service';
import { BANDS_HZ } from '../editor/room-model';
import { EditorStore } from '../editor/editor.store';
import { SimulationsStore } from '../simulate/simulations.store';
import { compositeColour, HEAT_BASE, heatRamp, methodTint } from './heat-scale';
import { METRICS, SHORT_LABEL, bandLabel, metricInfo } from './format';
import { METHODS, ResultsStore, SPEEDS, ShowMode } from './results.store';

/** Results side panel (spec §8): run, methods, metric, band, heatmap legend, animation controls. */
@Component({
  selector: 'app-results-panel',
  imports: [DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './results-panel.component.html',
  styleUrl: './results-panel.component.css',
})
export class ResultsPanelComponent {
  protected readonly store = inject(ResultsStore);
  protected readonly sims = inject(SimulationsStore);
  protected readonly editor = inject(EditorStore);
  protected readonly settings = inject(SettingsService);

  protected readonly methods = METHODS;
  protected readonly metrics = METRICS;
  protected readonly bands = BANDS_HZ;
  protected readonly speeds = SPEEDS;
  protected readonly label = SHORT_LABEL;
  protected readonly bandLabel = bandLabel;
  protected readonly unit = computed(() => metricInfo(this.store.metric()).unit);
  protected readonly ticks = computed(() => {
    const range = this.store.range();
    if (!range) return [];
    const step = (range.max - range.min) / 4;
    const digits = Math.max(metricInfo(this.store.metric()).decimals, Math.ceil(-Math.log10(step)));
    return Array.from({ length: 5 }, (_, i) => (range.min + step * i).toFixed(digits));
  });
  protected readonly round = Math.round;
  protected readonly showModes: { id: ShowMode; label: string }[] = [
    { id: 'heatmap', label: 'Heatmap' },
    { id: 'animation', label: 'Animation' },
  ];

  /** Methods currently drawn on the heatmap. */
  protected readonly legend = computed(() =>
    this.store
      .heat()
      .map((l) => l.method)
      .filter((m) => this.store.shown().has(m)),
  );

  protected colour(m: SimMethod): string {
    const c = this.settings.colours();
    return m === 'Wave' ? c.fdtd : c.rays;
  }

  protected gradient(m: SimMethod): string {
    const palette = this.settings.palette();
    const colours = this.legend().length === 2
      ? [HEAT_BASE, compositeColour(methodTint(m, palette))]
      : heatRamp(m, palette);
    return `linear-gradient(to right, ${colours.join(', ')})`;
  }

  protected bothColour(): string {
    return compositeColour(...METHODS.map(m => methodTint(m, this.settings.palette())));
  }
}
