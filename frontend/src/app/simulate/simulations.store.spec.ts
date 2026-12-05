import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { DEFAULT_ROOM_MATERIALS } from '../core/api/built-in-materials';
import { MockRoomsApi } from '../core/api/mock/mock-rooms.api';
import { MockSimulationsApi } from '../core/api/mock/mock-simulations.api';
import { AuthService } from '../core/auth/auth.service';
import { RealtimeService } from '../core/realtime/realtime.service';
import { DialogService } from '../core/ui/dialog.service';
import { ToastService } from '../core/ui/toast.service';
import { EditorStore } from '../editor/editor.store';
import { RoomSessionService } from '../editor/room-session.service';
import { createDefaultRoom, setHeight } from '../editor/room-model';
import { ESTIMATE_DEBOUNCE_MS, SimulationsStore } from './simulations.store';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('SimulationsStore (against the mock API)', () => {
  let sims: MockSimulationsApi;
  let store: SimulationsStore;
  let editor: EditorStore;
  let session: RoomSessionService;

  /** Lets effects run and timers fire. */
  async function settle(ms = 0): Promise<void> {
    TestBed.tick();
    await sleep(ms);
    TestBed.tick();
  }

  async function until(cond: () => boolean, timeoutMs = 3000): Promise<void> {
    const end = Date.now() + timeoutMs;
    while (!cond()) {
      if (Date.now() > end) throw new Error('timed out');
      await settle(10);
    }
  }

  beforeEach(async () => {
    localStorage.clear();
    TestBed.configureTestingModule({});
    sims = TestBed.inject(MockSimulationsApi);
    sims.speed = 0.01;
    await TestBed.inject(AuthService).ensure();
    TestBed.inject(RealtimeService);
    store = TestBed.inject(SimulationsStore);
    editor = TestBed.inject(EditorStore);
    session = TestBed.inject(RoomSessionService);
    const rooms = TestBed.inject(MockRoomsApi);
    const { id } = await firstValueFrom(rooms.create({ name: 'Lab', geometry: createDefaultRoom(DEFAULT_ROOM_MATERIALS) }));
    await session.open(id);
    editor.mode.set('simulate');
    await settle();
  });

  afterEach(() => sims.ngOnDestroy());

  it('estimates after the debounce, for the requested methods only', async () => {
    await settle(ESTIMATE_DEBOUNCE_MS + 200);
    const est = store.estimate();
    expect(est?.wave?.cells).toBeGreaterThan(0);
    expect(est?.wave?.approximateGeometry).toBe(false);
    expect(est?.geometric?.rays).toBe(100_000);
    expect(store.limitsDisabled()).toBe(true);

    store.toggleMethod('Wave');
    store.setOverride('rayCount', '5000');
    await settle(ESTIMATE_DEBOUNCE_MS + 200);
    expect(store.estimate()?.wave).toBeNull();
    expect(store.limits()?.enabled).toBe(false);
    expect(store.estimate()?.geometric?.rays).toBe(5000);
  });

  it('invalid Advanced values block the request', () => {
    store.setOverride('heatmapSpacingM', '9');
    expect(store.parsedOverrides().errors.heatmapSpacingM).toBe('At most 5');
    expect(store.request()).toBeNull();
    expect(store.canRun()).toBe(false);
    store.setOverride('heatmapSpacingM', '');
    expect(store.request()).not.toBeNull();
  });

  it('runs both methods and follows them to completion with live updates', async () => {
    await until(() => store.canRun());
    const toast = vi.spyOn(TestBed.inject(ToastService), 'show');
    expect(await store.run()).toBe(true);
    expect(store.runViews()[0].jobs.map((j) => j.method).sort()).toEqual(['Geometric', 'Wave']);

    await until(() => store.runViews()[0].jobs.some((j) => j.status === 'Running'));
    await until(() => store.runViews()[0].jobs.every((j) => j.status === 'Succeeded'));
    await until(() => toast.mock.calls.length >= 2);
    expect(toast.mock.calls.map((c) => c[0]).sort()).toEqual(['Rays finished', 'Wave (FDTD) finished']);

    toast.mock.calls[0][3]!.run();
    expect(editor.mode()).toBe('results');
    expect(store.selectedRunId()).toBe(store.runViews()[0].runId);
  });

  it('saves unsaved edits first, after confirming, and runs on the new version', async () => {
    editor.apply((d) => setHeight(d, 4));
    await until(() => store.canRun());
    vi.spyOn(TestBed.inject(DialogService), 'confirm').mockResolvedValue(true);
    expect(await store.run()).toBe(true);
    expect(editor.versionNo()).toBe(2);
    expect(store.runViews()[0].versionNo).toBe(2);
  });

  it('does nothing when saving first is declined', async () => {
    editor.apply((d) => setHeight(d, 4));
    await until(() => store.canRun());
    vi.spyOn(TestBed.inject(DialogService), 'confirm').mockResolvedValue(false);
    expect(await store.run()).toBe(false);
    expect(store.runViews()).toEqual([]);
    expect(editor.dirty()).toBe(true);
  });

  it('cancels a queued job', async () => {
    sims.speed = 1; // keep the first job busy
    await until(() => store.canRun());
    await store.run();
    const queued = () => store.runViews()[0].jobs.find((j) => j.status === 'Queued');
    await until(() => !!queued() && store.runViews()[0].jobs.some((j) => j.status === 'Running'));
    const id = queued()!.jobId;
    await store.cancel(id);
    await until(() => store.runViews()[0].jobs.find((j) => j.jobId === id)?.status === 'Cancelled');
  });

  it('reports the active-job limit (429) when limits are on', async () => {
    sims.limitsEnabled = true;
    sims.speed = 1;
    store.preset.set('Draft');
    await until(() => store.canRun() && !store.limitsDisabled());
    expect(await store.run()).toBe(true);
    const error = vi.spyOn(TestBed.inject(ToastService), 'error');
    await until(() => store.canRun());
    expect(await store.run()).toBe(false);
    expect(error).toHaveBeenCalledWith('You can have at most 2 queued or running jobs');
  });
});
