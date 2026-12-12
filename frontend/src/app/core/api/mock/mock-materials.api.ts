import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { MATERIAL_LIBRARY } from '../../../acoustics/material-library';
import { CreateMaterialRequest, MaterialDto } from '../dto';
import type { MaterialsApi } from '../materials.api';
import { readMock, respond, writeMock } from './mock-storage';

/** The built-in materials, from the shared cited library (same values as the backend seed). */
export const MOCK_BUILT_IN_MATERIALS: MaterialDto[] = MATERIAL_LIBRARY.materials.map((m) => ({
  id: m.id,
  name: m.name,
  category: m.category,
  absorption: [...m.absorption],
  scattering: m.scattering,
  builtIn: true,
}));

@Injectable({ providedIn: 'root' })
export class MockMaterialsApi implements MaterialsApi {
  private custom: MaterialDto[] = readMock<MaterialDto[]>('materials', []);

  /** Everything visible to the mock user, synchronously (the mock rooms API validates with it). */
  all(): MaterialDto[] {
    return [...MOCK_BUILT_IN_MATERIALS, ...this.custom];
  }

  list(): Observable<MaterialDto[]> {
    return respond(this.all(), 50);
  }

  create(req: CreateMaterialRequest): Observable<MaterialDto> {
    const created: MaterialDto = { ...req, id: crypto.randomUUID(), builtIn: false };
    this.custom = [...this.custom, created];
    writeMock('materials', this.custom);
    return respond(created, 50);
  }
}
