import { clientReport } from '../../report/client-report';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
  linkedSignal,
} from '@angular/core';
import {
  BAND_CENTERS_HZ,
  InputWarning,
  ROOM_TYPE_IDS,
  RoomTypeId,
  TARGETS,
  Verdict,
  VerdictLevel,
  isRoomTypeId,
  marketIds,
  midValue,
  resolveTarget,
  roomVerdict,
  targetFor,
  warningKey,
  inputWarnings,
  schroederFrequency,
} from '../../acoustics';
import { FEATURES } from '../../core/features';
import { treatmentPreviews } from '../../acoustics/furnishings';
import { RoomAnalysis, analyseRoomDoc } from '../../acoustics/from-room-doc';
import { MaterialsStore } from '../../core/materials.store';
import { SettingsService } from '../../core/settings/settings.service';
import { I18nService } from '../../i18n/i18n.service';
import { EditorStore } from '../editor.store';
import { RoomSessionService } from '../room-session.service';

type Estimate =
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

/** Everything the verdict block shows, already turned into text. */
interface VerdictView {
  readonly level: VerdictLevel;
  readonly headline: string;
  readonly summary: string;
  readonly fix: string | null;
  readonly bandLines: string[];
  /** Per band: the range that fits, for the band table. */
  readonly bandRanges: string[];
  readonly basis: string;
  readonly unchecked: boolean;
  readonly notes: string[];
  readonly rationale: string;
  readonly sources: { citation: string; item: string; covers: string }[];
  readonly pending: string | null;
}

const LEVEL_CLASS: Record<VerdictLevel, string> = {
  too_echoey: 'text-amber-300',
  slightly_echoey: 'text-yellow-200',
  comfortable: 'text-emerald-300',
  slightly_dry: 'text-yellow-200',
  too_dry: 'text-amber-300',
};

const r2 = (v: number) => Math.round(v * 100) / 100;

/** One line per band that stands out, or a single line when every band is off the same way. */
function bandLines(v: Verdict, t: I18nService['t']): string[] {
  const b = v.bands;
  if (b.length === BAND_CENTERS_HZ.length && b.every((x) => x.direction === b[0].direction))
    return [t(b[0].direction === 'long' ? 'verdict.band.allLong' : 'verdict.band.allShort')];
  return b.map((x) =>
    t(x.direction === 'long' ? 'verdict.band.long' : 'verdict.band.short', {
      hz: x.hz,
      t: r2(x.t),
      limit: r2(x.limit),
    }),
  );
}

/**
 * Live reverberation estimate with a plain-language verdict against the room type's target, recomputed in the
 * browser on every edit. The target's source and the model's limits are always visible.
 */
