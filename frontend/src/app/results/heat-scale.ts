import type { SimMethod } from '../core/api/dto';
import type { Palette } from '../core/settings/palette';

// Equally spaced sRGB stops at the five labelled values.
const ramps = {
  'red-green': {
    Wave: ['#303b88', '#168cc4', '#43c4a0', '#ffcf52', '#de3835'],
    Geometric: ['#352466', '#3e509e', '#137f95', '#21b878', '#d2f16a'],
  },
  'colour-blind': {
    Wave: ['#302665', '#874997', '#d25d62', '#fa9635', '#fff39c'],
    Geometric: ['#22245d', '#3c52a8', '#258ace', '#44c8d6', '#d5fbde'],
  },
} as const;

// During comparison each method adds its own contribution to a common base.
export const HEAT_BASE = '#19233c';
const contributions = {
  'red-green': { Wave: '#e32108', Geometric: '#0bc22e' },
  'colour-blind': { Wave: '#f37a06', Geometric: '#166bc3' },
} as const;

export function heatRamp(method: SimMethod, palette: Palette): readonly string[] {
  return ramps[palette][method];
}

export function methodTint(method: SimMethod, palette: Palette): string {
  return contributions[palette][method];
}

export function compositeColour(...colours: string[]): string {
  const channels = [1, 3, 5].map(i => [HEAT_BASE, ...colours].reduce(
    (sum, hex) => sum + parseInt(hex.slice(i, i + 2), 16), 0,
  ));
  return '#' + channels.map(v => Math.min(v, 255).toString(16).padStart(2, '0')).join('');
}
