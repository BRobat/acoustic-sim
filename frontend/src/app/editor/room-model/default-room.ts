import { IdFactory, RoomDoc, defaultIdFactory } from './types';

export interface DefaultRoomOptions {
  wallMaterialId: string;
  floorMaterialId: string;
  ceilingMaterialId: string;
  newId?: IdFactory;
}

/** A new room: 6 × 4 m, 3 m high, snap 0.1 m, one omni source and one receiver (spec §3.1). */
export function createDefaultRoom(opts: DefaultRoomOptions): RoomDoc {
  const id = opts.newId ?? defaultIdFactory;
  const corners: [number, number][] = [
    [0, 0],
    [6, 0],
    [6, 4],
    [0, 4],
  ];
  return {
    schemaVersion: 1,
    height: 3,
    snapStep: 0.1,
    vertices: corners.map(([x, z]) => ({ id: id(), x, z })),
    walls: corners.map(() => ({ id: id(), materialId: opts.wallMaterialId })),
    holes: [],
    floor: { id: id(), materialId: opts.floorMaterialId },
    ceiling: { id: id(), materialId: opts.ceilingMaterialId },
    panels: [],
    furniture: [],
    sources: [
      {
        id: id(),
        name: 'Source 1',
        position: { x: 1.5, y: 1.5, z: 2 },
        pattern: 'Omni',
        yawDeg: 0,
        pitchDeg: 0,
        level: { overallDb: 90, spectrum: 'Pink', bandsDb: null },
      },
    ],
    receivers: [{ id: id(), name: 'Receiver 1', position: { x: 4.5, y: 1.2, z: 2 } }],
    environment: {
      temperatureC: 20,
      humidityPct: 50,
      backgroundNoiseDb: [40, 35, 30, 25, 20, 18],
    },
    heatmap: { heightM: 1.2 },
  };
}
