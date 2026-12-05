import { HttpClient } from '@angular/common/http';
import { Injectable, InjectionToken, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { CreateMaterialRequest, MaterialDto } from './dto';
import { MockMaterialsApi } from './mock/mock-materials.api';

export interface MaterialsApi {
  list(): Observable<MaterialDto[]>;
  create(req: CreateMaterialRequest): Observable<MaterialDto>;
}

@Injectable({ providedIn: 'root' })
export class HttpMaterialsApi implements MaterialsApi {
  private readonly http = inject(HttpClient);

  list(): Observable<MaterialDto[]> {
    return this.http.get<MaterialDto[]>('/api/materials');
  }

  create(req: CreateMaterialRequest): Observable<MaterialDto> {
    return this.http.post<MaterialDto>('/api/materials', req);
  }
}

export const MATERIALS_API = new InjectionToken<MaterialsApi>('MATERIALS_API', {
  providedIn: 'root',
  factory: () => (environment.useMockApi ? inject(MockMaterialsApi) : inject(HttpMaterialsApi)),
});
