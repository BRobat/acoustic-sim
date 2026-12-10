/** Fixed ids of the backend's built-in materials. Names may be edited, so always look these up by id. */
const id = (nn: string) => `0b1e0000-0000-4000-8000-0000000000${nn}`;

export const BUILT_IN = {
  concrete: id('01'),
  brick: id('02'),
  plasterboard: id('03'),
  glass: id('04'),
  woodPanel: id('05'),
  carpet: id('06'),
  curtain: id('07'),
  ceilingTile: id('08'),
  mineralWool: id('09'),
  audience: id('0a'),
  parquet: id('0b'),
} as const;

/** Materials of the default room. */
export const DEFAULT_ROOM_MATERIALS = {
  wallMaterialId: BUILT_IN.plasterboard,
  floorMaterialId: BUILT_IN.parquet,
  ceilingMaterialId: BUILT_IN.plasterboard,
} as const;

/** Material of a new furniture box. */
export const DEFAULT_FURNITURE_MATERIAL = BUILT_IN.woodPanel;
