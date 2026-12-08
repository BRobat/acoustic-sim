import { Injectable, OnDestroy, inject } from '@angular/core';
import { Observable, Subject } from 'rxjs';
import { RoomDoc, allWalls, floorArea, hasAngledWall, panelsStaircased, roomFromJson, roomShape } from '../../../editor/room-model';
import {
  EstimateDto,
  JobDto,
  JobEvent,
  JobStatus,
  LimitsDto,
  ResultDto,
  RunDto,
  RunStartedDto,
  SimMethod,
  SimOverrides,
  SimulationRequest,
} from '../dto';
import { SIM_PRESETS } from '../sim-presets';
import type { SimulationsApi } from '../simulations.api';
import { MockResult, generateMockResult } from './mock-results';
import { MockRoomsApi } from './mock-rooms.api';
import { fail, notFound, readMock, respond, writeMock } from './mock-storage';

const C = 343;
const PPW = 10;
const FDTD_UPDATES_PER_S = 1.5e9;
const RAYS_PER_S = 8_000;

/** Limits used when `limitsEnabled` is on (BE §6.7 defaults). */
const LIMITS = {
  maxActiveJobsPerUser: 2,
  maxFdtdCells: 60_000_000,
  maxRayCount: 1_000_000,
  maxIsmOrder: 3,
  maxIrSeconds: 4,
  maxHeatmapCells: 20_000,
  maxJobSeconds: 3600,
};

const TICK_MS = 500;

interface MockJob extends JobDto {
  /** How long the mock pretends this job takes, in seconds. */
  durationS: number;
  cancelRequested: boolean;
}

interface MockRun extends Omit<RunDto, 'jobs'> {
  overrides?: SimOverrides;
  jobs: MockJob[];
}

const isActive = (s: JobStatus) => s === 'Queued' || s === 'Running';

/**
 * In-memory simulations API with a pretend worker: one job at a time, progress
 * events every 500 ms, cancel at the next tick. Like a Development backend, limits
 * are off unless `limitsEnabled` is set.
 */
@Injectable({ providedIn: 'root' })
export class MockSimulationsApi implements SimulationsApi, OnDestroy {
  private readonly rooms = inject(MockRoomsApi);

  /** Server → client events, as the SignalR hub would push them. */
  readonly events = new Subject<JobEvent>();
  limitsEnabled = false;
  /** Scales the pretend job durations (tests make it tiny). */
  speed = 1;

  private runs: MockRun[] = readMock<MockRun[]>('runs', []);
  private readonly results = new Map<string, MockResult>();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor() {
    if (this.runs.some((r) => r.jobs.some((j) => isActive(j.status)))) this.startWorker();
  }

  ngOnDestroy(): void {
    this.stopWorker();
  }

  limits(): Observable<LimitsDto> {
    return respond({ enabled: this.limitsEnabled, ...LIMITS });
  }

  private versionDoc(req: SimulationRequest): RoomDoc | null {
    const geometry = this.rooms.findVersion(req.roomId, req.versionNo)?.geometry;
    return geometry ? roomFromJson(geometry) : null;
  }

  estimate(req: SimulationRequest): Observable<EstimateDto> {
    const doc = this.versionDoc(req);
    if (!doc) return notFound('/api/simulations/estimate');
    return respond(this.computeEstimate(doc, req), 120);
  }

  run(req: SimulationRequest): Observable<RunStartedDto> {
    const url = '/api/simulations';
    const doc = this.versionDoc(req);
    if (!doc) return notFound(url);
    if (!req.methods.length) return fail(url, 400, { title: 'At least one method is required' });
    const est = this.computeEstimate(doc, req);
    if (this.limitsEnabled) {
      if (est.wave?.withinLimits === false || est.geometric?.withinLimits === false) {
        return fail(url, 422, {
          type: 'https://acoustic-sim/errors/limit',
          title: 'Run exceeds a limit',
          detail: est.warnings.join(' ') || 'The run is over a size limit',
        });
      }
      const active = this.runs.flatMap((r) => r.jobs).filter((j) => isActive(j.status)).length;
      if (active + req.methods.length > LIMITS.maxActiveJobsPerUser) {
        return fail(url, 429, {
          type: 'https://acoustic-sim/errors/too-many-jobs',
          title: 'Too many active jobs',
          detail: `You can have at most ${LIMITS.maxActiveJobsPerUser} queued or running jobs`,
        });
      }
    }
    const now = new Date().toISOString();
    const runId = crypto.randomUUID();
    const jobs: MockJob[] = req.methods.map((method) => ({
      jobId: crypto.randomUUID(),
      runId,
      method,
      status: 'Queued',
      progress: 0,
      stage: 'queued',
      createdAt: now,
      durationS: this.mockDuration(method, est),
      cancelRequested: false,
    }));
    this.runs = [{ runId, roomId: req.roomId, versionNo: req.versionNo, preset: req.preset, createdAt: now, overrides: req.overrides, jobs }, ...this.runs];
    this.persist();
    for (const j of jobs) this.emitStatus(j);
    this.startWorker();
    return respond({ runId, jobs: jobs.map(({ jobId, method, status }) => ({ jobId, method, status })) }, 80);
  }

