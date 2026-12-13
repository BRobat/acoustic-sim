import { TestBed } from '@angular/core/testing';
import { firstValueFrom, throwError } from 'rxjs';
import { DEFAULT_ROOM_MATERIALS } from '../core/api/built-in-materials';
import { MockRoomsApi } from '../core/api/mock/mock-rooms.api';
import { DialogService } from '../core/ui/dialog.service';
import { EditorStore } from './editor.store';
import { createDefaultRoom, isRejection, setHeight, setSurfaceMaterial } from './room-model';
import { RoomSessionService } from './room-session.service';

describe('RoomSessionService (against the mock API)', () => {
  let api: MockRoomsApi;
  let store: EditorStore;
  let session: RoomSessionService;
  let dialogs: DialogService;
  let roomId: string;

  beforeEach(async () => {
    localStorage.clear();
    TestBed.configureTestingModule({});
    api = TestBed.inject(MockRoomsApi);
    store = TestBed.inject(EditorStore);
    session = TestBed.inject(RoomSessionService);
    dialogs = TestBed.inject(DialogService);
    roomId = (
      await firstValueFrom(
        api.create({ name: 'Lab', geometry: createDefaultRoom(DEFAULT_ROOM_MATERIALS) }),
      )
    ).id;
    await session.open(roomId);
  });

  const answer = (id: string | null) => vi.spyOn(dialogs, 'open').mockResolvedValue(id);

  it('opens the latest version clean', () => {
    expect(session.status()).toBe('ready');
    expect(store.roomName()).toBe('Lab');
    expect(store.versionNo()).toBe(1);
    expect(store.dirty()).toBe(false);
    expect(session.canSave()).toBe(false);
  });

  it('room type: null until chosen, saved right away as metadata, kept across versions', async () => {
    expect(store.roomType()).toBeNull();
    await session.setRoomType('bedroom');
    expect(store.roomType()).toBe('bedroom');
    expect((await firstValueFrom(api.get(roomId))).roomType).toBe('bedroom');
    // Not versioned: saving geometry does not touch it, and reopening restores it.
    store.apply((d) => setHeight(d, 4));
    expect(await session.save()).toBe(true);
    await session.open(roomId);
    expect(store.roomType()).toBe('bedroom');
    await session.viewVersion(1);
    expect(store.roomType()).toBe('bedroom');
  });

  it('room type: a failed save reverts it', async () => {
    vi.spyOn(api, 'setRoomType').mockReturnValue(throwError(() => new Error('offline')));
    await session.setRoomType('cafe');
    expect(store.roomType()).toBeNull();
  });

  it('saves an edit as the next version', async () => {
    store.apply((d) => setHeight(d, 4));
    expect(session.canSave()).toBe(true);
    expect(await session.save()).toBe(true);
    expect(store.versionNo()).toBe(2);
    expect(store.dirty()).toBe(false);
    const room = await firstValueFrom(api.get(roomId));
    expect(room.latestVersionNo).toBe(2);
    expect(room.geometry.height).toBe(4);
  });

  it('409: "Save anyway" saves on top of the newer version', async () => {
    await firstValueFrom(api.saveVersion(roomId, { geometry: store.room(), basedOnVersionNo: 1 })); // other tab
    store.apply((d) => setHeight(d, 4));
    const dialog = answer('save');
    expect(await session.save()).toBe(true);
    expect(dialog).toHaveBeenCalledOnce();
    expect(store.versionNo()).toBe(3);
    expect(store.dirty()).toBe(false);
  });

  it('409: "Reload latest" discards local changes', async () => {
    const taller = setHeight(store.room(), 5);
    if (isRejection(taller)) throw new Error(taller.reason);
    await firstValueFrom(api.saveVersion(roomId, { geometry: taller, basedOnVersionNo: 1 }));
    store.apply((d) => setHeight(d, 4));
    answer('reload');
    expect(await session.save()).toBe(false);
    expect(store.room().height).toBe(5);
    expect(store.versionNo()).toBe(2);
    expect(store.dirty()).toBe(false);
  });

  it('422: server issues block saving until the next edit', async () => {
    // Materials aren't loaded in this test, so only the server knows the id is unknown.
    const floor = store.room().floor.id;
    store.apply((d) => setSurfaceMaterial(d, floor, 'deleted-material'));
    expect(await session.save()).toBe(false);
    expect(store.serverIssues().map((i) => i.code)).toEqual(['material.not_found']);
    expect(store.issueIds().has(floor)).toBe(true);
    expect(session.canSave()).toBe(false);

    store.apply((d) => setSurfaceMaterial(d, floor, DEFAULT_ROOM_MATERIALS.floorMaterialId));
    expect(store.serverIssues()).toEqual([]);
  });

  it('views an older version read-only and restores it as a draft', async () => {
    store.apply((d) => setHeight(d, 4));
    await session.save();
    await session.viewVersion(1);

    expect(store.readOnly()).toBe(true);
    expect(store.room().height).toBe(3);
    expect(store.apply((d) => setHeight(d, 6))).toBe(false);

    session.restore();
    expect(store.readOnly()).toBe(false);
    expect(store.room().height).toBe(3);
    expect(store.versionNo()).toBe(2); // the draft is based on the latest
    expect(store.dirty()).toBe(true);
    store.undo();
    expect(store.room().height).toBe(4);
    expect(store.dirty()).toBe(false);
  });

  it('asks before leaving unsaved changes for an older version', async () => {
    store.apply((d) => setHeight(d, 4));
    await session.save();
    store.apply((d) => setHeight(d, 5));
    answer('cancel');
    await session.viewVersion(1);
    expect(store.readOnly()).toBe(false);
    expect(store.room().height).toBe(5);
  });

  it('reports an unknown room as not found', async () => {
    await session.open('nope');
    expect(session.status()).toBe('notFound');
  });
});
