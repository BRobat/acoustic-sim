import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { EditorStore } from '../editor.store';
import { NumberFieldComponent } from '../../core/ui/number-field.component';
import {
  MAX_TILT_DEG,
  addWindow, defaultIdFactory, findWindow, updateWindow, WallWindow,
  Selection,
  canMergePanels,
  canMergeWall,
  canSlice,
  hingeEdgeIndex,
  leafHeightAt,
  leafRegion,
  leaves,
  panelEdges,
  parentSplit,
  regionArea,
  segAngleDeg,
  setSurfaceMaterial,
  wallInfo,
} from '../room-model';
import { MaterialPickerComponent } from './material-picker.component';

const NOT_A_WALL = { length: null, angle: null, sliceable: false, mergePrevious: false, mergeNext: false };

/** Wall / floor / ceiling properties (spec §5.1, §3.9). */
@Component({
  selector: 'app-surface-panel',
  imports: [MaterialPickerComponent, NumberFieldComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './surface-panel.component.html',
  styleUrl: './surface-panel.component.css',
})
export class SurfacePanelComponent {
  protected readonly store = inject(EditorStore);
  readonly selection = input.required<Selection>();

  protected readonly exterior = computed(() => this.store.room().walls.find(w => w.id === this.selection().id));
  protected readonly glazing = computed(() => findWindow(this.store.room(), this.selection().id));

  protected addGlazing(): void {
    const id = defaultIdFactory();
    if (this.store.apply(doc => addWindow(doc, this.selection().id, id))) this.store.select({ kind: 'window', id });
  }

  protected editGlazing(patch: Partial<Omit<WallWindow, 'id'>>): void {
    this.store.apply(doc => updateWindow(doc, this.selection().id, patch));
  }

  protected readonly info = computed(() => {
    const doc = this.store.room();
    const sel = this.selection();
    if (sel.kind === 'floor') {
      return { ...NOT_A_WALL, title: 'Floor', materialId: leaves(doc.floor).find((l) => l.id === sel.id)?.materialId ?? '' };
    }
    if (sel.kind === 'ceiling') {
      return { ...NOT_A_WALL, title: 'Ceiling', materialId: leaves(doc.ceiling).find((l) => l.id === sel.id)?.materialId ?? '' };
    }
    const w = wallInfo(doc, sel.id);
    if (!w) return null;
    const { loop, index } = w.ref;
    return {
      title: loop === 0 ? `Wall ${index + 1}` : `Column ${loop}, wall ${index + 1}`,
      materialId: w.wall.materialId,
      length: w.length,
      angle: segAngleDeg(w.segment),
      sliceable: canSlice(doc, sel.id),
      mergePrevious: canMergeWall(doc, sel.id, 'previous'),
      mergeNext: canMergeWall(doc, sel.id, 'next'),
    };
  });

  protected readonly maxTilt = MAX_TILT_DEG;

  /** Height, tilt and hinge of the selected floor/ceiling panel. */
  protected readonly panel = computed(() => {
    const doc = this.store.room();
    const sel = this.selection();
    if (sel.kind !== 'floor' && sel.kind !== 'ceiling') return null;
    const tree = doc[sel.kind];
    const all = leaves(tree);
    const leaf = all.find((l) => l.id === sel.id);
    const region = leafRegion(doc, sel.id);
    if (!leaf || !region) return null;
    const edges = panelEdges(doc, sel.id);
    const hinge = hingeEdgeIndex(doc, sel.id);
    const tilt = leaf.plane?.hinge ? leaf.plane.tiltDeg : 0;
    const edge = edges[hinge];
    const height = edge
      ? leafHeightAt(doc, sel.id, { x: (edge.line.ax + edge.line.bx) / 2, z: (edge.line.az + edge.line.bz) / 2 })!
      : (leaf.plane?.y ?? (sel.kind === 'floor' ? 0 : doc.height));
    const split = parentSplit(doc, sel.id);
    const f = (v: number) => `${Math.round(v * 100) / 100}`;
    return {
      index: all.indexOf(leaf) + 1,
      count: all.length,
      area: regionArea(region.rings),
      height,
      tilt,
      hinge: Math.max(0, hinge),
      edges: edges.map((e, i) => ({
        index: i,
        label: `(${f(e.line.ax)}, ${f(e.line.az)}) → (${f(e.line.bx)}, ${f(e.line.bz)}) · ${e.length.toFixed(2)} m`,
      })),
      mergeable: !!split && canMergePanels(doc, split.id),
    };
  });

  protected setHinge(index: number): void {
    const p = this.panel();
    if (!p) return;
    // A flat panel only remembers its hinge once it tilts; keep the angle when switching edges.
    this.hingeChoice.set(index);
    if (p.tilt !== 0) this.store.setSelectedPanelTilt(index, p.tilt);
  }

  protected setTilt(deg: number): void {
    const p = this.panel();
    if (p) this.store.setSelectedPanelTilt(p.tilt !== 0 ? p.hinge : this.hingeChoice(), deg);
  }

  /** The edge picked for a flat panel, used once it is tilted. */
  protected readonly hingeChoice = signal(0);

  protected setMaterial(materialId: string): void {
    const id = this.selection().id;
    this.store.apply((doc) => setSurfaceMaterial(doc, id, materialId));
  }
}
