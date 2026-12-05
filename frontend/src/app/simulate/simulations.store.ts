import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  EstimateDto,
  JobDto,
  JobStatus,
  LimitsDto,
  RunDto,
  SimMethod,
  SimOverrides,
  SimPreset,
  SimulationRequest,
} from '../core/api/dto';
import { describeError, httpStatus, problemOf } from '../core/api/problem';
import { OVERRIDE_RANGES } from '../core/api/sim-presets';
import { SIMULATIONS_API } from '../core/api/simulations.api';
import { RealtimeService } from '../core/realtime/realtime.service';
import { DialogService } from '../core/ui/dialog.service';
import { ToastService } from '../core/ui/toast.service';
import { EditorStore } from '../editor/editor.store';
import { RoomSessionService } from '../editor/room-session.service';

export const ESTIMATE_DEBOUNCE_MS = 400;
export const LIMITS_DISABLED_WARNING = 'Limits disabled (Development)';

export type OverrideKey = keyof SimOverrides;

export const METHOD_LABEL: Record<SimMethod, string> = { Geometric: 'Rays', Wave: 'Wave (FDTD)' };

/** A job as shown in the list: REST data with the latest pushed status on top. */
export interface JobView extends JobDto {
  etaSeconds: number | null;
  cancelling: boolean;
}

export interface RunView extends Omit<RunDto, 'jobs'> {
  jobs: JobView[];
}

export const isActive = (s: JobStatus) => s === 'Queued' || s === 'Running';
const isTerminal = (s: JobStatus) => !isActive(s);

/**
 * Simulate mode (spec §7): run settings, the debounced cost estimate, starting and
 * cancelling runs, and the room's job list kept live by the realtime service.
 */
@Injectable({ providedIn: 'root' })
export class SimulationsStore {
  private readonly api = inject(SIMULATIONS_API);
  private readonly realtime = inject(RealtimeService);
  private readonly session = inject(RoomSessionService);
  private readonly editor = inject(EditorStore);
  private readonly dialogs = inject(DialogService);
  private readonly toast = inject(ToastService);

  // --- Settings ---
  readonly methods = signal<ReadonlySet<SimMethod>>(new Set<SimMethod>(['Geometric', 'Wave']));
  readonly preset = signal<SimPreset>('Standard');
  /** Raw Advanced inputs; empty means "use the preset value". */
  readonly overrideInputs = signal<Partial<Record<OverrideKey, string>>>({});

  readonly parsedOverrides = computed(() => {
    const overrides: SimOverrides = {};
    const errors: Partial<Record<OverrideKey, string>> = {};
    for (const [k, raw] of Object.entries(this.overrideInputs()) as [OverrideKey, string | undefined][]) {
      const text = raw?.trim();
      if (!text) continue;
      const v = Number(text);
      const r = OVERRIDE_RANGES[k];
      if (!Number.isFinite(v)) errors[k] = 'Not a number';
      else if (r.integer && !Number.isInteger(v)) errors[k] = 'Must be a whole number';
      else if (v < r.min) errors[k] = `At least ${r.min}`;
      else if (r.max !== undefined && v > r.max) errors[k] = `At most ${r.max}`;
      else overrides[k] = v;
    }
    return { overrides, errors, valid: Object.keys(errors).length === 0 };
  });

  /** The version runs and estimates use: the one on screen, or the saved base of unsaved edits. */
  readonly versionNo = computed(() => (this.session.status() === 'ready' ? this.editor.versionNo() : null));

  readonly request = computed<SimulationRequest | null>(() => {
    const roomId = this.session.roomId();
    const versionNo = this.versionNo();
    const methods = (['Geometric', 'Wave'] as const).filter((m) => this.methods().has(m));
    const { overrides, valid } = this.parsedOverrides();
    if (!roomId || versionNo === null || !methods.length || !valid) return null;
    return {
      roomId,
      versionNo,
      methods,
      preset: this.preset(),
      ...(Object.keys(overrides).length ? { overrides } : {}),
    };
  });

  // --- Estimate ---
  readonly estimate = signal<EstimateDto | null>(null);
  readonly estimating = signal(false);
  readonly estimateError = signal<string | null>(null);

  /** The server's run limits, loaded when Simulate mode first opens. */
  readonly limits = signal<LimitsDto | null>(null);

  readonly limitsDisabled = computed(() => this.estimate()?.warnings.includes(LIMITS_DISABLED_WARNING) ?? false);
  readonly overLimit = computed(() => {
    const e = this.estimate();
    if (!e || this.limitsDisabled()) return false;
    return e.wave?.withinLimits === false || e.geometric?.withinLimits === false;
  });

