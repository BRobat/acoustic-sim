import { Mesh, ShaderMaterial } from 'three';
import type { GridResultDto } from '../../../core/api/dto';
import type { HeatmapView } from '../scene-types';
import { HeatmapLayer } from './heatmap.layer';

describe('heatmap display', () => {
  const grid = { nx: 2, nz: 1, originX: .5, originZ: .5, spacingM: 1, heightM: 1.2 } as GridResultDto;
  const view: HeatmapView = {
    layers: [{ method: 'Wave', values: Float32Array.of(60, NaN), grid }],
    range: { min: 60, max: 90 }, palette: 'colour-blind', opacity: .9,
    smooth: true, contours: true, showFurniture: true, probeHeight: grid.heightM,
  };

  it('updates the display without rebuilding the mesh or changing the data mask', () => {
    const layer = new HeatmapLayer();
    layer.update(view, null);
    const field = layer.group.children[0] as Mesh;
    const uniforms = (field.material as ShaderMaterial).uniforms;
    const tex = uniforms['firstMap'].value;
    expect(Array.from(tex.image.data)).toEqual([0, 15360, 0, 0]); // valid minimum, then missing
    expect(uniforms['contours'].value).toBe(true);
    layer.update({ ...view, palette: 'red-green', opacity: .45, smooth: false }, null);
    expect(layer.group.children[0]).toBe(field);
    expect(uniforms['firstMap'].value).toBe(tex);
    expect(uniforms['opacity'].value).toBe(.45);
    expect(uniforms['contours'].value).toBe(false);
    layer.clear();
  });

  it('combines both methods at the measured height and clears empty results', () => {
    const layer = new HeatmapLayer();
    layer.update({ ...view, layers: [...view.layers, { method: 'Geometric', values: Float32Array.of(70, 90), grid }] }, null);
    expect(layer.group.children).toHaveLength(1);
    const field = layer.group.children[0] as Mesh;
    expect(field.geometry.getAttribute('position').getY(0)).toBeCloseTo(1.2);
    const uniforms = (field.material as ShaderMaterial).uniforms;
    expect(uniforms['compare'].value).toBe(true);
    expect(uniforms['contours'].value).toBe(false);
    expect(uniforms['firstMap'].value).not.toBe(uniforms['secondMap'].value);
    layer.update({ ...view, layers: [] }, null);
    expect(layer.group.children).toHaveLength(0);
  });
});
