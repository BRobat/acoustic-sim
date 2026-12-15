import { furnishedLayout } from '../editor/room-model/stereo';
import { BUILT_IN } from '../core/api/built-in-materials';
import { quickRoomDoc } from '../editor/room-model/quick-room';
import { isRejection, RoomDoc } from '../editor/room-model/types';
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
  return { ...room, schemaVersion: 6, furniture: furnishedLayout };
}
