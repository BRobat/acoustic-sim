import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { DEFAULT_ROOM_MATERIALS } from '../core/api/built-in-materials';
import { SimMethod, SimPreset } from '../core/api/dto';
import { MockRoomsApi } from '../core/api/mock/mock-rooms.api';
import { MockSimulationsApi } from '../core/api/mock/mock-simulations.api';
import { AuthService } from '../core/auth/auth.service';
import { EditorStore } from '../editor/editor.store';
import { RoomSessionService } from '../editor/room-session.service';
import { createDefaultRoom, setHeight } from '../editor/room-model';
import { SimulationsStore } from '../simulate/simulations.store';
import { ResultsStore } from './results.store';

describe('ResultsStore (against the mock API)', () => {
  let api: MockSimulationsApi;
  let store: ResultsStore;
  let editor: EditorStore;
  let session: RoomSessionService;
  let sims: SimulationsStore;

  async function until(cond: () => boolean, timeoutMs = 4000): Promise<void> {
    const end = Date.now() + timeoutMs;
    while (!cond()) {
      if (Date.now() > end) throw new Error('timed out');
      TestBed.tick();
      await new Promise((r) => setTimeout(r, 10));
      TestBed.tick();
    }
  }

  async function simulate(methods: SimMethod[], preset: SimPreset = 'Draft'): Promise<string> {
    const req = { roomId: session.roomId()!, versionNo: editor.versionNo()!, methods, preset };
    const { runId } = await firstValueFrom(api.run(req));
    const finished = async () =>
      (await firstValueFrom(api.list(req.roomId))).find((r) => r.runId === runId)!.jobs.every((j) => j.status === 'Succeeded');
    while (!(await finished()));
    await sims.loadRuns();
    return runId;
  }

  beforeEach(async () => {
    localStorage.clear();
    TestBed.configureTestingModule({});
    api = TestBed.inject(MockSimulationsApi);
    api.speed = 0.01;
    await TestBed.inject(AuthService).ensure();
    sims = TestBed.inject(SimulationsStore);
    store = TestBed.inject(ResultsStore);
    editor = TestBed.inject(EditorStore);
    session = TestBed.inject(RoomSessionService);
    const geometry = createDefaultRoom(DEFAULT_ROOM_MATERIALS);
    const { id } = await firstValueFrom(TestBed.inject(MockRoomsApi).create({ name: 'Lab', geometry }));
    await session.open(id);
    await until(() => session.status() === 'ready');
  });

  afterEach(() => api.ngOnDestroy());

  it('loads both methods and their heatmaps, and greys out invalid FDTD bands', async () => {
    await simulate(['Geometric', 'Wave']);
    editor.mode.set('results');
    store.band.set(0);
    await until(() => store.heat().length === 2);
    expect(store.heat()[0].values.length).toBe(12 * 8); // 6 × 4 m at 0.5 m
    expect(store.range()!.max).toBeGreaterThan(store.range()!.min);
    expect(store.waveApproximate()).toBe(false);

    store.band.set(5);
    await until(() => store.heat().length === 1);
    expect(store.unavailable('Geometric')).toBeNull();
    expect(store.unavailable('Wave')).toBe('FDTD valid up to 467 Hz');
    store.setMetric('sti');
    await until(() => store.heat().length === 1);
    expect(store.heat()[0].method).toBe('Geometric');
  });

  it('loads both animations with one shared duration', async () => {
    await simulate(['Geometric', 'Wave']);
    editor.mode.set('results');
    store.show.set('animation');
    await until(() => store.wave() !== null && store.rays() !== null);
    expect(store.durationMs()).toBeCloseTo(200, 1);
    expect(store.unavailable('Wave')).toBeNull();
  });

  it('every array has the size its metadata says', async () => {
    const runId = await simulate(['Geometric', 'Wave']);
    for (const job of sims.runViews().find((r) => r.runId === runId)!.jobs) {
      const result = await firstValueFrom(api.result(job.jobId));
      for (const info of result.blobs) {
        const data = await store.blob(result, info.name);
        expect(data.length).toBe(info.shape.reduce((a, b) => a * b, 1));
      }
      expect(store.blob(result, result.grid.maskBlob)).toBe(store.blob(result, result.grid.maskBlob)); // cached
    }
  });

  it('only lists runs of the version on screen; viewing an older run switches version', async () => {
    const runId = await simulate(['Geometric']);
    editor.apply((d) => setHeight(d, 4));
    await session.save();
    expect(store.runs()).toEqual([]);
    await sims.viewResults(runId);
    expect(session.viewingVersionNo()).toBe(1);
    expect(editor.mode()).toBe('results');
    expect(store.run()?.runId).toBe(runId);
  });
});
