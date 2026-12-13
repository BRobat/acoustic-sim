import { isRoomTypeId } from '../../../acoustics/targets';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { allLoops, leaves, roomFromJson, validate } from '../../../editor/room-model';
import {
  CreateRoomRequest,
  CreateRoomResponse,
  GeometryDto,
  MaterialSnapshotDto,
  ProblemDetails,
  RoomDto,
  RoomSummaryDto,
  SaveVersionRequest,
  SaveVersionResponse,
  VersionDto,
  VersionSummaryDto,
} from '../dto';
import type { RoomsApi } from '../rooms.api';
import { MockMaterialsApi } from './mock-materials.api';
import { fail, notFound, readMock, respond, writeMock } from './mock-storage';

interface MockRoom {
  id: string;
  name: string;
  roomType?: string | null;
  createdAt: string;
  updatedAt: string;
  versions: VersionDto[];
}

/**
 * In-memory rooms API, persisted to localStorage. It behaves like the backend where
 * the editor can tell: 404 for unknown ids, 422 from the same validation rules,
 * 409 for a stale `basedOnVersionNo`.
 */
@Injectable({ providedIn: 'root' })
export class MockRoomsApi implements RoomsApi {
  private readonly materials = inject(MockMaterialsApi);
  private rooms: MockRoom[] = readMock<MockRoom[]>('rooms', []);

  list(): Observable<RoomSummaryDto[]> {
    const list = [...this.rooms]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((r) => ({
        id: r.id,
        name: r.name,
        roomType: r.roomType ?? null,
        latestVersionNo: latest(r).versionNo,
        updatedAt: r.updatedAt,
      }));
    return respond(list);
  }

  create(req: CreateRoomRequest): Observable<CreateRoomResponse> {
    const url = '/api/rooms';
    const invalid = this.validationProblem(req.geometry);
    if (invalid) return fail(url, 422, invalid);
    if (req.roomType != null && !isRoomTypeId(req.roomType))
      return fail(url, 422, roomTypeProblem(req.roomType));
    const now = new Date().toISOString();
    const room: MockRoom = {
      id: crypto.randomUUID(),
      name: req.name,
      roomType: req.roomType ?? null,
      createdAt: now,
      updatedAt: now,
      versions: [this.version(1, req.geometry, now)],
    };
    this.rooms = [...this.rooms, room];
    this.persist();
    return respond({ id: room.id, versionNo: 1 });
  }

  get(id: string): Observable<RoomDto> {
    const r = this.find(id);
    if (!r) return notFound(`/api/rooms/${id}`);
    const { id: rid, name, createdAt, updatedAt } = r;
    const v = latest(r);
    return respond({
      id: rid,
      name,
      roomType: r.roomType ?? null,
      latestVersionNo: v.versionNo,
      createdAt,
      updatedAt,
      geometry: v.geometry,
    });
  }

  rename(id: string, name: string): Observable<void> {
    const r = this.find(id);
    if (!r) return notFound(`/api/rooms/${id}`);
    r.name = name;
    r.updatedAt = new Date().toISOString();
    this.persist();
    return respond(undefined);
  }

  setRoomType(id: string, roomType: string): Observable<void> {
    const r = this.find(id);
    if (!r) return notFound(`/api/rooms/${id}`);
    if (!isRoomTypeId(roomType)) return fail(`/api/rooms/${id}`, 422, roomTypeProblem(roomType));
    r.roomType = roomType;
    r.updatedAt = new Date().toISOString();
    this.persist();
    return respond(undefined);
  }

  delete(id: string): Observable<void> {
    if (!this.find(id)) return notFound(`/api/rooms/${id}`);
    this.rooms = this.rooms.filter((r) => r.id !== id);
    this.persist();
    return respond(undefined);
  }

  listVersions(id: string): Observable<VersionSummaryDto[]> {
    const r = this.find(id);
    if (!r) return notFound(`/api/rooms/${id}/versions`);
    return respond(
      r.versions.map((v) => ({
        versionNo: v.versionNo,
        createdAt: v.createdAt,
        hasResults: false,
      })),
    );
  }

  getVersion(id: string, versionNo: number): Observable<VersionDto> {
    const v = this.find(id)?.versions.find((x) => x.versionNo === versionNo);
    if (!v) return notFound(`/api/rooms/${id}/versions/${versionNo}`);
    return respond(v);
  }

  saveVersion(id: string, req: SaveVersionRequest): Observable<SaveVersionResponse> {
    const url = `/api/rooms/${id}/versions`;
    const r = this.find(id);
    if (!r) return notFound(url);
    const head = latest(r).versionNo;
    if (req.basedOnVersionNo !== head) {
      return fail(url, 409, {
        type: 'https://acoustic-sim/errors/conflict',
        title: 'Conflict',
        detail: `Version ${head} has been saved since version ${req.basedOnVersionNo}`,
      });
    }
    const invalid = this.validationProblem(req.geometry);
    if (invalid) return fail(url, 422, invalid);
    const now = new Date().toISOString();
    r.versions.push(this.version(head + 1, req.geometry, now));
    r.updatedAt = now;
    this.persist();
    return respond({ versionNo: head + 1 });
  }

  /** For the other mock APIs: a saved version, if it exists. */
  findVersion(roomId: string, versionNo: number): VersionDto | undefined {
    return this.find(roomId)?.versions.find((v) => v.versionNo === versionNo);
  }

  private validationProblem(geometry: GeometryDto): ProblemDetails | null {
    const errors = validate(roomFromJson(geometry), this.materials.all()).filter((i) => i.blocking);
    if (!errors.length) return null;
    return {
      type: 'https://acoustic-sim/errors/validation',
      title: 'Room geometry is invalid',
      errors: errors.map(({ code, message, ids }) => ({ code, message, ids: [...ids] })),
    };
  }

  private version(versionNo: number, geometry: GeometryDto, createdAt: string): VersionDto {
    const doc = roomFromJson(geometry);
    const walls = allLoops(doc).flatMap((l) => l.walls);
    const panels = [...leaves(doc.floor), ...leaves(doc.ceiling)];
    const used = new Set([
      ...panels.map((p) => p.materialId),
      ...walls.map((w) => w.materialId),
      ...doc.furniture.map((f) => f.materialId),
    ]);
    const materialsSnapshot: MaterialSnapshotDto[] = this.materials
      .all()
      .filter((m) => used.has(m.id))
      .map(({ id, name, absorption, scattering }) => ({ id, name, absorption, scattering }));
    return { versionNo, createdAt, geometry: structuredClone(geometry), materialsSnapshot };
  }

  private find(id: string): MockRoom | undefined {
    return this.rooms.find((r) => r.id === id);
  }

  private persist(): void {
    writeMock('rooms', this.rooms);
  }
}

/** Same answer as the backend for an unknown room type. */
function roomTypeProblem(roomType: string): ProblemDetails {
  return {
    type: 'https://acoustic-sim/errors/validation',
    title: 'Room is invalid',
    errors: [{ code: 'room.unknown_type', message: `Unknown room type '${roomType}'`, ids: [] }],
  };
}

function latest(r: MockRoom): VersionDto {
  return r.versions[r.versions.length - 1];
}
