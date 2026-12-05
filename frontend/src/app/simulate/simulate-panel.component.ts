import { DatePipe, DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { SimMethod } from '../core/api/dto';
import { SIM_PRESETS, SIM_PRESET_NAMES } from '../core/api/sim-presets';
import { RealtimeService } from '../core/realtime/realtime.service';
import { SettingsService } from '../core/settings/settings.service';
import { EditorStore } from '../editor/editor.store';
import { RoomSessionService } from '../editor/room-session.service';
import { LIMITS_DISABLED_WARNING, METHOD_LABEL, OverrideKey, SimulationsStore, isActive } from './simulations.store';

interface AdvancedField {
  key: OverrideKey;
  label: string;
  unit: string;
  methods: SimMethod[];
}

const ADVANCED: AdvancedField[] = [
  { key: 'rayCount', label: 'Ray count', unit: '', methods: ['Geometric'] },
  { key: 'ismOrder', label: 'ISM order', unit: '', methods: ['Geometric'] },
  { key: 'fdtdGridMaxHz', label: 'FDTD grid frequency', unit: 'Hz', methods: ['Wave'] },
  { key: 'irLengthS', label: 'IR length', unit: 's', methods: ['Geometric', 'Wave'] },
  { key: 'heatmapSpacingM', label: 'Heatmap spacing', unit: 'm', methods: ['Geometric', 'Wave'] },
];

/** "~3 min", "45 s", "1 h 10 min". */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** 21,800,000 → "21.8 M". */
export function formatCount(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} G`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} M`;
  if (n >= 1e4) return `${Math.round(n / 1e3)} k`;
  return n.toLocaleString('en-US');
}

/** Simulate mode side panel (spec §7): methods, preset, Advanced, estimate, Run, job list. */
@Component({
  selector: 'app-simulate-panel',
  imports: [DatePipe, DecimalPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './simulate-panel.component.html',
  styleUrl: './simulate-panel.component.css',
})
export class SimulatePanelComponent {
  protected readonly sim = inject(SimulationsStore);
  protected readonly editor = inject(EditorStore);
  protected readonly session = inject(RoomSessionService);
  protected readonly realtime = inject(RealtimeService);
  private readonly settings = inject(SettingsService);

  protected readonly methodList: SimMethod[] = ['Geometric', 'Wave'];
  protected readonly presets = SIM_PRESET_NAMES;
  protected readonly advanced = ADVANCED;
  protected readonly label = METHOD_LABEL;
  protected readonly limitsDisabledText = LIMITS_DISABLED_WARNING;
  protected readonly advancedOpen = signal(false);
  protected readonly duration = formatDuration;
  protected readonly count = formatCount;
  protected readonly active = isActive;
  protected readonly round = Math.round;

  protected readonly overrideCount = computed(
    () => Object.values(this.sim.overrideInputs()).filter((v) => v?.trim()).length,
  );
  protected readonly warnings = computed(() =>
    (this.sim.estimate()?.warnings ?? []).filter((w) => w !== LIMITS_DISABLED_WARNING),
  );

  protected readonly runBlockedReason = computed(() => {
    if (this.sim.canRun() || this.sim.starting()) return null;
    if (this.session.status() !== 'ready') return 'The room is not loaded.';
    if (this.sim.methods().size === 0) return 'Choose at least one method.';
    if (!this.sim.parsedOverrides().valid) return 'Fix the Advanced settings.';
    if (this.editor.blockingIssues().length) return 'Fix the room issues first.';
    if (this.sim.overLimit()) return 'Over a server limit.';
    if (this.sim.estimateError()) return 'The estimate failed.';
    return null;
  });

  protected methodColour(m: SimMethod): string {
    const c = this.settings.colours();
    return m === 'Wave' ? c.fdtd : c.rays;
  }

  protected isRelevant(f: AdvancedField): boolean {
    return f.methods.some((m) => this.sim.methods().has(m));
  }

  protected presetValue(key: OverrideKey): string {
    return String(SIM_PRESETS[this.sim.preset()][key]);
  }

  /** The server limit that applies to an Advanced field, when limits are enforced. */
  protected limitHint(key: OverrideKey): string | null {
    const l = this.sim.limits();
    if (!l?.enabled) return null;
    switch (key) {
      case 'rayCount':
        return `Limit ${l.maxRayCount.toLocaleString('en-US')}`;
      case 'ismOrder':
        return `Limit ${l.maxIsmOrder}`;
      case 'fdtdGridMaxHz':
        return `Limit ${formatCount(l.maxFdtdCells)} cells (see the estimate)`;
      case 'irLengthS':
        return `Capped at ${l.maxIrSeconds} s`;
      case 'heatmapSpacingM':
        return `Coarsened above ${l.maxHeatmapCells.toLocaleString('en-US')} cells`;
    }
  }

  protected chipClass(status: string): string {
    switch (status) {
      case 'Queued':
        return 'bg-slate-700 text-slate-200';
      case 'Running':
        return 'bg-sky-800 text-sky-100';
      case 'Succeeded':
        return 'bg-emerald-800 text-emerald-100';
      case 'Failed':
        return 'bg-red-800 text-red-100';
      default:
        return 'bg-slate-800 text-slate-400';
    }
  }
}
