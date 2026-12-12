import { roomShape } from '../editor/room-model/panel-layout';
import { RoomDoc } from '../editor/room-model/types';
import { airAttenuationPerBand } from './air';
import { BandValues } from './bands';
import { ReverbInput } from './reverb';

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
  const surfaces = shape.surfaces.map((s) => {
    const absorption = absorptionOf(s.materialId);
    if (!absorption) missing.add(s.materialId);
    return { id: s.id, area: s.area, absorption: absorption ?? [] };
  });
  if (missing.size > 0) return { ok: false, missingMaterialIds: [...missing] };
  return {
    ok: true,
    input: {
      volume: shape.volume,
      surfaces,
      airAttenuationPerMetre: airAttenuationPerBand({
        temperatureC: doc.environment.temperatureC,
        humidityPct: doc.environment.humidityPct,
      }),
    },
  };
}
