import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { GridResultDto, RayPathsAnimationDto, ResultDto, SimMethod, WaveSliceAnimationDto } from '../core/api/dto';
import { describeError } from '../core/api/problem';
import { SIMULATIONS_API } from '../core/api/simulations.api';
import { EditorStore } from '../editor/editor.store';
import { SimulationsStore } from '../simulate/simulations.store';
import type { HeatLayer, RayData, WaveData } from './result-types';
import {
  Band,
  BlobArray,
  Metric,
  decodeBlob,
  focusedRange,
  gridSlice,
  heatAvailable,
  rayDuration,
  sharedRange,
  waveReference,
} from './result-data';

export type ShowMode = 'heatmap' | 'animation';
export type ResultMap = Partial<Record<SimMethod, ResultDto>>;

export type { HeatLayer, RayData, WaveData } from './result-types';

export const METHODS: SimMethod[] = ['Geometric', 'Wave'];
/** Playback speeds relative to real time. */
export const SPEEDS = [1 / 1000, 1 / 250, 1 / 100];
const CACHE_BYTES = 256 * 1024 * 1024;

/** Results mode (spec §8): the chosen run, its results and arrays, and the view settings. */
@Injectable({ providedIn: 'root' })
export class ResultsStore {
  private readonly api = inject(SIMULATIONS_API);
  private readonly sims = inject(SimulationsStore);
  private readonly editor = inject(EditorStore);

  // --- View settings ---
  readonly shown = signal<ReadonlySet<SimMethod>>(new Set(METHODS));
  readonly metric = signal<Metric>('spl');
  readonly band = signal<Band>(3);
  readonly show = signal<ShowMode>('heatmap');
  readonly smooth = signal(true);
  readonly focusScale = signal(false);
  readonly contours = signal(false);
  readonly opacity = signal(0.9);
  readonly showFurniture = signal(true);
  readonly showPaths = signal(false);
  readonly playing = signal(false);
  readonly speed = signal(SPEEDS[2]);
  readonly timeMs = signal(0);

  // --- Run ---
  readonly active = computed(() => this.editor.mode() === 'results');
  /** Runs of the version on screen with at least one finished job, newest first. */
  readonly runs = computed(() =>
    this.sims
      .runViews()
      .filter((r) => r.versionNo === this.sims.versionNo() && r.jobs.some((j) => j.status === 'Succeeded')),
  );
  readonly run = computed(() => this.runs().find((r) => r.runId === this.sims.selectedRunId()) ?? this.runs()[0] ?? null);
  /** Finished job ids as a string, so live progress updates don't reload anything. */
  private readonly jobKey = computed(() =>
    (this.run()?.jobs ?? [])
      .filter((j) => j.status === 'Succeeded')
      .map((j) => j.jobId)
      .join(','),
  );

  readonly results = signal<ResultMap>({});
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  /** The run's Wave result staircases an angled wall (BE §8.1 `approximateGeometry`). */
  readonly waveApproximate = computed(() => this.results().Wave?.approximateGeometry === true);

  // --- Layers ---
  /** Every available method's heatmap, whether toggled on or not (so the scale is stable). */
  readonly heat = signal<readonly HeatLayer[]>([]);
  readonly layersLoading = signal(false);
  private readonly arrays = computed(() => this.heat().map(l => l.values));
  readonly fullRange = computed(() => sharedRange(this.arrays()));
  private readonly focusRange = computed(() => focusedRange(this.arrays()));
  readonly range = computed(() => this.focusScale() ? this.focusRange() ?? this.fullRange() : this.fullRange());
  readonly wave = signal<WaveData | null>(null);
  readonly rays = signal<RayData | null>(null);
  readonly durationMs = computed(() => {
    const w = this.wave()?.anim;
    return Math.max(w ? (w.frames - 1) * w.frameIntervalMs : 0, this.rays()?.durationMs ?? 0);
  });

  private readonly cache = new Map<string, { bytes: number; data: Promise<BlobArray> }>();
  private resultsGen = 0;
  private heatGen = 0;
  private animGen = 0;

  constructor() {
    effect(() => {
      const ids = this.active() ? this.jobKey() : null;
      if (ids !== null) untracked(() => void this.loadResults(ids ? ids.split(',') : []));
    });
    effect(() => {
      const on = this.active() && this.show() === 'heatmap';
      const [results, metric, band] = [this.results(), this.metric(), this.band()];
      if (on) untracked(() => void this.loadHeat(results, metric, band));
    });
    effect(() => {
      const on = this.active() && this.show() === 'animation';
      const results = this.results();
      if (on) untracked(() => void this.loadAnimations(results));
    });
    effect(() => {
      if (!this.active() || this.show() !== 'animation') this.playing.set(false);
    });
  }

  selectRun(runId: string): void {
    this.sims.selectedRunId.set(runId);
  }

  toggle(m: SimMethod): void {
    this.shown.update((s) => {
      const next = new Set(s);
      if (!next.delete(m)) next.add(m);
      return next;
    });
  }

  setMetric(m: Metric): void {
    this.metric.set(m);
    if (m !== 'spl' && this.band() === 'all') this.band.set(3);
  }

  togglePlay(): void {
    if (!this.playing() && this.timeMs() >= this.durationMs()) this.timeMs.set(0);
    this.playing.update((p) => !p);
  }

