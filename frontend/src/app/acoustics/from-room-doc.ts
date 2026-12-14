import { allOpenings } from '../editor/room-model/openings';
import { ceilingY, floorY, roomShape } from '../editor/room-model/panel-layout';
import { RoomDoc } from '../editor/room-model/types';
import { airAttenuationPerBand } from './air';
import { BandValues } from './bands';
import {
  AbsorbingSurface,
  ReverbInput,
  ReverbResult,
  estimateReverb,
  schroederFrequency,
} from './reverb';
import { InputWarning, RoomFacts, inputWarnings, isConvex, planRectangle } from './warnings';
import { withOpenings } from './surfaces';

/**
 * Adapter from the editor's room document to the calculation core's input. The core itself knows nothing about
 * geometry; this is the only place that does.
 */
export type DocReverbInput =
  | { readonly ok: true; readonly input: ReverbInput }
  /** Some surfaces use materials that are not known. Never guessed: the caller must ask the user. */
  | { readonly ok: false; readonly missingMaterialIds: readonly string[] };

export function reverbInputFromDoc(
  doc: RoomDoc,
  absorptionOf: (materialId: string) => BandValues | undefined,
): DocReverbInput {
  const shape = roomShape(doc);
  const missing = new Set<string>();
  const lookup = (materialId: string): BandValues => {
    const absorption = absorptionOf(materialId);
    if (!absorption) missing.add(materialId);
    return absorption ?? [];
  };
  const openingsByWall = new Map<string, ReturnType<typeof allOpenings>>();
  for (const x of allOpenings(doc))
    openingsByWall.set(x.wall.id, [...(openingsByWall.get(x.wall.id) ?? []), x]);

  // Legacy boxes keep their old surface model until the designer assigns a type.
  const typed = doc.furniture.filter((f) => f.furnishingType);
  const typedIds = new Set(typed.map((f) => f.id));
  const objects = typed.flatMap((f) =>
    f.rating ? [{ id: f.id, count: 1, absorptionArea: f.rating.absorptionArea }] : [],
  );
  const surfaces: AbsorbingSurface[] = shape.surfaces.flatMap((s) => {
    if (s.boxOf && typedIds.has(s.boxOf)) return [];
    const surface = { id: s.id, area: s.area, absorption: lookup(s.materialId) };
    const openings = openingsByWall.get(s.id);
    if (!openings) return [surface];
    // Windows and doors replace part of the wall's area with their own material.
    return withOpenings(
      surface,
      openings.map(({ opening: o }) => ({
        id: o.id,
        area: o.width * o.height,
        absorption: lookup(o.materialId),
      })),
    );
  });
  if (missing.size > 0) return { ok: false, missingMaterialIds: [...missing] };
  return {
    ok: true,
    input: {
      volume: shape.volume,
      objects,
      surfaces,
      airAttenuationPerMetre: airAttenuationPerBand({
        temperatureC: doc.environment.temperatureC,
        humidityPct: doc.environment.humidityPct,
      }),
    },
  };
}

/** Everything the UI shows for a room: the estimate, the facts behind it and the plausibility warnings. */
export interface RoomAnalysis {
  readonly input: ReverbInput;
  readonly result: ReverbResult;
  readonly facts: RoomFacts;
  readonly warnings: InputWarning[];
}

export type DocAnalysis =
  | ({ readonly ok: true } & RoomAnalysis)
  | { readonly ok: false; readonly missingMaterialIds: readonly string[] };

export function analyseRoomDoc(
  doc: RoomDoc,
  absorptionOf: (materialId: string) => BandValues | undefined,
): DocAnalysis {
  const r = reverbInputFromDoc(doc, absorptionOf);
  if (!r.ok) return r;
  const result = estimateReverb(r.input);
  const shape = roomShape(doc);

  // Heights sampled at the corners and wall midpoints of the outer loop (exact for flat floors and ceilings).
  const samples = doc.vertices.flatMap((v, i) => {
    const w = doc.vertices[(i + 1) % doc.vertices.length];
    return [v, { x: (v.x + w.x) / 2, z: (v.z + w.z) / 2 }];
  });
  const heights = samples.map((p) => ceilingY(doc, p.x, p.z) - floorY(doc, p.x, p.z));
  const plan = planRectangle(doc.vertices);

  const facts: RoomFacts = {
    floorArea: shape.floorArea,
    volume: shape.volume,
    minHeight: Math.min(...heights),
    maxHeight: Math.max(...heights, shape.maxY - shape.minY),
    planLength: plan.length,
    planWidth: plan.width,
    convex: doc.holes.length === 0 && isConvex(doc.vertices),
    openingCount: allOpenings(doc).length,
    surfaces: r.input.surfaces,
    meanAbsorption: result.meanAbsorption,
    schroederHz: schroederFrequency(result.eyring, result.volume),
  };
  return { ok: true, input: r.input, result, facts, warnings: inputWarnings(facts) };
}
