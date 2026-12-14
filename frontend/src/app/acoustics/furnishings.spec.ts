import { DEFAULT_DEMO_FORM } from '../demo/demo.store';
import { quickRoomDoc } from '../editor/room-model/quick-room';
import { isRejection } from '../editor/room-model/types';
import { analyseRoomDoc } from './from-room-doc';
import { libraryMaterial } from './material-library';
import { resolveTarget, targetFor } from './targets';
import { treatmentPreviews, treatments } from './furnishings';

it('uses cited materials and covers the flat window area once, even in a combined treatment', () => {
  for (const t of treatments) {
    expect(t.citation).toContain(t.material.source.item);
    expect(t.material.checkedAgainstSource).toBe(false);
  }
  const doc = quickRoomDoc(DEFAULT_DEMO_FORM);
  if (isRejection(doc)) throw Error(doc.reason);
  const a = analyseRoomDoc(doc, (id) => libraryMaterial(id)?.absorption);
  if (!a.ok) throw Error('material');
  const fixes = treatmentPreviews(doc, a.input, resolveTarget(targetFor('living-room')!, 52));
  expect(fixes.length).toBeLessThanOrEqual(3);
  const f = fixes.find((x) => x.option.key === 'rug-curtain')!;
  expect(f.option.parts.map((p) => p.area)).toEqual([6, 2.25]);
  // 500 Hz: replace 6 m² of parquet and 1.5 × 1.5 m of glass.
  expect(f.result.absorptionArea[2] - a.result.absorptionArea[2]).toBeCloseTo(
    6 * (0.57 - 0.07) + 2.25 * (0.55 - 0.18),
    9,
  );
  expect(f.result.totalSurfaceArea).toBeCloseTo(a.result.totalSurfaceArea, 9);
});
it('distributes panels across equal wall finishes without changing net absorption', () => {
  const doc = quickRoomDoc(DEFAULT_DEMO_FORM);
  if (isRejection(doc)) throw Error(doc.reason);
  const a = analyseRoomDoc(doc, (id) => libraryMaterial(id)?.absorption);
  if (!a.ok) throw Error('material');
  const panel = treatmentPreviews(doc, a.input, resolveTarget(targetFor('living-room')!, 52)).find(
    (f) => f.option.key === 'panel',
  )!;
  const part = panel.option.parts[0];
  expect(part.changes).toHaveLength(4);
  expect(part.changes.reduce((n, c) => n + (c.kind === 'cover' ? c.area : 0), 0)).toBeCloseTo(
    part.area,
    8,
  );
  expect(panel.result.absorptionArea[2] - a.result.absorptionArea[2]).toBeCloseTo(
    part.area * (0.99 - 0.02),
    8,
  );
});
