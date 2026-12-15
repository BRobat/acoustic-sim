import catalogue from '../../../../shared/furnishings/catalogue.json';
import { RoomDoc } from '../editor/room-model/types';
import { roomShape } from '../editor/room-model/panel-layout';
import { allOpenings } from '../editor/room-model/openings';
import { citationOf, libraryMaterial, MATERIAL_LIBRARY } from './material-library';
import { PANEL, wallPanels } from '../editor/room-model/wall-panels';
import { Change, evaluateOptions, rankFixes } from './fixes';
import { ReverbInput } from './reverb';
import { ResolvedTarget } from './targets';

export const furnishingTypes = catalogue.objects;
export const treatments = catalogue.treatments.map((item) => {
  const material = MATERIAL_LIBRARY.materials.find((m) => m.key === item.material);
  if (!material) throw new Error('Missing treatment material: ' + item.material);
  return { ...item, material, citation: citationOf(material) };
});

interface Part {
  item: (typeof treatments)[number];
  area: number;
  changes: Change[];
}

/** Allocate one material across matching patches, largest first. Areas are net of
 * openings. This is an area budget, not a geometric placement or fit check. */
function* allocations(doc: RoomDoc, input: ReverbInput) {
  const surfaces = roomShape(doc).surfaces.filter((s) => !s.riserOf);
  const windows = allOpenings(doc).map((x) => x.opening);
  const net = new Map(input.surfaces.map((s) => [s.id, s.area]));
  for (const item of treatments) {
    const patches = [...surfaces, ...windows]
      .filter(
        (s) =>
          s.kind === item.surface &&
          (!item.requires || libraryMaterial(s.materialId)?.key === item.requires) &&
          s.materialId !== item.material.id,
      )
      .map((s) => ({ id: s.id, materialId: s.materialId, area: net.get(s.id) ?? 0 }))
      .filter((s) => s.area > 0)
      .sort((a, b) => b.area - a.area);
    const available = patches.reduce((sum, s) => sum + s.area, 0);
    if (!available) continue;
    // Spread panels across walls with the same substrate. Keep the amount
    // replaced on each material identical to the largest-first allocation.
    const panels = item.surface === 'wall';
    const totals = new Map<string, number>();
    const group = (p: (typeof patches)[number]) => (panels ? p.materialId : p.id);
    for (const p of patches) totals.set(group(p), (totals.get(group(p)) ?? 0) + p.area);
    const make = (area: number): Part => {
      let remaining = area;
      const used = new Map<string, number>();
      for (const p of patches) {
        if (remaining < 1e-9) break;
        const amount = Math.min(remaining, p.area);
        used.set(group(p), (used.get(group(p)) ?? 0) + amount);
        remaining -= amount;
      }
      const changes: Change[] = [];
      for (const p of patches) {
        const amount = used.get(group(p));
        if (amount)
          changes.push({
            kind: 'cover',
            surfaceId: p.id,
            area: amount * (p.area / totals.get(group(p))!),
            absorption: item.material.absorption,
          });
      }
      return { item, area, changes };
    };
    yield { item, available, make, patches, surfaces };
  }
}

export function treatmentPreviews(doc: RoomDoc, input: ReverbInput, target: ResolvedTarget) {
  const options: { key: string; parts: Part[]; changes: Change[] }[] = [];
  const singles = new Map<string, Part>();
  for (const { item, available, make } of allocations(doc, input)) {
    // Sample half-metre increments in small rooms and cap work for large projects.
    const steps = Math.min(32, Math.ceil(available * 2));
    for (let i = 1; i <= steps; i++) {
      const part = make(Math.min(available, (i * Math.ceil((available * 2) / steps)) / 2));
      options.push({ key: item.key, parts: [part], changes: part.changes });
      if (part.area >= available) break;
    }
    singles.set(item.key, make(Math.min(available, item.key === 'rug' ? 6 : available)));
  }
  const rug = singles.get('rug'),
    curtain = singles.get('curtain');
  if (rug && curtain)
    options.push({
      key: 'rug-curtain',
      parts: [rug, curtain],
      changes: [...rug.changes, ...curtain.changes],
    });
  return rankFixes(input, target, options);
}

export interface Proposal {
  rug: boolean;
  rugArea: number;
  curtain: boolean;
  windowPercent: number;
  panel: boolean;
  carpet: boolean;
}

/** Manual proposals retain the requested sizes. Never silently shrink a rug or
 * substitute a different treatment when the room no longer accommodates it. */
export function compareProposal(
  doc: RoomDoc,
  input: ReverbInput,
  target: ResolvedTarget,
  proposal: Proposal,
) {
  const parts: Part[] = [];
  const limits: Record<string, number> = {};
  for (const { item, available, make, patches, surfaces } of allocations(doc, input)) {
    if (item.key === 'panel') {
      const changes: Change[] = [];
      let area = 0;
      for (const p of patches) {
        const surface = surfaces.find((s) => s.id === p.id)!;
        const size = wallPanels(doc, surface).length * PANEL.width * PANEL.height;
        if (!size || size > p.area) continue;
        area += size;
        changes.push({
          kind: 'cover',
          surfaceId: p.id,
          area: size,
          absorption: item.material.absorption,
        });
      }
      limits['panel'] = area;
      if (proposal.panel && area) parts.push({ item, area, changes });
      continue;
    }
    limits[item.key] = available;
    if (item.key === 'rug' && proposal.rug && proposal.rugArea > 0 && proposal.rugArea <= available)
      parts.push(make(proposal.rugArea));
    if (
      item.key === 'curtain' &&
      proposal.curtain &&
      proposal.windowPercent > 0 &&
      proposal.windowPercent <= 100
    )
      parts.push(make(available * (proposal.windowPercent / 100)));
    if (item.key === 'carpet' && proposal.carpet) parts.push(make(available));
  }
  const keys = ['rug', 'curtain', 'panel', 'carpet'] as const;
  const invalid =
    (proposal.rug && proposal.carpet) ||
    keys.some((k) => proposal[k] && !parts.some((p) => p.item.key === k));
  const option = {
    key: parts.map((p) => p.item.key).join('-'),
    parts,
    changes: parts.flatMap((p) => p.changes),
  };
  const result = invalid || !parts.length ? undefined : evaluateOptions(input, target, [option])[0];
  return { limits, invalid, result };
}
