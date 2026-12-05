import { SimOverrides, SimPreset } from './dto';

/** Preset values (BE §7.5); the Advanced fields show these until overridden. */
export const SIM_PRESETS: Record<SimPreset, Required<SimOverrides>> = {
  Draft: { fdtdGridMaxHz: 700, rayCount: 20_000, ismOrder: 2, irLengthS: 1.0, heatmapSpacingM: 0.5 },
  Standard: { fdtdGridMaxHz: 1500, rayCount: 100_000, ismOrder: 3, irLengthS: 1.5, heatmapSpacingM: 0.25 },
  High: { fdtdGridMaxHz: 2200, rayCount: 300_000, ismOrder: 3, irLengthS: 2.0, heatmapSpacingM: 0.2 },
};

export const SIM_PRESET_NAMES: SimPreset[] = ['Draft', 'Standard', 'High'];

/** Fixed ranges the backend always checks (400); the configurable limits come from `GET …/limits`. */
export const OVERRIDE_RANGES: Record<keyof SimOverrides, { min: number; max?: number; integer?: boolean }> = {
  rayCount: { min: 1, max: 100_000_000, integer: true },
  ismOrder: { min: 0, max: 20, integer: true },
  irLengthS: { min: 0.05, max: 60 },
  fdtdGridMaxHz: { min: 50, max: 20_000 },
  heatmapSpacingM: { min: 0.05, max: 5 },
};
