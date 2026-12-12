import libraryJson from '../../../../shared/materials/library.json';
import { BAND_COUNT, BandValues } from './bands';

/**
 * The built-in material library (`shared/materials/library.json`), shared with the backend seed. Every entry cites
 * where its absorption coefficients come from.
 */

export interface MaterialReference {
  readonly kind: 'textbook' | 'standard' | 'test-report' | 'manufacturer';
  readonly citation: string;
  readonly url?: string;
  readonly todo?: string;
}

export interface MaterialSource {
  /** Key into `references`. */
  readonly ref: string;
  /** The entry's name or row in the source. */
  readonly item: string;
  /** Edition, table and page, or report number, once confirmed. */
  readonly locator?: string;
}

export interface LibraryMaterial {
  readonly id: string;
  /** Stable, language-neutral key (used for translations). */
  readonly key: string;
  /** English display name. */
  readonly name: string;
  readonly category: string;
  readonly absorption: BandValues;
  readonly scattering: number;
  readonly mounting?: string;
  readonly source: MaterialSource;
  readonly notes?: string;
  readonly checkedAgainstSource: boolean;
}

export interface MaterialLibrary {
  readonly schemaVersion: number;
  readonly bandsHz: readonly number[];
  readonly references: Readonly<Record<string, MaterialReference>>;
  readonly materials: readonly LibraryMaterial[];
}

export const MATERIAL_LIBRARY: MaterialLibrary = libraryJson as MaterialLibrary;

const byId = new Map(MATERIAL_LIBRARY.materials.map((m) => [m.id, m]));

export function libraryMaterial(id: string): LibraryMaterial | undefined {
  return byId.get(id);
}

/** The full citation for a library material, e.g. for tooltips and the PDF report. */
export function citationOf(
  m: LibraryMaterial,
  library: MaterialLibrary = MATERIAL_LIBRARY,
): string {
  const ref = library.references[m.source.ref];
  const where = m.source.locator ? `, ${m.source.locator}` : '';
  return `${ref?.citation ?? m.source.ref}${where} — “${m.source.item}”`;
}

/** Problems with a library: used by its unit test, and by a future custom-library import. */
export function libraryProblems(library: MaterialLibrary): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  const keys = new Set<string>();
  if (library.bandsHz.join() !== '125,250,500,1000,2000,4000')
    problems.push('bandsHz must be 125…4000 Hz');
  for (const m of library.materials) {
    const at = `material ${m.key || m.id}`;
    if (ids.has(m.id)) problems.push(`${at}: duplicate id`);
    if (keys.has(m.key)) problems.push(`${at}: duplicate key`);
    ids.add(m.id);
    keys.add(m.key);
    if (!m.name) problems.push(`${at}: missing name`);
    if (m.absorption.length !== BAND_COUNT)
      problems.push(`${at}: needs ${BAND_COUNT} absorption values`);
    if (m.absorption.some((a) => !(a >= 0 && a <= 0.99)))
      problems.push(`${at}: absorption must be in [0, 0.99]`);
    if (!(m.scattering >= 0 && m.scattering <= 1))
      problems.push(`${at}: scattering must be in [0, 1]`);
    if (!m.source?.item) problems.push(`${at}: missing source item`);
    if (!library.references[m.source?.ref])
      problems.push(`${at}: unknown reference '${m.source?.ref}'`);
    if (m.checkedAgainstSource && !m.source.locator)
      problems.push(`${at}: checked entries need a locator (edition/page)`);
  }
  return problems;
}
