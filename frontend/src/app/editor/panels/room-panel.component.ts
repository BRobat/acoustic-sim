import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { FEATURES } from '../../core/features';
import { MaterialsStore } from '../../core/materials.store';
import { SettingsService } from '../../core/settings/settings.service';
import { NumberFieldComponent } from '../../core/ui/number-field.component';
import { EditorStore } from '../editor.store';
import {
  BANDS_HZ,
  Environment,
  Rejection,
  RoomDoc,
  SNAP_STEPS,
  bounds,
  geometryFitsSnap,
  setEnvironment,
  setHeatmapHeight,
  setHeight,
  setSnapStep,
  leaves,
  maxHeadroom,
  roomShape,
} from '../room-model';

interface EnvironmentPreset {
  name: string;
  backgroundNoiseDb: number[];
}

/** Background-noise presets (Lp per band, 125 … 4000 Hz). */
export const ENVIRONMENT_PRESETS: EnvironmentPreset[] = [
  { name: 'Recording studio', backgroundNoiseDb: [30, 23, 17, 13, 10, 8] },
  { name: 'Quiet office', backgroundNoiseDb: [40, 35, 30, 25, 20, 18] },
  { name: 'Classroom', backgroundNoiseDb: [44, 37, 31, 27, 24, 22] },
  { name: 'Open-plan office', backgroundNoiseDb: [50, 45, 40, 35, 30, 27] },
  { name: 'Restaurant', backgroundNoiseDb: [58, 55, 52, 49, 45, 40] },
];

/** Room-level properties (spec §3.5), shown when nothing is selected. */
@Component({
  selector: 'app-room-panel',
  imports: [NumberFieldComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './room-panel.component.html',
  styleUrl: './room-panel.component.css',
})
export class RoomPanelComponent {
  protected readonly features = FEATURES;
  protected readonly store = inject(EditorStore);
  protected readonly materials = inject(MaterialsStore);
  protected readonly settings = inject(SettingsService);

  protected readonly bands = BANDS_HZ;
  protected readonly presets = ENVIRONMENT_PRESETS;
  protected readonly setHeight = setHeight;
  protected readonly setSnapStep = setSnapStep;
  protected readonly setHeatmapHeight = setHeatmapHeight;

  protected readonly room = this.store.room;

  protected readonly stats = computed(() => {
    const doc = this.room();
    const b = bounds(doc.vertices);
    const shape = roomShape(doc);
    const r = (v: number) => Math.round(v * 100) / 100;
    return { width: r(b.maxX - b.minX), depth: r(b.maxZ - b.minZ), area: r(shape.floorArea), volume: r(shape.volume) };
  });

  /** The heatmap height is above the local floor, so it can go up to the tallest headroom. */
  protected readonly heatmapMax = computed(() => Math.floor(maxHeadroom(this.room()) * 10) / 10);

  /** The ceiling's material, or null when its panels use different ones. */
  protected readonly ceilingMaterial = computed(() => {
    const ids = new Set(leaves(this.room().ceiling).map((l) => l.materialId));
    return ids.size === 1 ? [...ids][0] : null;
  });

  protected readonly snapOptions = computed(() =>
    SNAP_STEPS.map((step) => ({ step, fits: geometryFitsSnap(this.room(), step) })),
  );

  protected readonly presetName = computed(() => {
    const noise = this.room().environment.backgroundNoiseDb;
    return this.presets.find((p) => p.backgroundNoiseDb.every((v, i) => v === noise[i]))?.name ?? null;
  });

  protected apply(op: (doc: RoomDoc, v: number) => RoomDoc | Rejection, v: number): void {
    this.store.apply((doc) => op(doc, v));
  }

  protected env(patch: Partial<Environment>): void {
    this.store.apply((doc) => setEnvironment(doc, patch));
  }

  protected setNoise(i: number, v: number): void {
    const noise = this.room().environment.backgroundNoiseDb.map((x, j) => (j === i ? v : x));
    this.env({ backgroundNoiseDb: noise });
  }

  protected applyPreset(name: string): void {
    const p = this.presets.find((x) => x.name === name);
    if (p) this.env({ backgroundNoiseDb: [...p.backgroundNoiseDb] });
  }

  protected selectCeiling(): void {
    this.store.select({ kind: 'ceiling', id: leaves(this.room().ceiling)[0].id });
  }
}
