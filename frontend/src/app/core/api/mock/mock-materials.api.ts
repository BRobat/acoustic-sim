import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { BUILT_IN } from '../built-in-materials';
import { CreateMaterialRequest, MaterialDto } from '../dto';
import type { MaterialsApi } from '../materials.api';
import { readMock, respond, writeMock } from './mock-storage';

/** Typical published absorption values; good enough for development. */
export const MOCK_BUILT_IN_MATERIALS: MaterialDto[] = [
  m(BUILT_IN.concrete, 'Concrete (painted)', 'Wall', [0.01, 0.01, 0.02, 0.02, 0.02, 0.02], 0.05),
  m(BUILT_IN.brick, 'Brick', 'Wall', [0.03, 0.03, 0.03, 0.04, 0.05, 0.07], 0.2),
  m(BUILT_IN.plasterboard, 'Plasterboard on studs', 'Wall', [0.29, 0.1, 0.05, 0.04, 0.07, 0.09], 0.1),
  m(BUILT_IN.glass, 'Glass (window)', 'Glazing', [0.35, 0.25, 0.18, 0.12, 0.07, 0.04], 0.05),
  m(BUILT_IN.woodPanel, 'Wood panel', 'Wall', [0.28, 0.22, 0.17, 0.09, 0.1, 0.11], 0.1),
  m(BUILT_IN.carpet, 'Carpet on concrete', 'Floor', [0.02, 0.06, 0.14, 0.37, 0.6, 0.65], 0.2),
  m(BUILT_IN.curtain, 'Heavy curtain', 'Absorber', [0.07, 0.31, 0.49, 0.75, 0.7, 0.6], 0.3),
  m(BUILT_IN.ceilingTile, 'Acoustic ceiling tile', 'Ceiling', [0.5, 0.7, 0.6, 0.7, 0.7, 0.5], 0.2),
  m(BUILT_IN.mineralWool, 'Mineral wool panel 50 mm', 'Absorber', [0.15, 0.6, 0.9, 0.95, 0.95, 0.9], 0.2),
  m(BUILT_IN.audience, 'Audience / upholstered seats', 'Absorber', [0.6, 0.74, 0.88, 0.96, 0.93, 0.85], 0.6),
  m(BUILT_IN.parquet, 'Parquet', 'Floor', [0.04, 0.04, 0.07, 0.06, 0.06, 0.07], 0.1),
];

function m(id: string, name: string, category: string, absorption: number[], scattering: number): MaterialDto {
  return { id, name, category, absorption, scattering, builtIn: true };
}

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
