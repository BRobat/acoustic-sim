import { listening, listeningRoom } from './listening';
import { segmentEntersBox, furnitureExtent } from '../editor/room-model/panel-layout';
import { furnitureFits } from '../editor/room-model/furniture';

it('matches the visible geometry, speaker and seat to each simulated path', () => {
  expect(listening.results.length).toBe(3);
  listening.results.forEach((result, index) => {
    const room = listeningRoom(index);
    for (const f of room.furniture) expect(furnitureFits(room, f)).toBe(true);
    listening.speakers.forEach((source, s) => {
      listening.seats.forEach((seat, r) => {
        const blocked = room.furniture.some(
          (f) => furnitureExtent(room, f).top > seat.y && segmentEntersBox(f, source, seat),
        );
        const response = result.channels[s][r];
        expect(response.direct).toBe(!blocked);
        expect(response.bands).toHaveLength(6);
        expect(response.bands.every(Number.isFinite)).toBe(true);
      });
    });
  });
});
it('moves the same bookcase clear of the left channel without claiming a big gain', () => {
  const [, divider, wall] = listening.results;
  expect(divider.channels[0][0].direct).toBe(false);
  expect(wall.channels[0][0].direct).toBe(true);
  expect(Math.abs(wall.channels[0][0].bands[3] - divider.channels[0][0].bands[3])).toBeLessThan(
    0.5,
  );
});
