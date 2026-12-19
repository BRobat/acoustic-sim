import { BUILT_IN, DEFAULT_FURNITURE_MATERIAL } from '../../core/api/built-in-materials';

export const ROOM_TYPES = ['Kitchen', 'Living room', 'Bedroom'] as const;
type RoomType = typeof ROOM_TYPES[number];

function model<Id extends string>(
  id: Id, label: string, width: number, depth: number, height: number,
  rooms: readonly RoomType[], materialId = DEFAULT_FURNITURE_MATERIAL, elevation = 0,
) {
  return { id, label, size: { width, depth, height }, rooms, materialId, elevation } as const;
}

export const BOX = model('box', 'Box', 1, .6, .75, ROOM_TYPES);

export const FURNITURE_MODELS = [
  model('sofa', 'Sofa', 2.2, .9, .85, ['Living room'], BUILT_IN.audience),
  model('armchair', 'Armchair', .9, .85, .85, ['Living room', 'Bedroom'], BUILT_IN.audience),
  model('coffee-table', 'Coffee table', 1.2, .6, .4, ['Living room']),
  model('media-unit', 'TV console', 1.8, .4, .5, ['Living room', 'Bedroom']),
  model('tv', 'Television', 1.3, .25, .8, ['Living room', 'Bedroom'], BUILT_IN.glass),
  model('bookcase', 'Bookcase', .9, .32, 2, ['Living room', 'Bedroom']),
  model('floor-lamp', 'Floor lamp', .4, .4, 1.6, ['Living room', 'Bedroom']),
  model('base-cabinet', 'Base cabinet', .6, .6, .9, ['Kitchen']),
  model('wall-cabinet', 'Wall cabinet', .6, .35, .75, ['Kitchen'], BUILT_IN.woodPanel, 1.5),
  model('sink', 'Sink cabinet', .8, .6, 1.2, ['Kitchen']),
  model('range', 'Oven and hob', .6, .6, .9, ['Kitchen'], BUILT_IN.glass),
  model('fridge', 'Refrigerator', .8, .7, 1.9, ['Kitchen'], BUILT_IN.glass),
  model('island', 'Kitchen island', 1.8, .9, .9, ['Kitchen']),
  model('dining-table', 'Dining table', 1.6, .9, .75, ['Kitchen', 'Living room']),
  model('chair', 'Dining chair', .46, .5, .85, ROOM_TYPES, BUILT_IN.audience),
  model('bed', 'Bed', 1.8, 2.1, 1.1, ['Bedroom'], BUILT_IN.audience),
  model('nightstand', 'Bedside table', .5, .4, .5, ['Bedroom']),
  model('wardrobe', 'Wardrobe', 1.8, .6, 2.2, ['Bedroom']),
  model('drawers', 'Chest of drawers', 1.2, .45, .9, ['Bedroom', 'Living room']),
  model('desk', 'Writing desk', 1.4, .65, .75, ['Bedroom', 'Living room']),
  model('curtains', 'Curtains', 2, .15, 2.4, ROOM_TYPES, BUILT_IN.curtain),
  BOX,
] as const;

export type FurnitureModel = typeof FURNITURE_MODELS[number];

export function furnitureModel(id?: string): FurnitureModel {
  return FURNITURE_MODELS.find(m => m.id === id) ?? BOX;
}
