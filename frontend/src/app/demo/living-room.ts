import { pair } from '../editor/room-model/stereo';
import { BUILT_IN } from '../core/api/built-in-materials';
import { quickRoomDoc } from '../editor/room-model/quick-room';
import { Furniture, isRejection, RoomDoc } from '../editor/room-model/types';
import { DEFAULT_DEMO_FORM } from './demo.store';

export const livingForm = {
  ...DEFAULT_DEMO_FORM,
  length: 5.6,
  width: 4.4,
  height: 2.8,
  openings: DEFAULT_DEMO_FORM.openings.map((o) =>
    o.kind === 'window' ? { ...o, width: 3, height: 2, sill: 0.45 } : o,
  ),
};

export function livingRoom(): RoomDoc {
  const room = quickRoomDoc(livingForm);
  if (isRejection(room)) throw Error(room.reason);
  function item(
    id: string,
    name: string,
    x: number,
    z: number,
    width: number,
    depth: number,
    height: number,
    yawDeg = 0,
  ): Furniture {
    return {
      id: 'demo-' + id,
      name,
      x,
      z,
      width,
      depth,
      height,
      yawDeg,
      materialId: BUILT_IN.woodPanel,
      furnishingType: id === 'table' ? undefined : id,
    };
  }
  return {
    ...room,
    schemaVersion: 6,
    furniture: [
      item('sofa', 'Sofa', 0.66, 2.38, 2.68, 1, 0.9, -90),
      item('table', 'Coffee table', 2.24, 2.36, 1.35, 0.76, 0.39, -90),
      item('armchair', 'Armchair', 3.65, 3.35, 0.94, 0.9, 0.88, 131),
      item('bookshelf-full', 'Bookshelf', 4.98, 0.24, 1.05, 0.36, 2.04),
      ...pair,
    ],
  };
}