  /** Why a method can't be shown right now, or null. */
  unavailable(m: SimMethod): string | null {
    const r = this.results()[m];
    if (!r) return this.loading() ? 'Loading…' : 'This run has no finished result for this method';
    if (this.show() === 'animation' || heatAvailable(r, this.metric(), this.band())) return null;
    if (m === 'Wave') return `FDTD valid up to ${Math.round(r.validUpToHz)} Hz`;
    return 'No data for this metric and band';
  }

  /** A result array, fetched once and kept in memory (results are immutable). */
  blob(r: ResultDto, name: string): Promise<BlobArray> {
    const key = `${r.jobId}/${name}`;
    const hit = this.cache.get(key);
    if (hit) {
      this.cache.delete(key); // re-insert: most recently used last
      this.cache.set(key, hit);
      return hit.data;
    }
    const info = r.blobs.find((b) => b.name === name);
    if (!info) return Promise.reject(new Error(`The result has no array named ${name}`));
    const data = firstValueFrom(this.api.blob(r.jobId, name)).then((buf) => decodeBlob(buf, info));
    this.cache.set(key, { bytes: info.bytes, data });
    data.catch(() => this.cache.delete(key));
    this.evict();
    return data;
  }

  private evict(): void {
    let total = 0;
    for (const e of this.cache.values()) total += e.bytes;
    for (const [key, e] of this.cache) {
      if (total <= CACHE_BYTES || this.cache.size <= 1) return;
      this.cache.delete(key);
      total -= e.bytes;
    }
  }

  private async loadResults(jobIds: string[]): Promise<void> {
    const gen = ++this.resultsGen;
    const have = Object.values(this.results());
    if (have.length === jobIds.length && have.every((r) => jobIds.includes(r.jobId))) {
      this.loading.set(false);
      return;
    }
    // Keep what still belongs to this run (its second job may just have finished).
    const kept = have.filter((r) => jobIds.includes(r.jobId));
    if (kept.length !== have.length) {
      this.results.set(byMethod(kept));
      this.timeMs.set(0);
      this.playing.set(false);
    }
    this.error.set(null);
    if (!jobIds.length) {
      this.loading.set(false);
      return;
    }
    this.loading.set(true);
    const missing = jobIds.filter((id) => !kept.some((r) => r.jobId === id));
    const settled = await Promise.allSettled(missing.map((id) => firstValueFrom(this.api.result(id))));
    if (gen !== this.resultsGen) return;
    const loaded = settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : []));
    const failed = settled.find((s) => s.status === 'rejected');
    this.results.set(byMethod([...kept, ...loaded]));
    if (failed) this.error.set(describeError(failed.reason, 'Could not load the results'));
    this.loading.set(false);
  }

  retry(): void {
    void this.loadResults(this.jobKey() ? this.jobKey().split(',') : []);
  }

  private async loadHeat(results: ResultMap, metric: Metric, band: Band): Promise<void> {
    const gen = ++this.heatGen;
    this.layersLoading.set(true);
    try {
      const layers = await Promise.all(
        METHODS.map(async (method): Promise<HeatLayer | null> => {
          const r = results[method];
          if (!r || !heatAvailable(r, metric, band)) return null;
          const name = metric === 'sti' ? r.grid.stiBlob! : r.grid.metricBlobs[metric];
          const [data, mask] = await Promise.all([this.blob(r, name), this.blob(r, r.grid.maskBlob)]);
          const cells = r.grid.nx * r.grid.nz;
          return { method, grid: r.grid, values: gridSlice(data, mask, cells, metric === 'sti' ? null : band) };
        }),
      );
      if (gen === this.heatGen) this.heat.set(layers.filter((l) => l !== null));
    } catch (err) {
      if (gen !== this.heatGen) return;
      this.heat.set([]);
      this.error.set(describeError(err, 'Could not load the heatmap'));
    } finally {
      if (gen === this.heatGen) this.layersLoading.set(false);
    }
  }

  private async loadAnimations(results: ResultMap): Promise<void> {
    const gen = ++this.animGen;
    try {
      const loaded = await Promise.all(Object.values(results).map((r) => this.loadAnimation(r)));
      if (gen !== this.animGen) return;
      this.wave.set(loaded.find((a) => a !== null && 'scale' in a) ?? null);
      this.rays.set(loaded.find((a) => a !== null && 'durationMs' in a) ?? null);
    } catch (err) {
      if (gen !== this.animGen) return;
      this.wave.set(null);
      this.rays.set(null);
      this.error.set(describeError(err, 'Could not load the animation'));
    }
  }

  private async loadAnimation(r: ResultDto): Promise<WaveData | RayData | null> {
    const anim = r.animation;
    switch (anim.kind) {
      case 'WaveSlice': {
        const [data, scale] = await Promise.all([this.blob(r, anim.blob), this.blob(r, anim.scaleBlob)]);
        return { anim, data, scale, reference: waveReference(data, scale, anim.nx * anim.nz, anim.frames) };
      }
      case 'RayPaths': {
        const data = await this.blob(r, anim.blob);
        return { anim, data, durationMs: rayDuration(data) * 1000 };
      }
      default:
        return null;
    }
  }
}

function byMethod(list: readonly ResultDto[]): ResultMap {
  return Object.fromEntries(list.map((r) => [r.method, r]));
}
