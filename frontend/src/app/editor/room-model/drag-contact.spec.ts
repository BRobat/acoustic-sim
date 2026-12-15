import { dragFurniture } from './drag-contact';
import { moveWall } from './move-wall';
import { rect } from './room-test-utils';
import { Furniture } from './types';
import { furnitureFits } from './furniture';

function box(id: string, x: number, z = 2): Furniture {
  return { id, name: id, x, z, width: 1, height: 1, depth: 1, yawDeg: 0, materialId: 'wood' };
}

describe('Contact during a pointer drag', () => {
  it('stops a wall at contact and lets it move back away', () => {
    const doc = { ...rect(), furniture: [box('a', 2)] };
    const stop = moveWall(doc, 'w1', -3);
    expect(stop.appliedD).toBe(-1.5);
    expect(moveWall(stop.doc, 'w1', 0.5).appliedD).toBe(0.5);
  });
  it('detects an obstacle thinner than a single wall step', () => {
    const doc = { ...rect(), furniture: [{ ...box('a', 2, 1.05), depth: 0.04 }] };
    expect(moveWall(doc, 'w1', -3).appliedD).toBe(-1);
  });
  it('prevents a fast pointer crossing a thin box and allows sliding and reversal', () => {
    const doc = { ...rect(), furniture: [box('a', 1), { ...box('b', 3), width: 0.04 }] };
    const stop = dragFurniture(doc, ['a'], 4, 0);
    expect(stop.furniture[0].x).toBeCloseTo(2.48);
    expect(dragFurniture(stop, ['a'], 1, 0)).toBe(stop);
    expect(dragFurniture(stop, ['a'], 0, 4).furniture[0].z).toBeCloseTo(3.5);
    expect(dragFurniture(stop, ['a'], -5, 0).furniture[0].x).toBeCloseTo(0.5);
  });
  it('preserves offsets when a rotated group member touches the wall', () => {
    const doc = { ...rect(), furniture: [box('a', 1), { ...box('b', 3), yawDeg: 45 }] };
    const next = dragFurniture(doc, ['a', 'b'], 8, 0);
    expect(next.furniture[1].x).toBeCloseTo(6 - Math.SQRT1_2);
    expect(next.furniture[1].x - next.furniture[0].x).toBeCloseTo(2);
    expect(furnitureFits(next, next.furniture[1])).toBe(true);
  });
  it('allows stacking, stops descent on contact and stays below the ceiling', () => {
    const doc = { ...rect(), furniture: [box('a', 1), { ...box('b', 1), elevation: 1.6 }] };
    const down = dragFurniture(doc, ['b'], 0, 0, -2);
    expect(down.furniture[1].elevation).toBeCloseTo(1);
    expect(dragFurniture(down, ['b'], 0, 0, 3).furniture[1].elevation).toBeLessThan(2);
    expect(dragFurniture(down, ['b'], 2, 0).furniture[1].x).toBe(3);
  });
});
