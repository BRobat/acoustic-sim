import { Injectable, computed, inject, linkedSignal } from '@angular/core';
import { TARGETS, midValue, resolveTarget, targetFor, InputWarning } from '../acoustics';
import { FEATURES } from '../core/features';
import { treatmentPreviews } from '../acoustics/furnishings';
import { RoomAnalysis, analyseRoomDoc } from '../acoustics/from-room-doc';
import { MaterialsStore } from '../core/materials.store';
import { SettingsService } from '../core/settings/settings.service';
import { I18nService } from '../i18n/i18n.service';
import { EditorStore } from './editor.store';

export type Estimate =
  | {
      kind: 'ok';
      analysis: RoomAnalysis;
      volume: number;
      sabine: number[];
      eyring: number[];
      mid: number;
      schroederHz: number;
      warnings: InputWarning[];
    }
  | { kind: 'invalid'; messages: string[] }
  | { kind: 'missing'; names: string[] }
  | { kind: 'error'; message: string }
  | { kind: 'loading' };

// The card, PDF and 3D viewport share the same transient selection.
@Injectable({ providedIn: 'root' })
export class TreatmentPreviewService {
  private readonly store = inject(EditorStore);
  private readonly materials = inject(MaterialsStore);
  private readonly i18n = inject(I18nService);
  private readonly settings = inject(SettingsService);
  readonly roomType = this.store.roomType;
  /** An unknown market saved in an older version falls back to the default. */
  readonly market = computed(() => {
    const m = this.settings.targetsMarket();
    return TARGETS.markets[m] ? m : 'default';
  });

  readonly baseline = computed<Estimate>(() => {
    if (!this.materials.loaded()) return { kind: 'loading' };
    const byId = this.materials.byId();
    const doc = this.store.room();
    const blocking = this.store
      .issues()
      .filter((i) => i.blocking && i.code.startsWith('geometry.'));
    if (blocking.length)
      return { kind: 'invalid', messages: [...new Set(blocking.map((i) => i.message))] };
    try {
      const a = analyseRoomDoc(doc, (id) => byId.get(id)?.absorption);
      if (!a.ok)
        return {
          kind: 'missing',
          names: a.missingMaterialIds.map(
            (id) => byId.get(id)?.name ?? this.i18n.t('card.unknownMaterial'),
          ),
        };
      const t = a.result;
      return {
        kind: 'ok',
        analysis: a,
        volume: t.volume,
        sabine: t.sabine,
        eyring: t.eyring,
        mid: midValue(t.eyring),
        schroederHz: a.facts.schroederHz,
        // The low-frequency note is shown next to the band table instead.
        warnings: a.warnings.filter((w) => w.code !== 'model.low_frequency'),
      };
    } catch (err) {
      return { kind: 'error', message: err instanceof Error ? err.message : String(err) };
    }
  });

  readonly fixes = computed(() => {
    const e = this.baseline(),
      type = this.roomType();
    if (!FEATURES.treatmentPreviews || e.kind !== 'ok' || !type) return [];
    const entry = targetFor(type, this.market());
    return entry
      ? treatmentPreviews(this.store.room(), e.analysis.input, resolveTarget(entry, e.volume))
      : [];
  });
  readonly selected = linkedSignal(() => {
    this.fixes();
    return '';
  });
  readonly active = computed(() => this.fixes().find((f) => f.option.key === this.selected()));

  readonly coverage = computed(() =>
    this.active()?.option.parts.flatMap((p) =>
      p.changes.flatMap((c) => (c.kind === 'cover' ? [{ id: c.surfaceId, area: c.area }] : [])),
    ),
  );
}
