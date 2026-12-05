import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { SettingsService } from '../core/settings/settings.service';
import { SceneService } from '../scene/scene.service';
import { SHORT_LABEL, formatDelta, formatValue } from './format';
import { sampleGrid } from './result-data';
import { ResultsStore } from './results.store';

/** The heatmap values under the pointer, per method plus the difference (spec §8.2). */
@Component({
  selector: 'app-heat-readout',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'pointer-events-none absolute inset-0 overflow-hidden' },
  templateUrl: './heat-readout.component.html',
  styleUrl: './heat-readout.component.css',
})
export class HeatReadoutComponent {
  private readonly scene = inject(SceneService);
  private readonly results = inject(ResultsStore);
  private readonly settings = inject(SettingsService);

  protected readonly readout = computed(() => {
    const p = this.scene.probe();
    if (!p || !this.results.active() || this.results.show() !== 'heatmap') return null;
    const metric = this.results.metric();
    const c = this.settings.colours();
    const samples = this.results
      .heat()
      .filter((l) => this.results.shown().has(l.method))
      .map((l) => ({ method: l.method, v: sampleGrid(l.grid, l.values, p.x, p.z) }));
    if (!samples.some((s) => s.v !== null)) return null;
    const lines = samples.map((s) => ({
      label: SHORT_LABEL[s.method],
      colour: s.method === 'Wave' ? c.fdtd : c.rays,
      text: formatValue(metric, s.v),
    }));
    if (samples.length === 2) {
      const [rays, fdtd] = samples;
      lines.push({ label: 'FDTD − Rays', colour: '#94a3b8', text: formatDelta(metric, fdtd.v, rays.v) });
    }
    return { px: p.px, py: p.py, lines };
  });
}
