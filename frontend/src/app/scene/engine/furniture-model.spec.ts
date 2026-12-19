import { rect } from '../../editor/room-model/room-test-utils';
import { RoomLayer } from './room.layer';
import { Picker } from './picking';
import { Box3, Vector3 } from 'three';
import { FURNITURE_MODELS } from '../../editor/room-model';
import { buildModel } from './furniture-model';

describe('parametric furniture', () => {
  for (const model of FURNITURE_MODELS) {
    if (model.id === 'box') continue;
    const id = model.id;
    it(`keeps ${id} within the acoustic bounds as dimensions change`, () => {
      for (const size of [model.size, { width: .05, height: .05, depth: .05 },
        { width: 4, height: .05, depth: .1 }, { width: .05, height: 3, depth: 2 }]) {
        const { group } = buildModel(id, size);
        const box = new Box3().setFromObject(group, true);
        const centre = box.getCenter(new Vector3());
        const extent = box.getSize(new Vector3());
        expect(centre.x).toBeCloseTo(0, 5);
        expect(centre.y).toBeCloseTo(size.height / 2, 5);
        expect(centre.z).toBeCloseTo(0, 5);
        expect(extent.x).toBeCloseTo(size.width, 5);
        expect(extent.y).toBeCloseTo(size.height, 5);
        expect(extent.z).toBeCloseTo(size.depth, 5);
      }
    });
  }
});

describe('furniture in a room', () => {
  it('picks the cushion as part of the sofa, stacks at the acoustic top and reuses the mesh during a move', () => {
    const layer = new RoomLayer();
    const room = rect();
    const sofa = {
      id: 's', name: 'Sofa', modelId: 'sofa', materialId: 'mat', width: 2, depth: 1, height: .85,
      x: 3, z: 2, elevation: .15, yawDeg: 0,
    };
    const show = (item: typeof sofa) => {
      layer.build({ ...room, furniture: [item] }, () => '#fff');
      layer.group.updateMatrixWorld(true);
      return layer.pickables().find(o => o.userData['id'] === 's')!.children[0];
    };
    const model = show(sofa);
    const picker = new Picker();
    picker.raycaster.set(new Vector3(3, 2, 2.2), new Vector3(0, -1, 0));
    const hit = picker.pick(layer.pickables());
    expect(hit?.id).toBe('s');
    expect(hit?.intersection.point.y).toBeCloseTo(.15 + .55 * .85);
    expect(picker.raycaster.intersectObjects(layer.furnitureGroups(), true)[0].point.y).toBeCloseTo(1);
    expect(show({ ...sofa, x: 4, yawDeg: 90 })).toBe(model);
    expect(model.position.x).toBe(4);
    expect(model.rotation.y).toBeCloseTo(-Math.PI / 2);
    expect(show({ ...sofa, width: 2.5 })).not.toBe(model);
    layer.clear();
  });
});
