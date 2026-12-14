import { TestBed } from '@angular/core/testing';
import { analyseRoomDoc } from '../acoustics/from-room-doc';
import { treatmentPreviews } from '../acoustics/furnishings';
import { libraryMaterial, resolveTarget, targetFor, roomVerdict } from '../acoustics';
import { DEFAULT_DEMO_FORM } from '../demo/demo.store';
import { quickRoomDoc } from '../editor/room-model/quick-room';
import { isRejection } from '../editor/room-model/types';
import { I18nService } from '../i18n/i18n.service';
import { clientReport } from './client-report';

function fixture() {
  const doc = quickRoomDoc(DEFAULT_DEMO_FORM);
  if (isRejection(doc)) throw Error(doc.reason);
  const base = analyseRoomDoc(doc, (id) => libraryMaterial(id)?.absorption);
  if (!base.ok) throw Error('Missing material');
  const type = 'living-room' as const;
  const entry = targetFor(type)!;
  const target = resolveTarget(entry, base.result.volume);
  const verdict = roomVerdict({
    volume: base.result.volume,
    reverbTimes: base.result.eyring,
    target,
  });
  return {
    doc,
    name: 'Pokój w Łodzi',
    base,
    shown: base,
    target,
    entry,
    type,
    verdict,
    pending: false,
  };
}
it('maps the current room and preserves local numbers and caveats', () => {
  const data = fixture();
  const i18n = TestBed.inject(I18nService);
  i18n.lang.set('pl');
  const report = clientReport(data, i18n);
  expect(report.proposal).toBeUndefined();
  expect(report.goal).toBe('0,4–0,6 s');
  expect(report.bands.map((b) => b.current)).toEqual(data.base.result.eyring);
  expect(report.notes.join(' ')).toContain('not been verified');
  expect(report.openings.map((o) => o.kind)).toEqual(['window', 'door']);
  expect(report.dimensions).toContain('52 m³');
});
it('keeps current values distinct from a combined preview', () => {
  TestBed.inject(I18nService).lang.set('en');
  const data = fixture();
  const preview = treatmentPreviews(data.doc, data.base.input, data.target).find(
    (f) => f.option.key === 'rug-curtain',
  )!;
  const shown = { ...data.base, result: preview.result, input: preview.room };
  const r = clientReport(
    { ...data, shown, preview, verdict: preview.after },
    TestBed.inject(I18nService),
  );
  expect(r.bands.map((b) => b.proposal)).toEqual(preview.result.eyring);
  expect(r.current).not.toEqual(r.proposal);
  expect(r.instructions.join(' ')).toContain('flat window area');
  expect(r.instructions[0]).toContain('6 m²');
  expect(r.instructions[0]).toContain('2.25 m²');
});
