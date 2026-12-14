import { Vector2 } from 'three';
import { coverageBounds, drape } from './treatment';

const square = (radius: number) => [
  new Vector2(-radius, -radius),
  new Vector2(-radius, radius),
  new Vector2(radius, radius),
  new Vector2(radius, -radius),
];
it('fits a panel area around an opening, excluding its glass', () => {
  const { half } = coverageBounds([square(2), square(0.5)], 3);
  // 2 m × 2 m panel zone minus a 1 m² window.
  expect(half.x).toBeCloseTo(1, 5);
  expect(half.y).toBeCloseTo(1, 5);
});
it('clips a floor covering to the L shape', () => {
  const ring = [
    [-2, -2],
    [2, -2],
    [2, 0],
    [0, 0],
    [0, 2],
    [-2, 2],
  ].map(([x, y]) => new Vector2(x, y));
  expect(coverageBounds([ring], 3).half.x).toBeCloseTo(1, 5);
});
it('uses projected window area and the correct wall side for the drape', () => {
  const mesh = drape(
    { kind: 'window', id: 'w', offset: 1, sill: 0.5, width: 2, height: 1.5, materialId: 'glass' },
    1.5,
    0,
    -1,
  );
  expect(mesh.geometry.parameters.width).toBeCloseTo(1);
  expect(mesh.position.x).toBe(2);
  expect(mesh.position.z).toBeLessThan(0);
});