@Component({
  selector: 'app-reverb-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let t = i18n.t;
    <section class="panel-section" aria-labelledby="reverb-title">
      <h2 id="reverb-title" class="panel-title">{{ t('card.title') }}</h2>
      <label class="mb-2 block">
        <span class="field-label">{{ t('card.roomType') }}</span>
        <select class="input" (change)="setRoomType($any($event.target).value)">
          @if (!roomType()) {
            <option value="" selected disabled>{{ t('card.roomType.choose') }}</option>
          }
          @for (id of roomTypes; track id) {
            <option [value]="id" [selected]="roomType() === id">
              {{ t($any('roomType.' + id)) }}
            </option>
          }
        </select>
      </label>
      @if (boxes().legacy) {
        <p class="mb-2 text-xs text-amber-200">{{ t('item.legacy') }}</p>
      }
      @if (boxes().omitted) {
        <p class="mb-2 text-xs text-amber-200">
          {{ t('item.omitted', { names: boxes().omitted }) }}
        </p>
      }
      @if (boxes().measured) {
        <p class="mb-2 text-xs text-slate-300">
          {{ t('item.measured', { names: boxes().measured }) }}
        </p>
      }
      @if (pdfEnabled && view()) {
        <button
          class="btn mb-3 w-full"
          type="button"
          [disabled]="exporting()"
          (click)="exportPdf()"
        >
          {{ t(exporting() ? 'pdf.wait' : 'pdf.download') }}
        </button>
        @if (exportError()) {
          <p role="alert" class="mb-2 text-xs text-amber-200">{{ t('pdf.failed') }}</p>
        }
      }
      @let e = estimate();
      @switch (e.kind) {
        @case ('ok') {
          @if (verdict(); as v) {
            <p class="text-base font-semibold" [class]="levelClass[v.level]" role="status">
              {{ v.headline }}
            </p>
            <p class="mt-1 text-sm">{{ v.summary }}</p>
            @if (v.fix) {
              <p class="mt-1 text-sm text-slate-300">{{ v.fix }}</p>
            }
            @if (v.bandLines.length) {
              <p class="mt-2 text-xs text-slate-400">{{ t('card.bandsOut') }}</p>
              <ul class="mt-0.5 list-disc space-y-0.5 pl-4 text-xs text-slate-300">
                @for (line of v.bandLines; track $index) {
                  <li>{{ line }}</li>
                }
              </ul>
            }
            <p class="mt-2 text-xs text-slate-400">
              {{ v.basis }}
              @if (v.unchecked) {
                {{ t('verdict.unchecked') }}
              }
            </p>
            @for (n of v.notes; track $index) {
              <p class="mt-1 text-xs text-amber-200">ℹ {{ n }}</p>
            }
            <button
              class="mt-1 text-xs text-sky-400 hover:underline"
              (click)="showSource.set(!showSource())"
            >
              {{ showSource() ? t('card.hideSource') : t('card.showSource') }}
            </button>
            @if (showSource()) {
              <div
                class="mt-1 space-y-2 rounded border border-slate-700 p-2 text-xs text-slate-300"
              >
                <p>{{ v.rationale }}</p>
                @for (s of v.sources; track $index) {
                  <div>
                    <p class="text-slate-200">{{ s.citation }}</p>
                    <p class="text-slate-400">“{{ s.item }}”</p>
                    <p class="text-slate-500">{{ t('card.coversLabel') }} {{ s.covers }}</p>
                  </div>
                }
                @if (v.pending) {
                  <p class="text-slate-400">{{ v.pending }}</p>
                }
                @if (markets.length > 1) {
                  <label class="block">
                    <span class="field-label">{{ t('card.targetMarket') }}</span>
                    <select
                      class="input"
                      (change)="settings.targetsMarket.set($any($event.target).value)"
                    >
                      @for (m of markets; track m) {
                        <option [value]="m" [selected]="market() === m">
                          {{ marketLabel(m) }}
                        </option>
                      }
                    </select>
                  </label>
                }
              </div>
            }
          } @else {
            <p class="text-sm">
              {{ t('card.tMid') }}
              <strong class="text-base text-sky-300">{{
                t('card.seconds', { t: r2(e.mid) })
              }}</strong>
              <span class="text-xs text-slate-400">{{ t('card.eyring') }}</span>
            </p>
            <p class="mt-1 text-xs text-amber-200">{{ t('card.roomType.needed') }}</p>
          }
          @let base = baseline();
          @if (fixes().length && base.kind === 'ok') {
            <section
              class="mt-3 space-y-2 rounded-lg border border-slate-700 bg-slate-900/60 p-3 text-xs"
            >
              <h3 class="font-semibold text-sm">{{ t('fix.title') }}</h3>
              @for (f of fixes(); track f.option.key) {
                @if (!active() || active() === f) {
                  <div class="rounded bg-slate-800 p-2">
                    @for (part of f.option.parts; track part.item.key) {
                      <p class="font-medium">
                        {{
                          t('fix.area', {
                            area: r2(part.area),
                            name: t($any('fix.' + part.item.key)),
                          })
                        }}
                      </p>
                      @if (part.item.key === 'curtain') {
                        <p class="text-slate-300">{{ t('fix.fabric') }}</p>
                      }
                    }
                    @if (f.weakBass) {
                      <p class="text-amber-200">{{ t('fix.bass') }}</p>
                    }
                    <div class="mt-2 flex flex-wrap items-center justify-between gap-1">
                      <span class="tabular-nums text-sky-200">{{
                        t('fix.preview', { before: r2(base.mid), after: r2(f.after.tMid) })
                      }}</span>
                      <button
                        type="button"
                        class="btn"
                        (click)="selected.set(active() ? '' : f.option.key)"
                      >
                        {{ t(active() ? 'fix.undo' : 'fix.try') }}
                      </button>
                    </div>
                    @if (active()) {
                      <table class="mt-2 w-full text-right tabular-nums">
                        <thead>
                          <tr>
                            <th>{{ t('card.col.hz') }}</th>
                            <th>{{ t('fix.before') }}</th>
                            <th>{{ t('fix.after') }}</th>
                          </tr>
                        </thead>
                        <tbody>
                          @for (hz of bands; track hz; let i = $index) {
                            <tr [class.text-amber-200]="outBands().has(i)">
                              <td>{{ hz }}</td>
                              <td>{{ t('card.seconds', { t: r2(base.eyring[i]) }) }}</td>
                              <td>{{ t('card.seconds', { t: r2(e.eyring[i]) }) }}</td>
                            </tr>
                          }
                        </tbody>
                      </table>
                    }
                    <details class="mt-1 text-slate-400">
                      <summary class="cursor-pointer">{{ t('fix.sources') }}</summary>
                      @for (part of f.option.parts; track part.item.key) {
                        <p class="mt-1">
                          {{ part.item.material.mounting }} · {{ part.item.citation }}
                        </p>
                      }
                    </details>
                  </div>
                }
              }
              <p class="text-amber-200">{{ t('fix.unchecked') }}</p>
              <p class="text-slate-400">{{ t('fix.note') }}</p>
            </section>
          }
          <button
            class="mt-2 block text-xs text-sky-400 hover:underline"
            (click)="showBands.set(!showBands())"
          >
            {{ showBands() ? t('card.hideDetails') : t('card.showDetails') }}
          </button>
          @if (showBands()) {
            <table class="mt-2 w-full text-right text-xs tabular-nums">
              <thead class="text-slate-400">
                <tr>
                  <th class="text-left font-normal">{{ t('card.col.hz') }}</th>
                  <th class="font-normal">{{ t('card.col.sabine') }}</th>
                  <th class="font-normal">{{ t('card.col.eyring') }}</th>
                  @if (verdict()) {
                    <th class="font-normal">{{ t('card.col.target') }}</th>
                  }
                </tr>
              </thead>
              <tbody>
                @for (f of bands; track f; let b = $index) {
                  <tr [class.text-amber-200]="outBands().has(b)">
                    <td class="text-left text-slate-400">{{ f }}</td>
                    <td>{{ t('card.seconds', { t: r2(e.sabine[b]) }) }}</td>
                    <td>{{ t('card.seconds', { t: r2(e.eyring[b]) }) }}</td>
                    @if (verdict(); as v) {
                      <td class="text-slate-400">{{ v.bandRanges[b] }}</td>
                    }
                  </tr>
                }
              </tbody>
            </table>
            <p class="mt-1 text-xs text-slate-500">
              {{ t('card.lowFrequency', { hz: round(e.schroederHz) }) }}
            </p>
          }
          @if (e.warnings.length) {
            <ul class="mt-2 space-y-1 text-xs" [attr.aria-label]="t('card.warnings')">
              @for (w of e.warnings; track w.code) {
                <li [class]="w.severity === 'warning' ? 'text-amber-300' : 'text-slate-400'">
                  {{ w.severity === 'warning' ? '⚠' : 'ℹ' }} {{ t(warningKey(w.code), w.params) }}
                </li>
              }
            </ul>
          }
        }
        @case ('invalid') {
          <p class="text-sm text-amber-300">{{ t('card.invalid') }}</p>
          <ul class="mt-1 list-disc pl-4 text-xs text-amber-200">
            @for (m of e.messages; track $index) {
              <li>{{ m }}</li>
            }
          </ul>
        }
        @case ('missing') {
          <p class="text-sm text-amber-300">
            {{ t('card.missing', { names: e.names.join(', ') }) }}
          </p>
        }
        @case ('error') {
          <p class="text-sm text-amber-300">{{ t('card.error', { message: e.message }) }}</p>
        }
        @case ('loading') {
          <p class="text-sm text-slate-400">{{ t('card.loading') }}</p>
        }
      }
      <p class="mt-2 text-xs text-slate-500">{{ t('card.disclaimer') }}</p>
    </section>
  `,
})
export class ReverbCardComponent {
  private readonly store = inject(EditorStore);
  private readonly session = inject(RoomSessionService);
  private readonly materials = inject(MaterialsStore);
  protected readonly settings = inject(SettingsService);
  protected readonly i18n = inject(I18nService);

  protected readonly bands = BAND_CENTERS_HZ;
  protected readonly roomTypes = ROOM_TYPE_IDS;
  protected readonly markets = marketIds();
  protected readonly levelClass = LEVEL_CLASS;
  protected readonly showBands = signal(false);
  protected readonly showSource = signal(false);
  protected readonly roomType = this.store.roomType;
  protected readonly warningKey = warningKey;
  protected readonly r2 = r2;
  protected readonly round = Math.round;

  /** An unknown market saved in an older version falls back to the default. */
  protected readonly market = computed(() => {
    const m = this.settings.targetsMarket();
    return TARGETS.markets[m] ? m : 'default';
  });

  protected readonly baseline = computed<Estimate>(() => {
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

  protected readonly boxes = computed(() => {
    const boxes = this.store.room().furniture;
    return {
      legacy: boxes.some((f) => !f.furnishingType),
      omitted: boxes
        .filter((f) => f.furnishingType && !f.rating)
        .map((f) => f.name)
        .join(', '),
      measured: boxes
        .filter((f) => f.rating)
        .map((f) => f.name)
        .join(', '),
    };
  });
  protected readonly fixes = computed(() => {
    const e = this.baseline(),
      type = this.roomType();
    if (!FEATURES.treatmentPreviews || e.kind !== 'ok' || !type) return [];
    const entry = targetFor(type, this.market());
    return entry
      ? treatmentPreviews(this.store.room(), e.analysis.input, resolveTarget(entry, e.volume))
      : [];
  });
  protected readonly selected = linkedSignal(() => {
    this.fixes();
    return '';
  });
  protected readonly active = computed(() =>
    this.fixes().find((f) => f.option.key === this.selected()),
  );
  protected readonly estimate = computed<Estimate>(() => {
    const e = this.baseline(),
      f = this.active();
    if (e.kind !== 'ok' || !f) return e;
    const { eyring, sabine, meanAbsorption } = f.result;
    const schroederHz = schroederFrequency(eyring, e.volume);
    const facts = { ...e.analysis.facts, surfaces: f.room.surfaces, meanAbsorption, schroederHz };
    const warnings = inputWarnings(facts);
    return {
      ...e,
      analysis: { facts, warnings, result: f.result, input: f.room },
      eyring,
      sabine,
      mid: f.after.tMid,
      schroederHz,
      warnings: warnings.filter((w) => w.code !== 'model.low_frequency'),
    };
  });
  protected readonly outBands = computed(
    () => new Set(this.view()?.verdict.bands.map((b) => b.band) ?? []),
  );

  protected readonly view = computed(() => {
    const e = this.estimate();
    const type = this.roomType();
    if (e.kind !== 'ok' || !type) return null;
    const entry = targetFor(type, this.market());
    if (!entry) return null;
    const target = resolveTarget(entry, e.volume);
    return {
      type,
      entry,
      target,
      verdict: roomVerdict({ volume: e.volume, reverbTimes: e.eyring, target }),
    };
  });

  protected readonly verdict = computed<VerdictView | null>(() => {
    const view = this.view();
    if (!view) return null;
    const { type, entry, target, verdict: v } = view;
    const t = this.i18n.t;
    const range = { min: r2(v.target.min), max: r2(v.target.max) };
    const summaryKey =
      v.offBy.seconds > 0
        ? 'verdict.summary.above'
        : v.offBy.seconds < 0
          ? 'verdict.summary.below'
          : 'verdict.summary.inside';
    let fix: string | null = null;
    if (v.absorption.toLimit > 0)
      fix = t('verdict.fix.add', {
        area: Math.max(0.1, Math.round(v.absorption.toLimit * 10) / 10),
        target: range.max,
      });
    else if (v.absorption.toLimit < 0)
      fix = t('verdict.fix.remove', {
        area: Math.max(0.1, Math.round(-v.absorption.toLimit * 10) / 10),
        target: range.min,
      });
    const market = TARGETS.markets[this.market()];
    const pending = (market?.pendingReferences ?? []).map(
      (ref) => TARGETS.references[ref]?.citation ?? ref,
    );
    return {
      level: v.level,
      headline: t(`verdict.headline.${v.level}`, { room: t(`roomType.${type}.inSentence`) }),
      summary: t(summaryKey, {
        t: r2(v.tMid),
        percent: Math.round(Math.abs(v.offBy.percent)),
        ...range,
      }),
      fix,
      bandLines: bandLines(v, t),
      bandRanges: target.bandTolerance.map(([lo, hi]) =>
        t('card.range', { min: r2(target.min * lo), max: r2(target.max * hi) }),
      ),
      basis: t(`verdict.basis.${entry.basis}`),
      unchecked: !entry.checkedAgainstSource,
      notes: target.notes.map((n) => t(n.code, n.params)),
      rationale: entry.rationale,
      sources: entry.sources.map((s) => ({
        citation: TARGETS.references[s.ref]?.citation ?? s.ref,
        item: s.item,
        covers: TARGETS.references[s.ref]?.covers ?? '',
      })),
      pending: pending.length ? t('card.pending', { refs: pending.join('; ') }) : null,
    };
  });

  protected readonly pdfEnabled = FEATURES.clientPdf;
  protected readonly exporting = signal(false);
  protected readonly exportError = signal(false);
  protected async exportPdf() {
    const base = this.baseline(),
      shown = this.estimate(),
      view = this.view();
    if (!this.pdfEnabled || this.exporting() || !view || base.kind !== 'ok' || shown.kind !== 'ok')
      return;
    this.exporting.set(true);
    this.exportError.set(false);
    try {
      const report = clientReport(
        {
          ...view,
          name: this.store.roomName(),
          doc: this.store.room(),
          base: base.analysis,
          shown: shown.analysis,
          preview: this.active(),
          pending: !!this.verdict()?.pending,
        },
        this.i18n,
      );
      const { download } = await import('../../report/download');
      await download(report);
    } catch {
      this.exportError.set(true);
    } finally {
      this.exporting.set(false);
    }
  }
  protected setRoomType(id: string): void {
    if (isRoomTypeId(id)) void this.session.setRoomType(id as RoomTypeId);
  }

  protected marketLabel(id: string): string {
    const label = TARGETS.markets[id]?.label ?? {};
    return label[this.i18n.lang()] ?? label['en'] ?? id;
  }
}