  list(roomId: string, versionNo?: number): Observable<RunDto[]> {
    const runs = this.runs
      .filter((r) => r.roomId === roomId && (versionNo === undefined || r.versionNo === versionNo))
      .map(({ overrides: _o, ...r }) => ({ ...r, jobs: r.jobs.map(toDto) }));
    return respond(runs);
  }

  getJob(jobId: string): Observable<JobDto> {
    const j = this.findJob(jobId);
    return j ? respond(toDto(j)) : notFound(`/api/simulations/jobs/${jobId}`);
  }

  cancel(jobId: string): Observable<void> {
    const j = this.findJob(jobId);
    if (!j) return notFound(`/api/simulations/jobs/${jobId}/cancel`);
    if (isActive(j.status)) {
      j.cancelRequested = true;
      if (j.status === 'Queued') this.finish(j, 'Cancelled');
      this.persist();
    }
    return respond(undefined);
  }

  result(jobId: string): Observable<ResultDto> {
    const r = this.resultOf(jobId);
    return r ? respond(r.metadata) : notFound(`/api/simulations/jobs/${jobId}/result`);
  }

  blob(jobId: string, name: string): Observable<ArrayBuffer> {
    const data = this.resultOf(jobId)?.blobs.get(name);
    return data ? respond(data) : notFound(`/api/simulations/jobs/${jobId}/result/blobs/${name}`);
  }

  /** Results are regenerated on demand (they are deterministic), so nothing big is persisted. */
  private resultOf(jobId: string): MockResult | null {
    const cached = this.results.get(jobId);
    if (cached) return cached;
    const run = this.runs.find((r) => r.jobs.some((j) => j.jobId === jobId));
    const job = run?.jobs.find((j) => j.jobId === jobId);
    const version = run && this.rooms.findVersion(run.roomId, run.versionNo);
    if (!run || !version || job?.status !== 'Succeeded') return null;
    const settings = { ...SIM_PRESETS[run.preset], ...run.overrides };
    const result = generateMockResult(version, jobId, job.method, settings);
    this.results.set(jobId, result);
    return result;
  }

  // --- Estimate (BE §7.6, with made-up throughput) ---

  private computeEstimate(doc: RoomDoc, req: SimulationRequest): EstimateDto {
    const s = { ...SIM_PRESETS[req.preset], ...req.overrides };
    const area = floorArea(doc);
    const volume = roomShape(doc).volume;
    const sources = Math.max(1, doc.sources.length);
    const warnings: string[] = [];
    const lim = this.limitsEnabled;
    if (!lim) warnings.push('Limits disabled (Development)');

    const irLength = lim ? Math.min(s.irLengthS, LIMITS.maxIrSeconds) : s.irLengthS;
    if (lim && s.irLengthS > LIMITS.maxIrSeconds) warnings.push(`IR length capped at ${LIMITS.maxIrSeconds} s`);
    let spacing = s.heatmapSpacingM;
    while (lim && area / (spacing * spacing) > LIMITS.maxHeatmapCells) spacing *= 1.25;
    if (spacing !== s.heatmapSpacingM) warnings.push(`Heatmap spacing coarsened to ${spacing.toFixed(2)} m`);

    const est: EstimateDto = { wave: null, geometric: null, warnings };
    if (req.methods.includes('Wave')) {
      const dx = C / (s.fdtdGridMaxHz * PPW);
      const cells = Math.round(volume / dx ** 3);
      const dt = dx / (C * Math.sqrt(3));
      const steps = Math.round(irLength / dt);
      const withinLimits = !lim || cells <= LIMITS.maxFdtdCells;
      if (!withinLimits) warnings.push(`FDTD grid has ${fmt(cells)} cells; the limit is ${fmt(LIMITS.maxFdtdCells)}`);
      est.wave = {
        gridDx: round(dx, 4),
        cells,
        memoryMb: Math.round((cells * 16) / 1e6),
        steps,
        estSeconds: Math.round((cells * steps * sources) / FDTD_UPDATES_PER_S),
        validUpToHz: Math.round((s.fdtdGridMaxHz * 2) / 3),
        approximateGeometry: hasAngledWall(doc) || panelsStaircased(doc),
        withinLimits,
      };
    }
    if (req.methods.includes('Geometric')) {
      const n = allWalls(doc).length + 2;
      let images = 0;
      for (let k = 1; k <= s.ismOrder; k++) images += n * (n - 1) ** (k - 1);
      const withinLimits = !lim || (s.rayCount <= LIMITS.maxRayCount && s.ismOrder <= LIMITS.maxIsmOrder);
      if (lim && s.rayCount > LIMITS.maxRayCount) warnings.push(`Ray count is over the limit of ${fmt(LIMITS.maxRayCount)}`);
      if (lim && s.ismOrder > LIMITS.maxIsmOrder) warnings.push(`ISM order is over the limit of ${LIMITS.maxIsmOrder}`);
      est.geometric = {
        rays: s.rayCount,
        ismImages: images * sources,
        estSeconds: Math.max(1, Math.round((s.rayCount * sources * irLength) / RAYS_PER_S / 10)),
        withinLimits,
      };
    }
    return est;
  }

