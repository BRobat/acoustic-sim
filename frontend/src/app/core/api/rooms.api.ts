import { HttpClient } from '@angular/common/http';
import { Injectable, InjectionToken, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import {
  CreateRoomRequest,
  CreateRoomResponse,
  RoomDto,
  RoomSummaryDto,
  SaveVersionRequest,
  SaveVersionResponse,
  VersionDto,
  VersionSummaryDto,
} from './dto';
import { MockRoomsApi } from './mock/mock-rooms.api';

/** Rooms and versions (BE §5.3). */
export interface RoomsApi {
  list(): Observable<RoomSummaryDto[]>;
  create(req: CreateRoomRequest): Observable<CreateRoomResponse>;
  get(id: string): Observable<RoomDto>;
  rename(id: string, name: string): Observable<void>;
  /** Room metadata, not versioned (like the name). */
  setRoomType(id: string, roomType: string): Observable<void>;
  delete(id: string): Observable<void>;
  listVersions(id: string): Observable<VersionSummaryDto[]>;
  getVersion(id: string, versionNo: number): Observable<VersionDto>;
  saveVersion(id: string, req: SaveVersionRequest): Observable<SaveVersionResponse>;
}

@Injectable({ providedIn: 'root' })
export class HttpRoomsApi implements RoomsApi {
  private readonly http = inject(HttpClient);

  list(): Observable<RoomSummaryDto[]> {
    return this.http.get<RoomSummaryDto[]>('/api/rooms');
  }

  create(req: CreateRoomRequest): Observable<CreateRoomResponse> {
    return this.http.post<CreateRoomResponse>('/api/rooms', req);
  }

  get(id: string): Observable<RoomDto> {
    return this.http.get<RoomDto>(`/api/rooms/${enc(id)}`);
  }

  rename(id: string, name: string): Observable<void> {
    return this.http.patch<void>(`/api/rooms/${enc(id)}`, { name });
  }

  setRoomType(id: string, roomType: string): Observable<void> {
    return this.http.patch<void>(`/api/rooms/${enc(id)}`, { roomType });
  }

  delete(id: string): Observable<void> {
    return this.http.delete<void>(`/api/rooms/${enc(id)}`);
  }

  listVersions(id: string): Observable<VersionSummaryDto[]> {
    return this.http.get<VersionSummaryDto[]>(`/api/rooms/${enc(id)}/versions`);
  }

  getVersion(id: string, versionNo: number): Observable<VersionDto> {
    return this.http.get<VersionDto>(`/api/rooms/${enc(id)}/versions/${versionNo}`);
  }

  saveVersion(id: string, req: SaveVersionRequest): Observable<SaveVersionResponse> {
    return this.http.post<SaveVersionResponse>(`/api/rooms/${enc(id)}/versions`, req);
  }
}

const enc = encodeURIComponent;

export const ROOMS_API = new InjectionToken<RoomsApi>('ROOMS_API', {
  providedIn: 'root',
  factory: () => (environment.useMockApi ? inject(MockRoomsApi) : inject(HttpRoomsApi)),
});
