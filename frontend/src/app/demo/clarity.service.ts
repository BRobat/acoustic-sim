import { computed, DestroyRef, effect, inject, Injectable, signal } from '@angular/core';
import { TreatmentPreviewService } from '../editor/treatment-preview.service';
import { isSplit } from '../editor/room-model/types';

const endpoint = '/api/demo/clarity';

@Injectable()
export class ClarityService {
  private readonly preview = inject(TreatmentPreviewService);
  readonly available = signal(false);
  private readonly running = signal<string | null>(null);
  private readonly result = signal<{ key: string; values: number[] } | null>(null);
  private readonly failed = signal<{ key: string; message: string } | null>(null);
  private controller?: AbortController;

  // Serialize only acoustic inputs. Never send project titles, user labels or rating notes.
  readonly request = computed(() => {
    const paths = this.preview.paths();
    if (
      !paths.length ||
      paths[0].c80 !== null ||
      this.preview.paused() ||
      this.preview.baseline().kind !== 'ok'
    )
      return null;
    const doc = this.preview.doc();
    if (
      doc.holes.length ||
      isSplit(doc.floor) ||
      isSplit(doc.ceiling) ||
      doc.floor.plane ||
      doc.ceiling.plane ||
      doc.furniture.some((f) => f.rating)
    )
      return null;
    const room = {
      ...doc,
      schemaVersion: 6,
      furniture: doc.furniture.map(
        ({ id, x, z, width, height, depth, yawDeg, elevation, materialId, furnishingType }) => ({
          id,
          name: 'Box',
          x,
          z,
          width,
          height,
          depth,
          yawDeg,
          elevation,
          materialId: furnishingType ? 'reflector' : materialId,
        }),
      ),
      sources: paths.map((p) => ({
        id: 'channel-' + p.side,
        name: p.side,
        position: p.source,
        pattern: 'Omni',
        yawDeg: 0,
        pitchDeg: 0,
        level: { overallDb: 90, spectrum: 'Pink', bandsDb: null },
      })),
      receivers: [{ id: 'seat', name: 'Seat', position: paths[0].seat }],
    };
    const covers =
      this.preview
        .active()
        ?.option.parts.flatMap((p) =>
          p.changes.flatMap((c) =>
            c.kind === 'cover'
              ? [{ id: c.surfaceId, area: c.area, material: p.item.material.id }]
              : [],
          ),
        ) ?? [];
    return JSON.stringify({ room, covers });
  });
  readonly busy = computed(() => this.running() !== null && this.running() === this.request());
  readonly error = computed(() =>
    this.failed()?.key === this.request() ? this.failed()?.message : null,
  );
  readonly paths = computed(() => {
    const raw = this.preview.paths(),
      res = this.result();
    return res && res.key === this.request()
      ? raw.map((p, i) => ({ ...p, c80: res.values[i] }))
      : raw;
  });
  constructor() {
    // A static deployment still supports the two precomputed comparisons.
    fetch(endpoint)
      .then((r) => (r.ok ? r.json() : null))
      .then((v) => this.available.set(v?.available === true))
      .catch(() => {});
    effect(() => {
      const key = this.running();
      if (key && key !== this.request()) this.cancel();
    });
    inject(DestroyRef).onDestroy(() => this.cancel());
  }
  cancel() {
    this.controller?.abort();
    this.controller = undefined;
    this.running.set(null);
  }
  async calculate() {
    const key = this.request();
    if (!key || this.busy() || !this.available()) return;
    this.cancel();
    const controller = (this.controller = new AbortController());
    this.running.set(key);
    this.failed.set(null);
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: key,
        signal: controller.signal,
      });
      if (!response.ok) {
        const message =
          response.status === 429
            ? 'Solver busy. Try again shortly.'
            : response.status === 400
              ? 'Check dimensions, materials and speaker clearance.'
              : 'Calculation failed. Try again.';
        if (!controller.signal.aborted) this.failed.set({ key, message });
        return;
      }
      const { values } = await response.json();
      if (controller.signal.aborted || key !== this.request()) return;
      if (
        !Array.isArray(values) ||
        values.length !== this.preview.paths().length ||
        !values.every(Number.isFinite)
      )
        throw Error();
      this.result.set({ key, values });
    } catch {
      if (!controller.signal.aborted)
        this.failed.set({ key, message: 'Solver unavailable. Try again.' });
    } finally {
      if (this.controller === controller) {
        this.running.set(null);
        this.controller = undefined;
      }
    }
  }
}
