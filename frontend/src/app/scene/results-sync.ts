import { DestroyRef, Injectable, effect, inject, untracked } from '@angular/core';
import { SimMethod } from '../core/api/dto';
import { SettingsService } from '../core/settings/settings.service';
import { ResultsStore } from '../results/results.store';
import { SceneService } from './scene.service';

/**
 * Feeds Results mode from `ResultsStore` into the 3D engine and drives the shared animation
 * clock (which is app state, so it lives on the Angular side). Lives as long as the viewport.
 */
@Injectable()
export class ResultsSync {
  private readonly scene = inject(SceneService);
  private readonly store = inject(ResultsStore);
  private readonly settings = inject(SettingsService);
  private clock = 0;

  constructor() {
    effect(() => {
      const on = this.store.active() && this.store.show() === 'heatmap';
      this.scene.setHeatmap({
        layers: on ? this.store.heat().filter((l) => this.store.shown().has(l.method)) : [],
        range: this.store.range(),
        palette: this.settings.palette(),
        opacity: this.store.opacity(),
        contours: this.store.contours(),
        showFurniture: this.store.showFurniture(),
        smooth: this.store.smooth(),
        probeHeight: this.store.heat()[0]?.grid.heightM ?? 0,
      });
    });

    effect(() => {
      const on = this.store.active() && this.store.show() === 'animation';
      const shown = this.store.shown();
      this.scene.setAnimation({
        timeMs: this.store.timeMs(),
        wave: on && shown.has('Wave') ? this.store.wave() : null,
        waveColour: this.colour('Wave'),
        rays: on && shown.has('Geometric') ? this.store.rays() : null,
        rayColour: this.colour('Geometric'),
        showPaths: this.store.showPaths(),
      });
    });

    effect(() => {
      const playing = this.store.playing() && this.store.durationMs() > 0;
      untracked(() => (playing ? this.startClock() : this.stopClock()));
    });

    inject(DestroyRef).onDestroy(() => {
      this.stopClock();
      this.store.playing.set(false);
      this.scene.clearResults();
    });
  }

  private colour(m: SimMethod): string {
    const c = this.settings.colours();
    return m === 'Wave' ? c.fdtd : c.rays;
  }

  /** Advances the simulation time; each change redraws one frame. Loops at the end. */
  private startClock(): void {
    this.stopClock();
    let last = performance.now();
    const tick = (now: number) => {
      const next = this.store.timeMs() + Math.max(0, now - last) * this.store.speed();
      last = now;
      this.store.timeMs.set(next > this.store.durationMs() ? 0 : next);
      this.clock = requestAnimationFrame(tick);
    };
    this.clock = requestAnimationFrame(tick);
  }

  private stopClock(): void {
    cancelAnimationFrame(this.clock);
  }
}
