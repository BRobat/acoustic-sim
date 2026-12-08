import { addReceiver, addSource, deleteObject, moveObject, normalizeAim, updateSource } from './objects';
import { geometryFitsSnap, setEnvironment, setHeatmapHeight, setHeight, setSnapStep, setSurfaceMaterial } from './room-props';
import { ok, poly, rect, seqIds } from './room-test-utils';

describe('sources and receivers', () => {
  it('adds with sequential names and new ids', () => {
    const doc = rect();
    const a = addSource(doc, { x: 1, y: 1.5, z: 1 }, seqIds('s'));
    expect(a.id).toBe('s1');
    expect(a.doc.sources[1]).toMatchObject({ name: 'Source 2', pattern: 'Omni' });
    const b = addReceiver(a.doc, { x: 2, y: 1.2, z: 2 }, seqIds('r'));
    expect(b.doc.receivers.map((r) => r.name)).toEqual(['Receiver 1', 'Receiver 2']);
    expect(b.doc.sources).toBe(a.doc.sources);
  });

  it('moves and deletes', () => {
    const doc = rect();
    const id = doc.receivers[0].id;
    const moved = ok(moveObject(doc, id, { x: 1, y: 1, z: 1 }));
    expect(moved.receivers[0].position).toEqual({ x: 1, y: 1, z: 1 });
    expect(moved.sources).toBe(doc.sources);
    expect(ok(deleteObject(moved, id)).receivers).toEqual([]);
    expect(deleteObject(doc, 'nope')).toMatchObject({ kind: 'rejection' });
  });

  it('updates source settings; custom spectrum gets 6 bands, others none', () => {
    const doc = rect();
    const id = doc.sources[0].id;
    const custom = ok(updateSource(doc, id, { pattern: 'Cardioid', level: { spectrum: 'Custom' } }));
    expect(custom.sources[0].pattern).toBe('Cardioid');
    expect(custom.sources[0].level.bandsDb).toHaveLength(6);
    const pink = ok(updateSource(custom, id, { level: { spectrum: 'Pink' } }));
    expect(pink.sources[0].level.bandsDb).toBeNull();
  });

  it('normalises aim', () => {
    expect(normalizeAim(270, 100)).toEqual({ yawDeg: -90, pitchDeg: 90 });
    expect(normalizeAim(-180, 0)).toEqual({ yawDeg: 180, pitchDeg: 0 });
  });
});

describe('room properties', () => {
  it('height is snapped and at least 2·snapStep / 0.5 m', () => {
    expect(ok(setHeight(rect(), 2.73)).height).toBe(2.7);
    expect(ok(setHeight(rect(), 0.1)).height).toBe(0.5);
    const doc = rect();
    expect(setHeight(doc, 3)).toBe(doc);
  });

  it('snap step never moves geometry and is refused when walls are off the new grid', () => {
    const doc = rect();
    const r = ok(setSnapStep(doc, 0.5));
    expect(r.snapStep).toBe(0.5);
    expect(r.vertices).toBe(doc.vertices);
    const odd = poly([
      [0, 0],
      [4.3, 0],
      [4.3, 4],
      [0, 4],
    ]);
    expect(geometryFitsSnap(odd, 0.25)).toBe(false);
    expect(setSnapStep(odd, 0.25)).toMatchObject({ kind: 'rejection' });
    expect(setSnapStep(doc, 0.3)).toMatchObject({ kind: 'rejection' });
  });

  it('sets surface materials for walls, floor and ceiling', () => {
    const doc = rect();
    expect(ok(setSurfaceMaterial(doc, 'w2', 'glass')).walls[1].materialId).toBe('glass');
    expect(ok(setSurfaceMaterial(doc, 'floor', 'carpet')).floor).toMatchObject({ materialId: 'carpet' });
    expect(ok(setSurfaceMaterial(doc, 'ceiling', 'tile')).ceiling).toMatchObject({ materialId: 'tile' });
    expect(setSurfaceMaterial(doc, 'w2', doc.walls[1].materialId)).toBe(doc);
  });

  it('environment and heatmap height', () => {
    const doc = rect();
    expect(ok(setEnvironment(doc, { temperatureC: 25 })).environment.temperatureC).toBe(25);
    expect(setEnvironment(doc, { backgroundNoiseDb: [1, 2] })).toMatchObject({ kind: 'rejection' });
    expect(ok(setHeatmapHeight(doc, 1.6)).heatmap.heightM).toBe(1.6);
    expect(setHeatmapHeight(doc, 3.5)).toMatchObject({ kind: 'rejection' });
  });
});
