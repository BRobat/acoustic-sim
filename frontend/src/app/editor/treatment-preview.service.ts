import { isSpeaker, stereoPaths } from './room-model/stereo';
import { Injectable, computed, inject, linkedSignal, signal, InjectionToken } from '@angular/core';
import {
  TARGETS,
  roomVerdict,
  midValue,
  resolveTarget,
  targetFor,
  InputWarning,
} from '../acoustics';
import { FEATURES } from '../core/features';
import { compareProposal, Proposal, treatmentPreviews } from '../acoustics/furnishings';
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

export const STUDIO = new InjectionToken<boolean>('studio');
export type Stage = 'empty' | 'furnished' | 'improved';
const initialProposal: Proposal = {
  rug: true,
  rugArea: 6,
  curtain: false,
  windowPercent: 100,
  panel: false,
  carpet: false,
};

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

  readonly studio = inject(STUDIO, { optional: true });
  readonly stage = signal<Stage>('furnished');
  readonly proposal = signal<Proposal>(initialProposal);
  readonly shell = computed(() => ({
    ...this.store.room(),
    furniture: this.store.room().furniture.filter(isSpeaker),
  }));
  readonly doc = computed(() => (this.stage() === 'empty' ? this.shell() : this.store.room()));
  readonly showPaths = signal(true);
  readonly paths = computed(() =>
    this.studio
      ? stereoPaths(
          this.doc(),
          this.stage() === 'empty',
          !!this.active() || this.paused(),
          this.store.room(),
        )
      : [],
  );
  readonly empty = computed(() => this.analyse(this.shell()));
  readonly furnished = computed(() => this.analyse(this.store.room()));
  readonly baseline = computed(() => (this.stage() === 'empty' ? this.empty() : this.furnished()));

  private analyse(doc: ReturnType<EditorStore['room']>): Estimate {
    if (!this.materials.loaded()) return { kind: 'loading' };
    const byId = this.materials.byId();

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
  }

  readonly proposed = computed(() => {
    if (!this.studio || !FEATURES.treatmentPreviews) return;
    const base = this.furnished(),
      type = this.roomType();
    if (base.kind !== 'ok' || !type) return;
    const entry = targetFor(type, this.market());
    if (!entry) return;
    return compareProposal(
      this.store.room(),
      base.analysis.input,
      resolveTarget(entry, base.volume),
      this.proposal(),
    );
  });
  readonly paused = computed(() => this.stage() === 'improved' && !this.proposed()?.result);
  readonly verdict = computed(() => {
    const base = this.baseline(),
      type = this.roomType();
    if (base.kind !== 'ok' || !type) return;
    const entry = targetFor(type, this.market());
    if (!entry) return;
    return roomVerdict({
      volume: base.volume,
      reverbTimes: base.eyring,
      target: resolveTarget(entry, base.volume),
    });
  });
  resetComparison() {
    this.showPaths.set(true);
    this.stage.set('furnished');
    this.proposal.set(initialProposal);
  }
  change(patch: Partial<Proposal>) {
    this.proposal.update((p) => ({
      ...p,
      ...patch,
      ...(patch.rug ? { carpet: false } : patch.carpet ? { rug: false } : {}),
    }));
    this.stage.set('improved');
    if (!this.proposed()?.invalid && !this.proposed()?.result) this.stage.set('furnished');
  }
  readonly fixes = computed(() => {
    if (this.studio) {
      const fix = this.proposed()?.result;
      return this.stage() === 'improved' && fix ? [fix] : [];
    }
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
  readonly active = computed(() =>
    this.studio ? this.fixes()[0] : this.fixes().find((f) => f.option.key === this.selected()),
  );

  readonly coverage = computed(() =>
    this.active()?.option.parts.flatMap((p) =>
      p.changes.flatMap((c) => (c.kind === 'cover' ? [{ id: c.surfaceId, area: c.area }] : [])),
    ),
  );
}
