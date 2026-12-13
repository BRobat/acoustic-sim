import { RoomTypeId, isRoomTypeId } from '../acoustics/targets';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { GeometryDto, VersionSummaryDto } from '../core/api/dto';
import { describeError, httpStatus, validationIssues } from '../core/api/problem';
import { ROOMS_API } from '../core/api/rooms.api';
import { MaterialsStore } from '../core/materials.store';
import { DialogService } from '../core/ui/dialog.service';
import { ToastService } from '../core/ui/toast.service';
import { EditorStore } from './editor.store';
import { RoomDoc, roomFromJson, roomToJson } from './room-model';

export type SessionStatus = 'idle' | 'loading' | 'ready' | 'notFound' | 'error';

export const MAX_ROOM_NAME = 200;

/** Drops fields the backend ignores (heatmap spacing is per run, not per geometry). */
export function fromServer(geometry: GeometryDto): RoomDoc {
  return { ...roomFromJson(geometry), heatmap: { heightM: geometry.heatmap.heightM } };
}

/**
 * The open room on the server (spec §6.2): loading, saving new versions, 409/422
 * handling, renaming, and viewing older versions read-only.
 */
@Injectable({ providedIn: 'root' })
export class RoomSessionService {
  private readonly api = inject(ROOMS_API);
  private readonly store = inject(EditorStore);
  private readonly materials = inject(MaterialsStore);
  private readonly toast = inject(ToastService);
  private readonly dialogs = inject(DialogService);

  readonly roomId = signal<string | null>(null);
  readonly status = signal<SessionStatus>('idle');
  readonly latestVersionNo = signal<number | null>(null);
  readonly versions = signal<readonly VersionSummaryDto[]>([]);
  /** The older version being viewed read-only, or null when editing the latest. */
  readonly viewingVersionNo = signal<number | null>(null);
  readonly saving = signal(false);

  /** The latest version's document, kept to return from a read-only view. */
  private latestDoc: RoomDoc | null = null;
  /** Ignores responses from a room that's no longer open. */
  private generation = 0;

  readonly canSave = computed(
    () =>
      this.status() === 'ready' &&
      this.viewingVersionNo() === null &&
      !this.saving() &&
      this.store.dirty() &&
      this.store.blockingIssues().length === 0,
  );

  /** Why Save is disabled, for its tooltip. */
  readonly saveBlockedReason = computed(() => {
    if (this.status() !== 'ready') return 'The room is not loaded';
    if (this.viewingVersionNo() !== null) return 'Older versions are read-only';
    if (this.saving()) return 'Saving…';
    if (!this.store.dirty()) return 'No unsaved changes';
    const n = this.store.blockingIssues().length;
    if (n) return `Fix ${n === 1 ? 'the issue' : `${n} issues`} first`;
    return null;
  });

  /** Opens a room: the latest version, or `versionNo` read-only if it's an older one. */
  async open(id: string, versionNo?: number | null): Promise<void> {
    const gen = ++this.generation;
    this.roomId.set(id);
    this.status.set('loading');
    this.viewingVersionNo.set(null);
    this.versions.set([]);
    try {
      const room = await firstValueFrom(this.api.get(id));
      if (gen !== this.generation) return;
      const doc = fromServer(room.geometry);
      this.latestDoc = doc;
      this.latestVersionNo.set(room.latestVersionNo);
      this.store.reset(doc, {
        saved: true,
        versionNo: room.latestVersionNo,
        name: room.name,
        roomType: isRoomTypeId(room.roomType) ? room.roomType : null,
      });
      this.status.set('ready');
      void this.refreshVersions();
      if (versionNo && versionNo !== room.latestVersionNo) await this.viewVersion(versionNo);
    } catch (err) {
      if (gen !== this.generation) return;
      this.status.set(httpStatus(err) === 404 ? 'notFound' : 'error');
      if (httpStatus(err) !== 404) this.toast.error(describeError(err, 'Could not load the room'));
    }
  }

  close(): void {
    this.generation++;
    this.roomId.set(null);
    this.status.set('idle');
    this.latestDoc = null;
  }

  async refreshVersions(): Promise<void> {
    const id = this.roomId();
    if (!id) return;
    const gen = this.generation;
    try {
      const list = await firstValueFrom(this.api.listVersions(id));
      if (gen === this.generation)
        this.versions.set([...list].sort((a, b) => b.versionNo - a.versionNo));
    } catch {
      // The dropdown just stays as it was.
    }
  }

  /** Saves the working document as a new version. Resolves true when saved. */
  async save(): Promise<boolean> {
    const id = this.roomId();
    const base = this.store.versionNo();
    if (!id || base === null || !this.canSave()) return false;
    return this.saveAs(id, this.store.room(), base);
  }

