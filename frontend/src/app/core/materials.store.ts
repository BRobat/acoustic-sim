import { Injectable, computed, inject, signal } from '@angular/core';
import { MATERIAL_LIBRARY } from '../acoustics/material-library';
import { firstValueFrom } from 'rxjs';
import { CreateMaterialRequest, MaterialDto, MaterialSnapshotDto } from './api/dto';
import { BUILT_IN } from './api/built-in-materials';
import { MATERIALS_API } from './api/materials.api';

/** Colours for built-in materials by their fixed id; anything else gets a stable hash colour. */
const BUILT_IN_COLOURS: Record<string, string> = {
  [BUILT_IN.concrete]: '#a8a8a3',
  [BUILT_IN.brick]: '#b5654a',
  [BUILT_IN.plasterboard]: '#d9d4c7',
  [BUILT_IN.glass]: '#8fc7d9',
  [BUILT_IN.woodPanel]: '#a67c52',
  [BUILT_IN.carpet]: '#6b7a8f',
  [BUILT_IN.curtain]: '#7d4f7a',
  [BUILT_IN.ceilingTile]: '#e8e6df',
  [BUILT_IN.mineralWool]: '#c9b98a',
  [BUILT_IN.audience]: '#8a4a4a',
  [BUILT_IN.parquet]: '#b88a5a',
  [BUILT_IN.plaster]: '#ece8df',
  [BUILT_IN.brickPainted]: '#e3ddd2',
  [BUILT_IN.concreteFloor]: '#9a9a96',
  [BUILT_IN.resilientFloor]: '#8c9a8a',
  [BUILT_IN.woodFloor]: '#a8784a',
  [BUILT_IN.carpetOnUnderlay]: '#5f6f86',
  [BUILT_IN.glassHeavy]: '#7fb8cc',
  [BUILT_IN.curtainLight]: '#b79ab4',
  [BUILT_IN.curtainMedium]: '#93668f',
  [BUILT_IN.glazedTile]: '#f2f2ee',
};

export function hashColour(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  const hue = ((h % 360) + 360) % 360;
  return `hsl(${hue}, 35%, 62%)`;
}

/** Holds the materials available to the user (built-in plus their own). */
@Injectable({ providedIn: 'root' })
export class MaterialsStore {
  private readonly api = inject(MATERIALS_API);

  readonly materials = signal<MaterialDto[]>([]);
  readonly loaded = signal(false);
  /**
   * Materials known only from version snapshots (e.g. since deleted). Used for names and
   * display; they are not offered in pickers and don't count as available for validation.
   */
  private readonly snapshots = signal<ReadonlyMap<string, MaterialDto>>(new Map());
  readonly byId = computed(() => {
    const map = new Map(this.snapshots());
    for (const m of this.materials()) map.set(m.id, m);
    return map;
  });

  private loading: Promise<void> | null = null;

  load(): Promise<void> {
    this.loading ??= firstValueFrom(this.api.list()).then((list) => {
      this.materials.set(list);
      this.loaded.set(true);
    });
    return this.loading;
  }

  /**
   * Offline mode (demo page, no sign-in): the built-in library only, from `shared/materials/library.json`. Does
   * nothing once the server list is loaded.
   */
  useLibrary(): void {
    if (this.loaded()) return;
    this.materials.set(
      MATERIAL_LIBRARY.materials.map((m) => ({
        id: m.id,
        name: m.name,
        category: m.category,
        absorption: [...m.absorption],
        scattering: m.scattering,
        builtIn: true,
      })),
    );
    this.loaded.set(true);
  }

  async create(req: CreateMaterialRequest): Promise<MaterialDto> {
    const created = await firstValueFrom(this.api.create(req));
    this.materials.update((list) => [...list, created]);
    return created;
  }

  addSnapshot(list: readonly MaterialSnapshotDto[]): void {
    const next = new Map(this.snapshots());
    for (const m of list) next.set(m.id, { ...m, category: 'Snapshot', builtIn: false });
    this.snapshots.set(next);
  }

  colour(materialId: string): string {
    return BUILT_IN_COLOURS[materialId] ?? hashColour(materialId);
  }

  name(materialId: string): string {
    return this.byId().get(materialId)?.name ?? 'Unknown material';
  }
}