  // --- Runs ---
  private readonly runs = signal<readonly RunDto[]>([]);
  readonly runsLoading = signal(false);
  readonly starting = signal(false);
  private readonly cancelling = signal<ReadonlySet<string>>(new Set());
  /** The run Results mode shows (step 7). */
  readonly selectedRunId = signal<string | null>(null);

  readonly runViews = computed<RunView[]>(() => {
    const live = this.realtime.jobs();
    const cancelling = this.cancelling();
    return this.runs().map((run) => ({
      ...run,
      jobs: run.jobs.map((job) => {
        const pushed = live.get(job.jobId);
        // A terminal REST state is final; otherwise the pushed status is newer.
        const merged = pushed && !isTerminal(job.status) ? { ...job, ...pick(pushed) } : job;
        return {
          ...merged,
          etaSeconds: pushed && isActive(merged.status) ? (pushed.etaSeconds ?? null) : null,
          cancelling: cancelling.has(job.jobId) && isActive(merged.status),
        };
      }),
    }));
  });

  readonly activeJobCount = computed(() =>
    this.runViews().reduce((n, r) => n + r.jobs.filter((j) => isActive(j.status)).length, 0),
  );

  readonly canRun = computed(
    () =>
      this.request() !== null &&
      !this.starting() &&
      !this.overLimit() &&
      !this.estimating() &&
      this.estimateError() === null &&
      this.editor.blockingIssues().length === 0 &&
      !this.session.saving(),
  );

  private estimateTimer: ReturnType<typeof setTimeout> | null = null;
  private limitsLoading = false;
  private estimateGen = 0;
  private reloadTimer: ReturnType<typeof setTimeout> | null = null;
  private runsGen = 0;
  private latestLoad: Promise<void> = Promise.resolve();

  constructor() {
    // Debounced estimate whenever the request changes, but only while Simulate mode is open.
    effect(() => {
      const req = this.request();
      const visible = this.editor.mode() === 'simulate';
      untracked(() => {
        this.scheduleEstimate(visible ? req : null);
        if (visible && req) void this.loadLimits();
      });
    });

    // Job list for the open room.
    effect(() => {
      const roomId = this.session.roomId();
      const ready = this.session.status() === 'ready';
      untracked(() => {
        if (roomId && ready) void this.loadRuns();
        else if (!roomId) this.clearRuns();
      });
    });

    this.realtime.resync.subscribe(() => void this.loadRuns());
    this.realtime.completed.subscribe(async (e) => {
      // Refresh first: a fast job can finish before its run shows up in the list.
      await this.loadRuns();
      const known = this.runs().some((r) => r.runId === e.runId);
      this.toast.show(
        `${METHOD_LABEL[e.method]} finished`,
        'success',
        8000,
        known ? { label: 'View results', run: () => void this.viewResults(e.runId) } : undefined,
      );
    });
    this.realtime.failed.subscribe((e) => {
      const job = this.runs()
        .flatMap((r) => r.jobs)
        .find((j) => j.jobId === e.jobId);
      this.toast.error(`${job ? METHOD_LABEL[job.method] : 'Simulation'} failed: ${e.error}`);
      this.scheduleReload();
    });
  }

  // --- Settings actions ---

  toggleMethod(m: SimMethod): void {
    this.methods.update((s) => {
      const next = new Set(s);
      if (next.has(m)) next.delete(m);
      else next.add(m);
      return next;
    });
  }

  setOverride(key: OverrideKey, raw: string): void {
    this.overrideInputs.update((o) => ({ ...o, [key]: raw }));
  }

  resetOverrides(): void {
    this.overrideInputs.set({});
  }

  // --- Estimate ---

  private async loadLimits(): Promise<void> {
    if (this.limits() || this.limitsLoading) return;
    this.limitsLoading = true;
    try {
      this.limits.set(await firstValueFrom(this.api.limits()));
    } catch {
      // Display only: the hints stay hidden and the next change retries.
    } finally {
      this.limitsLoading = false;
    }
  }

  private scheduleEstimate(req: SimulationRequest | null): void {
    if (this.estimateTimer) clearTimeout(this.estimateTimer);
    const gen = ++this.estimateGen;
    if (!req) {
      this.estimating.set(false);
      return;
    }
    this.estimating.set(true);
    this.estimateTimer = setTimeout(async () => {
      try {
        const est = await firstValueFrom(this.api.estimate(req));
        if (gen !== this.estimateGen) return;
        this.estimate.set(est);
        this.estimateError.set(null);
      } catch (err) {
        if (gen !== this.estimateGen) return;
        this.estimate.set(null);
        this.estimateError.set(problemMessages(err) ?? describeError(err, 'Could not estimate the cost'));
      } finally {
        if (gen === this.estimateGen) this.estimating.set(false);
      }
    }, ESTIMATE_DEBOUNCE_MS);
  }

