import { footprint } from '../editor/room-model/panel-layout';
import { allOpenings, outerWallLength } from '../editor/room-model/openings';
import {
  BAND_CENTERS_HZ,
  midValue,
  warningKey,
  type ResolvedTarget,
  type RoomTypeId,
  type RoomTarget,
  type Verdict,
} from '../acoustics';
import type { RoomAnalysis } from '../acoustics/from-room-doc';
import type { treatmentPreviews } from '../acoustics/furnishings';
import type { RoomDoc } from '../editor/room-model/types';
import type { I18nService, MessageKey } from '../i18n/i18n.service';

interface ReportInput {
  name: string;
  doc: RoomDoc;
  type: RoomTypeId;
  entry: RoomTarget;
  target: ResolvedTarget;
  verdict: Verdict;
  base: RoomAnalysis;
  shown: RoomAnalysis;
  preview?: ReturnType<typeof treatmentPreviews>[number];
  pending: boolean;
}

/** Snapshot before loading the renderer. All figures come from the estimate on screen. */
export function clientReport(
  data: ReportInput,
  i18n: Pick<I18nService, 't' | 'lang'>,
  date = new Date(),
) {
  const { name, doc, type, entry, target, verdict, base, shown, preview } = data;
  const { t } = i18n;
  const lang = i18n.lang();
  const num = (n: number) => Math.round(n * 100) / 100;
  const seconds = (n: number) => t('card.seconds', { t: num(n) });
  const range = (lo: number, hi: number) => t('card.range', { min: num(lo), max: num(hi) });
  const f = base.facts;
  const omitted = doc.furniture.filter((b) => b.furnishingType && !b.rating);
  const measured = doc.furniture.filter((b) => b.rating);
  const legacy = doc.furniture.filter((b) => !b.furnishingType);
  const warnings = new Set<string>();
  for (const analysis of [base, shown]) {
    for (const w of analysis.warnings) {
      if (w.code !== 'model.low_frequency') warnings.add(t(warningKey(w.code), w.params));
    }
  }
  const parts = preview?.option.parts ?? [];
  const notes = [
    ...target.notes.map((n) => t(n.code, n.params)),
    ...(data.pending ? [t('pdf.pending')] : []),
    ...(legacy.length ? [t('pdf.legacy', { n: legacy.length })] : []),
    ...(measured.length ? [t('pdf.measured', { n: measured.length })] : []),
    ...(omitted.length
      ? [
          t('pdf.omitted', {
            n: omitted.length,
            names:
              omitted
                .slice(0, 3)
                .map((b) => Array.from(b.name).slice(0, 26).join(''))
                .join(', ') + (omitted.length > 3 ? '…' : ''),
          }),
        ]
      : []),
    ...warnings,
    t('pdf.model', { hz: Math.round(Math.max(base.facts.schroederHz, shown.facts.schroederHz)) }),
    t('pdf.materials') + (!entry.checkedAgainstSource ? ' ' + t('pdf.unchecked') : ''),
  ];
  const bands = BAND_CENTERS_HZ.map((hz, i) => {
    const [lo, hi] = target.bandTolerance[i];
    return {
      hz,
      min: target.min * lo,
      max: target.max * hi,
      current: base.result.eyring[i],
      proposal: preview ? shown.result.eyring[i] : undefined,
      label: range(target.min * lo, target.max * hi),
    };
  });
  const changes = parts.map((p) =>
    t('fix.area', { area: num(p.area), name: t(('fix.' + p.item.key) as MessageKey) }),
  );
  const instructions = preview
    ? [
        changes.join('   +   '),
        ...(parts.some((p) => p.item.key === 'curtain') ? [t('fix.fabric')] : []),
        ...(preview.weakBass ? [t('fix.bass')] : []),
        t('pdf.fit'),
      ]
    : [
        verdict.absorption.toLimit === 0
          ? t('pdf.review')
          : t(verdict.absorption.toLimit > 0 ? 'verdict.fix.add' : 'verdict.fix.remove', {
              area: Math.max(0.1, Math.round(Math.abs(verdict.absorption.toLimit) * 10) / 10),
              target: num(verdict.absorption.toLimit > 0 ? target.max : target.min),
            }),
      ];
  return {
    name: name.replace(/\s+/gu, ' ').trim() || t(`roomType.${type}`),
    date: new Intl.DateTimeFormat(lang, { dateStyle: 'medium' }).format(date),
    title: t('app.title'),
    type: t(`roomType.${type}`),
    dimensions: t('pdf.size', {
      l: num(f.planLength),
      w: num(f.planWidth),
      h:
        f.minHeight === f.maxHeight
          ? num(f.maxHeight)
          : t('pdf.height', { low: num(f.minHeight), high: num(f.maxHeight) }),
      area: num(f.floorArea),
      volume: num(f.volume),
    }),
    headline: t(`verdict.headline.${verdict.level}`, { room: t(`roomType.${type}.inSentence`) }),
    summary: t(
      verdict.offBy.seconds > 0
        ? 'verdict.summary.above'
        : verdict.offBy.seconds < 0
          ? 'verdict.summary.below'
          : 'verdict.summary.inside',
      {
        t: num(verdict.tMid),
        percent: Math.round(Math.abs(verdict.offBy.percent)),
        min: num(target.min),
        max: num(target.max),
      },
    ),
    current: seconds(midValue(base.result.eyring)),
    proposal: preview ? seconds(verdict.tMid) : undefined,
    goal: range(target.min, target.max),
    basis: t(`verdict.basis.${entry.basis}`),
    bands,
    seconds,
    notes,
    instructions,
    furniture: doc.furniture.map(footprint),
    openings: allOpenings(doc).map(({ index, opening: o }) => {
      const a = doc.vertices[index],
        b = doc.vertices[(index + 1) % doc.vertices.length];
      const length = outerWallLength(doc, index);
      const at = (d: number) => ({
        x: a.x + ((b.x - a.x) * d) / length,
        z: a.z + ((b.z - a.z) * d) / length,
      });
      return { kind: o.kind, start: at(o.offset), end: at(o.offset + o.width) };
    }),
    outline: [doc.vertices, ...doc.holes.map((h) => h.vertices)],
    labels: {
      current: t('pdf.current'),
      proposal: t('pdf.proposal'),
      goal: t('pdf.goal'),
      chart: t('pdf.chart'),
      mid: t('pdf.mid'),
      limits: t('pdf.limits'),
      disclaimer: t('app.disclaimer'),
      action: t(preview ? 'pdf.treatment' : 'pdf.next'),
      frequency: t('card.col.hz'),
      scope: t(preview ? 'pdf.comparison' : 'pdf.baseline'),
    },
  };
}
export type ClientReport = ReturnType<typeof clientReport>;