  private mockDuration(method: SimMethod, est: EstimateDto): number {
    const real = method === 'Wave' ? (est.wave?.estSeconds ?? 10) : (est.geometric?.estSeconds ?? 5);
    return Math.min(20, Math.max(4, real / 10)) * this.speed;
  }

  // --- Pretend worker ---

  private startWorker(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), TICK_MS * this.speed);
  }

  private stopWorker(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private tick(): void {
    const all = this.runs.flatMap((r) => r.jobs);
    let job = all.find((j) => j.status === 'Running');
    if (!job) {
      job = all.filter((j) => j.status === 'Queued').sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
      if (!job) {
        this.stopWorker();
        return;
      }
      job.status = 'Running';
      job.startedAt = new Date().toISOString();
    }
    if (job.cancelRequested) {
      this.finish(job, 'Cancelled');
      return;
    }
    job.progress = Math.min(1, job.progress + (TICK_MS * this.speed) / 1000 / job.durationS);
    job.stage = stageFor(job.method, job.progress);
    if (job.progress >= 1) {
      this.finish(job, 'Succeeded');
      return;
    }
    this.persist();
    this.emitStatus(job);
  }

  private finish(job: MockJob, status: JobStatus): void {
    job.status = status;
    job.finishedAt = new Date().toISOString();
    job.stage = status === 'Succeeded' ? 'done' : status.toLowerCase();
    if (status === 'Succeeded') job.progress = 1;
    this.persist();
    this.emitStatus(job);
    if (status === 'Succeeded') {
      this.events.next({ type: 'jobCompleted', payload: { jobId: job.jobId, runId: job.runId, method: job.method } });
    }
  }

  private emitStatus(j: MockJob): void {
    const remaining = j.status === 'Running' ? Math.max(0, Math.round((1 - j.progress) * j.durationS)) : null;
    this.events.next({
      type: 'jobStatus',
      payload: { jobId: j.jobId, runId: j.runId, status: j.status, progress: j.progress, stage: j.stage, etaSeconds: remaining },
    });
  }

  private findJob(jobId: string): MockJob | undefined {
    for (const r of this.runs) for (const j of r.jobs) if (j.jobId === jobId) return j;
    return undefined;
  }

  private persist(): void {
    writeMock('runs', this.runs);
  }
}

function toDto(j: MockJob): JobDto {
  const { durationS: _d, cancelRequested: _c, ...dto } = j;
  return dto;
}

function stageFor(method: SimMethod, p: number): string {
  if (method === 'Geometric') return p < 0.15 ? 'ism' : p < 0.85 ? 'tracing rays' : p < 0.95 ? 'computing metrics' : 'writing results';
  if (p < 0.1) return 'voxelizing';
  if (p < 0.85) return `time stepping ${Math.round(((p - 0.1) / 0.75) * 100)}%`;
  return p < 0.95 ? 'computing metrics' : 'writing results';
}

const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;
const fmt = (n: number) => n.toLocaleString('en-US');