  // --- Runs ---

  /** Reloads the job list. A call that a newer one supersedes resolves when the newest finishes. */
  loadRuns(): Promise<void> {
    const p = this.fetchRuns();
    this.latestLoad = p;
    return p;
  }

  private async fetchRuns(): Promise<void> {
    const roomId = this.session.roomId();
    if (!roomId) return;
    const gen = ++this.runsGen;
    this.runsLoading.set(true);
    try {
      const runs = await firstValueFrom(this.api.list(roomId));
      if (gen !== this.runsGen) return this.latestLoad;
      this.runs.set(runs);
      this.realtime.forget(runs.flatMap((r) => r.jobs.filter((j) => isTerminal(j.status)).map((j) => j.jobId)));
    } catch {
      // Keep what we have; the next event or reconnect retries.
    } finally {
      if (gen === this.runsGen) this.runsLoading.set(false);
    }
  }

  private clearRuns(): void {
    this.runsGen++;
    this.latestLoad = Promise.resolve();
    this.runs.set([]);
    this.selectedRunId.set(null);
  }

  private scheduleReload(): void {
    if (this.reloadTimer) clearTimeout(this.reloadTimer);
    this.reloadTimer = setTimeout(() => void this.loadRuns(), 300);
  }

  /**
   * Starts a run. Unsaved edits are saved first, after confirming (spec §6.2).
   * Resolves true when the run was queued.
   */
  async run(): Promise<boolean> {
    if (!this.canRun()) return false;
    this.starting.set(true);
    try {
      if (this.editor.dirty() && !this.editor.readOnly()) {
        const next = (this.session.latestVersionNo() ?? 0) + 1;
        const ok = await this.dialogs.confirm(
          'Save and run?',
          `The room has unsaved changes. Save them as version ${next} and run the simulation on it?`,
          `Save as v${next} and run`,
        );
        if (!ok || !(await this.session.save())) return false;
      }
      const req = this.request();
      if (!req) return false;
      const started = await firstValueFrom(this.api.run(req));
      const now = new Date().toISOString();
      // Show the new jobs straight away; the list reload fills in the details.
      this.runs.update((runs) => [
        {
          runId: started.runId,
          roomId: req.roomId,
          versionNo: req.versionNo,
          preset: req.preset,
          createdAt: now,
          jobs: started.jobs.map((j) => ({ ...j, runId: started.runId, progress: 0, stage: 'queued', createdAt: now })),
        },
        ...runs.filter((r) => r.runId !== started.runId),
      ]);
      this.scheduleReload();
      return true;
    } catch (err) {
      const status = httpStatus(err);
      if (status === 429) {
        this.toast.error(problemOf(err)?.detail ?? 'Too many active jobs. Wait for one to finish or cancel it.');
      } else {
        this.toast.error(problemMessages(err) ?? describeError(err, 'Could not start the simulation'));
      }
      return false;
    } finally {
      this.starting.set(false);
    }
  }

  async cancel(jobId: string): Promise<void> {
    this.cancelling.update((s) => new Set(s).add(jobId));
    try {
      await firstValueFrom(this.api.cancel(jobId));
      this.scheduleReload();
    } catch (err) {
      this.cancelling.update((s) => {
        const next = new Set(s);
        next.delete(jobId);
        return next;
      });
      this.toast.error(describeError(err, 'Could not cancel the job'));
    }
  }

  /** Opens Results mode on a run, switching to the version it was made for if needed. */
  async viewResults(runId: string): Promise<void> {
    const run = this.runs().find((r) => r.runId === runId);
    if (run && run.versionNo !== this.versionNo()) {
      await this.session.viewVersion(run.versionNo);
      if (run.versionNo !== this.versionNo()) return; // declined, or it failed to load
    }
    this.selectedRunId.set(runId);
    this.editor.placement.set(null);
    this.editor.mode.set('results');
  }
}

function pick(e: { status: JobStatus; progress: number; stage: string }) {
  return { status: e.status, progress: e.progress, stage: e.stage };
}

/** Messages of a 422 (domain errors or a limit), joined for a toast. */
function problemMessages(err: unknown): string | null {
  if (httpStatus(err) !== 422) return null;
  const p = problemOf(err);
  const list = p?.errors?.map((e) => e.message).filter(Boolean);
  if (list?.length) return list.join('; ');
  return p?.detail ?? p?.title ?? null;
}
