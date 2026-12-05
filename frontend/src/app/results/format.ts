import { SimMethod } from '../core/api/dto';
import { Band, Metric } from './result-data';

export const METRICS: { id: Metric; label: string; unit: string; decimals: number }[] = [
  { id: 'spl', label: 'SPL', unit: 'dB', decimals: 1 },
  { id: 't30', label: 'T30', unit: 's', decimals: 2 },
  { id: 'edt', label: 'EDT', unit: 's', decimals: 2 },
  { id: 'c80', label: 'C80', unit: 'dB', decimals: 1 },
  { id: 'd50', label: 'D50', unit: '', decimals: 2 },
  { id: 'sti', label: 'STI', unit: '', decimals: 2 },
];

export const SHORT_LABEL: Record<SimMethod, string> = { Geometric: 'Rays', Wave: 'FDTD' };

export function metricInfo(m: Metric) {
  return METRICS.find((x) => x.id === m)!;
}

export function formatValue(m: Metric, v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '–';
  const { unit, decimals } = metricInfo(m);
  return v.toFixed(decimals) + (unit ? ` ${unit}` : '');
}

/** A signed difference, e.g. "+1.2 dB". */
export function formatDelta(m: Metric, a: number | null | undefined, b: number | null | undefined): string {
  if (a === null || a === undefined || b === null || b === undefined) return '–';
  const text = formatValue(m, a - b);
  return a - b > 0 ? `+${text}` : text;
}

export function bandLabel(hz: number): string {
  return hz >= 1000 ? `${hz / 1000}k` : String(hz);
}

export function bandName(band: Band, bandsHz: readonly number[]): string {
  return band === 'all' ? 'all bands' : `${bandLabel(bandsHz[band])} Hz`;
}
