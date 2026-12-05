import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, effect, inject, input, signal } from '@angular/core';
import uPlot from 'uplot';

export interface PlotSeries {
  label: string;
  colour: string;
  /** Ascending x values; `y` has the same length. */
  x: ArrayLike<number>;
  y: ArrayLike<number | null>;
  dashed?: boolean;
}

/** A uPlot line chart that fills its container. Series may have different x values. */
@Component({
  selector: 'app-plot',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block h-full w-full overflow-hidden' },
  templateUrl: './plot.component.html',
  styleUrl: './plot.component.css',
})
export class PlotComponent {
  readonly series = input.required<readonly PlotSeries[]>();
  readonly xLabel = input('');
  readonly yLabel = input('');

  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly ready = signal(false);
  private plot: uPlot | null = null;

  constructor() {
    const ro = new ResizeObserver(() => this.plot?.setSize(this.size()));
    afterNextRender(() => {
      ro.observe(this.el);
      this.ready.set(true);
    });
    effect(() => {
      if (this.ready()) this.draw(this.series(), this.xLabel(), this.yLabel());
    });
    inject(DestroyRef).onDestroy(() => {
      ro.disconnect();
      this.plot?.destroy();
    });
  }

  private draw(series: readonly PlotSeries[], xLabel: string, yLabel: string): void {
    this.plot?.destroy();
    this.plot = null;
    if (!series.length) return;
    const tables = series.map((s) => [s.x, s.y] as unknown as uPlot.AlignedData);
    const data = tables.length === 1 ? tables[0] : uPlot.join(tables);
    const axis = { stroke: '#94a3b8', grid: { stroke: '#1e293b' }, ticks: { stroke: '#334155' }, labelSize: 18 };
    this.plot = new uPlot(
      {
        ...this.size(),
        scales: { x: { time: false } },
        axes: [
          { ...axis, label: xLabel },
          { ...axis, label: yLabel, size: 56 },
        ],
        series: [
          { label: xLabel, value: (_u, v) => (v === null ? '–' : v.toFixed(1)) },
          ...series.map((s) => ({
            label: s.label,
            stroke: s.colour,
            width: 1.25,
            dash: s.dashed ? [6, 4] : undefined,
            points: { show: false },
            value: (_u: uPlot, v: number | null) => (v === null || v === undefined ? '–' : v.toPrecision(4)),
          })),
        ],
      },
      data,
      this.el,
    );
  }

  /** uPlot's height excludes its legend row. */
  private size() {
    return { width: Math.max(100, this.el.clientWidth), height: Math.max(80, this.el.clientHeight - 32) };
  }
}
