import { createDefaultRoom } from '../../../editor/room-model';
import { DEFAULT_ROOM_MATERIALS } from '../built-in-materials';
import { SimMethod, VersionDto } from '../dto';
import { SIM_PRESETS } from '../sim-presets';
import { MOCK_BUILT_IN_MATERIALS } from './mock-materials.api';
import { generateMockResult } from './mock-results';

describe('generateMockResult', () => {
  const room = createDefaultRoom(DEFAULT_ROOM_MATERIALS);
  const snapshot = MOCK_BUILT_IN_MATERIALS.map(({ id, name, absorption, scattering }) => ({
    id,
    name,
    absorption,
    scattering,
  }));
  const version = (geometry = room): VersionDto => ({
    versionNo: 1,
    createdAt: '',
    geometry,
    materialsSnapshot: snapshot,
  });
  const flag = (v: VersionDto, m: SimMethod) =>
    generateMockResult(v, 'job', m, SIM_PRESETS.Draft).metadata.approximateGeometry;

  it('refuses to guess a material missing from the snapshot', () => {
    expect(() =>
      generateMockResult(
        { ...version(), materialsSnapshot: [] },
        'job',
        'Geometric',
        SIM_PRESETS.Draft,
      ),
    ).toThrow(/missing/);
  });

  it('flags approximateGeometry only for Wave in a room with an angled wall', () => {
    // (6, 4) → (5, 4): the wall from (6, 0) becomes angled.
    const angled = {
      ...room,
      vertices: room.vertices.map((v, i) => (i === 2 ? { ...v, x: 5 } : v)),
    };
    expect(flag(version(angled), 'Wave')).toBe(true);
    expect(flag(version(angled), 'Geometric')).toBe(false);
    expect(flag(version(), 'Wave')).toBe(false);
  });
});
