import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ResultDto, SimMethod } from '../core/api/dto';
import { describeError } from '../core/api/problem';
import { SettingsService } from '../core/settings/settings.service';
import { EditorStore } from '../editor/editor.store';
import { METRICS, SHORT_LABEL, bandLabel, bandName, formatDelta, formatValue } from './format';
import { PlotComponent, PlotSeries } from './plot.component';
import { BlobArray, Metric, bandAvailable, bandEcho, echoDb, schroederDb, t30Line } from './result-data';
import { METHODS, ResultsStore } from './results.store';

type Tab = 'echogram' | 'decay' | 'ir' | 'metrics';

interface ReceiverData {
  method: SimMethod;
  result: ResultDto;
  echogram: BlobArray;
  ir: BlobArray | null;
  irSampleRate: number | null;
}

interface MetricRow {
  metric: Metric;
  label: string;
  band: string;
  rays: number | null;
  fdtd: number | null;
}

/** Bottom drawer with the selected receiver's plots and metrics (spec §8.4). */
@Component({
  selector: 'app-receiver-drawer',
  imports: [PlotComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './receiver-drawer.component.html',
  styleUrl: './receiver-drawer.component.css',
})
export class ReceiverDrawerComponent {
  protected readonly editor = inject(EditorStore);
  private readonly results = inject(ResultsStore);
  private readonly settings = inject(SettingsService);

  protected readonly tabs: { id: Tab; label: string }[] = [
    { id: 'echogram', label: 'Echogram' },
    { id: 'decay', label: 'Decay' },
    { id: 'ir', label: 'Impulse response' },
    { id: 'metrics', label: 'Metrics' },
  ];
  protected readonly tab = signal<Tab>('echogram');
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  private readonly data = signal<readonly ReceiverData[]>([]);
  private gen = 0;

  protected readonly value = formatValue;
  protected readonly delta = formatDelta;

  protected readonly receiver = computed(() => {
    const sel = this.editor.selection();
    if (!this.results.active() || sel?.kind !== 'receiver') return null;
    return this.editor.room().receivers.find((r) => r.id === sel.id) ?? null;
  });
  private readonly receiverId = computed(() => this.receiver()?.id ?? null);

  private readonly bandsHz = computed(() => Object.values(this.results.results())[0]?.bandsHz ?? []);
  protected readonly bandText = computed(() => {
    const hz = this.bandsHz();
    return hz.length ? bandName(this.results.band(), hz) : '';
  });
  protected readonly yLabel = computed(() => ({ echogram: 'dB', decay: 'dB', ir: 'Pressure (Pa)', metrics: '' })[this.tab()]);

  private readonly visible = computed(() => this.data().filter((d) => this.results.shown().has(d.method)));

  protected readonly plot = computed<PlotSeries[]>(() => {
    const tab = this.tab();
    if (tab === 'metrics') return [];
    if (tab === 'ir') return this.visible().flatMap((d) => this.irSeries(d));
    const band = this.results.band();
    return this.visible()
      .filter((d) => bandAvailable(d.result, band))
      .flatMap((d): PlotSeries[] => {
        const label = SHORT_LABEL[d.method];
        const colour = this.colour(d.method);
        const binMs = d.result.echogramBinMs;
        const energy = bandEcho(d.echogram, d.result.bandsHz.length, band);
        const x = Float64Array.from(energy, (_, k) => k * binMs);
        if (tab === 'echogram') return [{ label, colour, x, y: echoDb(energy) }];
        const curve = schroederDb(energy);
        const t30 = band === 'all' ? null : (this.entry(d.result)?.bands.t30[band] ?? null);
        const series: PlotSeries[] = [{ label, colour, x, y: curve }];
        if (t30 !== null) {
          series.push({ label: `${label} T30 = ${formatValue('t30', t30)}`, colour, x, y: t30Line(curve, binMs, t30), dashed: true });
        }
        return series;
      });
  });

  protected readonly emptyText = computed(() => {
    if (!this.data().length) return 'No results for this receiver. It may have been added after this version was simulated.';
    if (this.tab() === 'ir') return 'Only FDTD has an impulse response. Turn FDTD on, or pick a run that includes it.';
    return 'No enabled method has valid data in this band.';
  });

  protected readonly rows = computed<MetricRow[]>(() => {
    const { Geometric, Wave } = this.results.results();
    const rays = Geometric && this.entry(Geometric);
    const fdtd = Wave && this.entry(Wave);
    const rows: MetricRow[] = [];
    for (const { id, label } of METRICS) {
      if (id === 'sti') {
        rows.push({ metric: id, label, band: 'all', rays: rays?.sti ?? null, fdtd: fdtd?.sti ?? null });
        continue;
      }
      this.bandsHz().forEach((hz, b) =>
        rows.push({
          metric: id,
          label,
          band: `${bandLabel(hz)} Hz`,
          rays: rays?.bands[id][b] ?? null,
          fdtd: fdtd?.bands[id][b] ?? null,
        }),
      );
      if (id === 'spl') {
        rows.push({ metric: id, label, band: 'all', rays: rays?.splTotal ?? null, fdtd: fdtd?.splTotal ?? null });
      }
    }
    return rows;
  });

  constructor() {
    effect(() => {
      const id = this.receiverId();
      const results = this.results.results();
      untracked(() => void this.load(id, METHODS.flatMap((m) => results[m] ?? [])));
    });
  }

  protected colour(m: SimMethod): string {
    const c = this.settings.colours();
    return m === 'Wave' ? c.fdtd : c.rays;
  }

  private entry(r: ResultDto) {
    return r.receivers.find((x) => x.id === this.receiverId());
  }

  private irSeries(d: ReceiverData): PlotSeries[] {
    const rate = d.irSampleRate;
    if (!d.ir || !rate) return [];
    const x = Float64Array.from(d.ir, (_, i) => (i / rate) * 1000);
    return [{ label: SHORT_LABEL[d.method], colour: this.colour(d.method), x, y: d.ir }];
  }

  private async load(id: string | null, results: ResultDto[]): Promise<void> {
    const gen = ++this.gen;
    this.data.set([]);
    this.error.set(null);
    this.loading.set(id !== null);
    if (id === null) return;
    try {
      const loaded = await Promise.all(
        results.map(async (result): Promise<ReceiverData | null> => {
          const rec = result.receivers.find((r) => r.id === id);
          if (!rec) return null;
          const [echogram, ir] = await Promise.all([
            this.results.blob(result, rec.blobs.echogram),
            rec.blobs.ir ? this.results.blob(result, rec.blobs.ir) : null,
          ]);
          return { method: result.method, result, echogram, ir, irSampleRate: rec.irSampleRate ?? null };
        }),
      );
      if (gen === this.gen) this.data.set(loaded.filter((d) => d !== null));
    } catch (err) {
      if (gen === this.gen) this.error.set(describeError(err, 'Could not load the receiver data'));
    } finally {
      if (gen === this.gen) this.loading.set(false);
    }
  }
}
