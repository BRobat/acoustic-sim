import { Injectable, effect, signal } from '@angular/core';

export type Palette = 'red-green' | 'colour-blind';

interface Prefs {
  palette: Palette;
  showCeiling: boolean;
  /** Which market's room-type targets the verdict uses (`shared/targets/room-types.json`). */
  targetsMarket: string;
}

const KEY = 'acoustic-sim.prefs';
const DEFAULTS: Prefs = { palette: 'red-green', showCeiling: false, targetsMarket: 'default' };

function load(): Prefs {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...DEFAULTS, ...(JSON.parse(raw) as Partial<Prefs>) } : DEFAULTS;
  } catch {
    return DEFAULTS;
  }
}

/** User preferences stored in localStorage (spec §2: core/settings). */
@Injectable({ providedIn: 'root' })
export class SettingsService {
  private readonly initial = load();
  readonly palette = signal<Palette>(this.initial.palette);
  readonly showCeiling = signal(this.initial.showCeiling);
  readonly targetsMarket = signal(this.initial.targetsMarket);

  /** FDTD and rays colours (spec §8.1). */
  colours() {
    return this.palette() === 'red-green'
      ? { fdtd: '#ef4444', rays: '#22c55e' }
      : { fdtd: '#f97316', rays: '#3b82f6' };
  }

  constructor() {
    effect(() => {
      const prefs: Prefs = {
        palette: this.palette(),
        showCeiling: this.showCeiling(),
        targetsMarket: this.targetsMarket(),
      };
      try {
        localStorage.setItem(KEY, JSON.stringify(prefs));
      } catch {
        /* storage unavailable */
      }
    });
  }
}
