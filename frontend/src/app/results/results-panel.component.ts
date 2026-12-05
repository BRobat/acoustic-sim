import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { SimMethod } from '../core/api/dto';
import { SettingsService } from '../core/settings/settings.service';
import { BANDS_HZ } from '../editor/room-model';
import { EditorStore } from '../editor/editor.store';
import { SimulationsStore } from '../simulate/simulations.store';
import { METRICS, SHORT_LABEL, bandLabel, formatValue } from './format';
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
  protected readonly value = formatValue;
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

  /** The shader's ramp (tint · t at alpha 0.15 + 0.6 t) over its dark backing. */
  protected gradient(m: SimMethod): string {
    const c = rgb(this.colour(m));
    const stops = [0, 0.25, 0.5, 0.75, 1].map((t) => css(c.map((v) => v * t * (0.15 + 0.6 * t))));
    return `linear-gradient(to right, ${stops.join(', ')})`;
  }

  protected bothColour(): string {
    const [a, b] = METHODS.map((m) => rgb(this.colour(m)));
    return css(a.map((v, i) => Math.min(255, (v + b[i]) * 0.75)));
  }
}

function rgb(hex: string): number[] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}

function css(c: number[]): string {
  return `rgb(${c.map(Math.round).join(' ')})`;
}
