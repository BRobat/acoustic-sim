import {TreatmentPreviewService} from '../editor/treatment-preview.service';
import { FEATURES } from '../core/features';
import { EffectRef, Injectable, Injector, NgZone, effect, inject, signal } from '@angular/core';
import { MaterialsStore } from '../core/materials.store';
import { SettingsService } from '../core/settings/settings.service';
import { EditorStore } from '../editor/editor.store';
import { SceneManager } from './engine/scene-manager';
import type { AnimationView, EditorPort, HeatmapView, ProbePoint } from './engine/scene-types';

/**
 * The Angular app's only access point to the 3D engine (spec §4.1). Holds the framework-free
 * `SceneManager`, created and attached outside Angular (a no-op while the app is zoneless,
 * but correct if zone.js ever comes back). State goes in through `setEditorView` /
 * `setHeatmap` / `setAnimation`; manager events come back out as the signals below.
 */
@Injectable({ providedIn: 'root' })
export class SceneService {
  private readonly zone = inject(NgZone);
  private readonly injector = inject(Injector);
  private readonly previews=inject(TreatmentPreviewService);
  private readonly editor = inject(EditorStore);
  private readonly materials = inject(MaterialsStore);
  private readonly settings = inject(SettingsService);

  private readonly manager = this.zone.runOutsideAngular(() => new SceneManager());
  private viewEffect: EffectRef | null = null;

  /** Id of the element under the pointer. */
  readonly hoverId = signal<string | null>(null);
  /** Results mode: where the pointer meets the heatmap plane, plus its canvas position. */
  readonly probe = signal<ProbePoint | null>(null);

  /** The editor as the engine sees it: reads and commands on `EditorStore`. */
  private readonly port: EditorPort = {
    mode: () => this.editor.mode(),
    readOnly: () => this.editor.readOnly(),
    placement: () => this.editor.placement(),
    selection: () => this.editor.selection(),
    room: () => this.editor.room(),
    sliceLinks: () => this.editor.sliceLinks(),
    beginGesture: () => this.editor.beginGesture(),
    preview: (doc) => this.editor.preview(doc),
    endGesture: (doc) => this.editor.endGesture(doc),
    cancelGesture: () => this.editor.cancelGesture(),
    select: (sel) => this.editor.select(sel),
    placeObject: (kind, x, z, standOn) => this.editor.placeObject(kind, x, z, standOn),
    toggleFurniture: (id) => this.editor.toggleFurniture(id),
    setPasteTarget: (t) => this.editor.setPasteTarget(t),
    splitSelectedWallAt: (p) => this.editor.splitSelectedWallAt(p),
    splitSelectedPanelAt: (p) => this.editor.splitSelectedPanelAt(p),
    setSliceLinks: (links) => this.editor.sliceLinks.set(links),
  };

  constructor() {
    // Sources and receivers only matter to the detailed simulation; hidden (and not pickable) without it.
    this.manager.objectsLayer.group.visible = FEATURES.detailedSimulation;
    this.manager.on('hover', (id) => this.hoverId.set(id));
    this.manager.on('probe', (p) => this.probe.set(p));
  }

  attach(canvas: HTMLCanvasElement,showcase=false): void {
    this.zone.runOutsideAngular(() => this.manager.attach(canvas, this.port,showcase));
    this.viewEffect?.destroy();
    this.viewEffect = effect(
      () => {
        const view = {
          room: this.previews.doc(),
          paths: this.previews.showPaths() ? this.previews.paths() : undefined,
          coverage:this.editor.mode()==="edit"?this.previews.coverage():undefined,
          materials: this.materials.materials(),
          materialColour: (id: string) => this.materials.colour(id),
          selection: this.editor.selection(),
          issueIds: this.editor.issueIds(),
          mode: this.editor.mode(),
          readOnly: this.editor.readOnly(),
          showCeiling: this.settings.showCeiling(),
        };
        this.manager.setEditorView(view);
      },
      { injector: this.injector },
    );
  }

  detach(): void {
    this.viewEffect?.destroy();
    this.viewEffect = null;
    this.manager.detach();
  }

  frameRoom(): void {
    this.manager.frameRoom();
  }

  cancelDrag(): boolean {
    return this.manager.cancelDrag();
  }

  setHeatmap(view: HeatmapView): void {
    this.manager.setHeatmap(view);
  }

  setAnimation(view: AnimationView): void {
    this.manager.setAnimation(view);
  }

  clearResults(): void {
    this.manager.clearResults();
  }
}
