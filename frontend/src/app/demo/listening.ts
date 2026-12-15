import fixture from '../../../../shared/listening.json';
import { BUILT_IN } from '../core/api/built-in-materials';
import { quickRoomDoc } from '../editor/room-model/quick-room';
import { isRejection, type RoomDoc } from '../editor/room-model/types';
import { DEFAULT_DEMO_FORM } from './demo.store';

export const listening = fixture;
export function listeningRoom(index: number): RoomDoc {
  const room = quickRoomDoc({
    ...DEFAULT_DEMO_FORM,
    length: fixture.length,
    width: fixture.width,
    height: fixture.height,
    openings: [],
  });
  if (isRejection(room)) throw Error(room.reason);
  return {
    ...room,
    schemaVersion: 6,
    sources: [],
    receivers: [],
    furniture: fixture.results[index].furniture.map((f) => ({
      ...f,
      id: 'listening-' + f.id,
      materialId: BUILT_IN.woodPanel,
      furnishingType: f.id === 'shelf' ? 'bookshelf-full' : undefined,
    })),
  };
}