  private async saveAs(id: string, doc: RoomDoc, basedOnVersionNo: number): Promise<boolean> {
    const gen = this.generation;
    this.saving.set(true);
    try {
      const { versionNo } = await firstValueFrom(
        this.api.saveVersion(id, { geometry: roomToJson(doc), basedOnVersionNo }),
      );
      if (gen !== this.generation) return false;
      this.store.markSaved(doc, versionNo);
      this.latestDoc = doc;
      this.latestVersionNo.set(versionNo);
      this.toast.show(`Saved version ${versionNo}`, 'success');
      void this.refreshVersions();
      return true;
    } catch (err) {
      if (gen !== this.generation) return false;
      const status = httpStatus(err);
      if (status === 409) return this.resolveConflict(id, doc);
      const issues = validationIssues(err);
      if (issues.length) {
        this.store.serverIssues.set(issues);
        this.toast.error(
          `The server rejected the room: ${issues.map((i) => i.message).join('; ')}`,
        );
      } else {
        this.toast.error(describeError(err, 'Could not save'));
      }
      return false;
    } finally {
      this.saving.set(false);
    }
  }

  /** 409: a newer version exists (another tab saved). */
  private async resolveConflict(id: string, doc: RoomDoc): Promise<boolean> {
    const choice = await this.dialogs.open({
      title: 'A newer version exists',
      message:
        'Someone (maybe another tab) saved this room after you opened it.\n' +
        'Reload the latest version and lose your changes, or save yours on top as a new version.',
      actions: [
        { id: 'cancel', label: 'Cancel' },
        { id: 'reload', label: 'Reload latest' },
        { id: 'save', label: 'Save anyway as new version', kind: 'primary' },
      ],
    });
    if (choice === 'reload') {
      await this.open(id);
      return false;
    }
    if (choice !== 'save') return false;
    try {
      const room = await firstValueFrom(this.api.get(id));
      return this.saveAs(id, doc, room.latestVersionNo);
    } catch (err) {
      this.toast.error(describeError(err, 'Could not save'));
      return false;
    }
  }

  /** Renames the room right away (names aren't versioned). */
  async rename(name: string): Promise<void> {
    const id = this.roomId();
    const trimmed = name.trim().slice(0, MAX_ROOM_NAME);
    const previous = this.store.roomName();
    if (!id || !trimmed || trimmed === previous) return;
    this.store.roomName.set(trimmed);
    try {
      await firstValueFrom(this.api.rename(id, trimmed));
    } catch (err) {
      this.store.roomName.set(previous);
      this.toast.error(describeError(err, 'Could not rename the room'));
    }
  }

  /** Sets what the room is used for, saved right away when a room is open (room metadata, not versioned). */
  async setRoomType(roomType: RoomTypeId): Promise<void> {
    const previous = this.store.roomType();
    if (roomType === previous) return;
    this.store.roomType.set(roomType);
    const id = this.roomId();
    if (!id || this.status() !== 'ready') return; // the demo, or no room on the server
    try {
      await firstValueFrom(this.api.setRoomType(id, roomType));
    } catch (err) {
      this.store.roomType.set(previous);
      this.toast.error(describeError(err, 'Could not save the room type'));
    }
  }

  /** Shows an older version read-only (or returns to the latest). */
  async viewVersion(versionNo: number): Promise<void> {
    const id = this.roomId();
    if (!id) return;
    if (versionNo === this.latestVersionNo()) {
      this.backToLatest();
      return;
    }
    if (!(await this.confirmDiscard())) return;
    const gen = this.generation;
    try {
      const v = await firstValueFrom(this.api.getVersion(id, versionNo));
      if (gen !== this.generation) return;
      this.materials.addSnapshot(v.materialsSnapshot);
      const doc = fromServer(v.geometry);
      this.store.reset(doc, {
        saved: true,
        versionNo: v.versionNo,
        readOnly: true,
        roomType: this.store.roomType(), // metadata, the same for every version
      });
      this.viewingVersionNo.set(v.versionNo);
    } catch (err) {
      this.toast.error(describeError(err, `Could not load version ${versionNo}`));
    }
  }

  /** Asks before throwing away unsaved edits. Resolves true when it's fine to go on. */
  async confirmDiscard(): Promise<boolean> {
    if (!this.roomId() || !this.store.dirty() || this.store.readOnly()) return true;
    return this.dialogs.confirm(
      'Discard unsaved changes?',
      'Your changes to this room have not been saved.',
      'Discard changes',
      'danger',
    );
  }

  backToLatest(): void {
    if (!this.latestDoc) return;
    this.store.reset(this.latestDoc, {
      saved: true,
      versionNo: this.latestVersionNo(),
      roomType: this.store.roomType(),
    });
    this.viewingVersionNo.set(null);
  }

  /** Copies the viewed older version into the editor as an unsaved draft on top of the latest. */
  restore(): void {
    const old = this.store.room();
    if (this.viewingVersionNo() === null || !this.latestDoc) return;
    this.backToLatest();
    this.store.apply(() => structuredClone(old));
  }
}
