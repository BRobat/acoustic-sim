import { Location } from '@angular/common';
import { FEATURES } from '../core/features';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  inject,
  input,
  numberAttribute,
  untracked,
  viewChild,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { MaterialsStore } from '../core/materials.store';
import { ToastService } from '../core/ui/toast.service';
import { ViewportComponent } from '../scene/viewport.component';
import { TopBarComponent } from '../shell/top-bar.component';
import { EditorMode, EditorStore } from './editor.store';
import { RoomSessionService } from './room-session.service';
import { HeatReadoutComponent } from '../results/heat-readout.component';
import { ReceiverDrawerComponent } from '../results/receiver-drawer.component';
import { ResultsPanelComponent } from '../results/results-panel.component';
import { SimulatePanelComponent } from '../simulate/simulate-panel.component';
import { SimulationsStore } from '../simulate/simulations.store';
import { PropertiesPanelComponent } from './panels/properties-panel.component';

function isTextInput(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
}

/** `/rooms/:id`: top bar, the 3D viewport and the side panel. */
@Component({
  selector: 'app-editor-page',
  imports: [
    TopBarComponent,
    ViewportComponent,
    PropertiesPanelComponent,
    SimulatePanelComponent,
    ResultsPanelComponent,
    HeatReadoutComponent,
    ReceiverDrawerComponent,
    RouterLink,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex h-full flex-col',
    '(document:keydown)': 'onKey($event)',
    '(window:beforeunload)': 'onBeforeUnload($event)',
  },
  templateUrl: './editor-page.component.html',
  styleUrl: './editor-page.component.css',
})
export class EditorPageComponent {
  protected readonly store = inject(EditorStore);
  protected readonly session = inject(RoomSessionService);
  private readonly materials = inject(MaterialsStore);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly viewport = viewChild.required(ViewportComponent);
  /** Created with the editor so job-finished toasts work in every mode. */
  private readonly simulations = inject(SimulationsStore);

  /** Route param and query params (`/rooms/:id?v=3&mode=results`), bound by the router. */
  readonly id = input.required<string>();
  readonly v = input(undefined, { transform: numberAttribute });
  readonly mode = input<string>();
  readonly run = input<string>();

  constructor() {
    this.materials.load().catch(() => this.toast.error('Could not load materials'));

    effect(() => {
      const id = this.id();
      untracked(() => {
        const mode = this.mode();
        this.store.mode.set(isMode(mode) && FEATURES.detailedSimulation ? mode : 'edit');
        this.simulations.selectedRunId.set(this.run() ?? null);
        const v = this.v();
        void this.session.open(id, Number.isFinite(v) ? v : null);
      });
    });

    // Keep the URL linkable without a navigation (spec §10).
    effect(() => {
      const id = this.session.roomId();
      if (!id || this.session.status() !== 'ready') return;
      const queryParams: Record<string, string | number> = {};
      const v = this.session.viewingVersionNo();
      if (v !== null) queryParams['v'] = v;
      if (this.store.mode() !== 'edit') queryParams['mode'] = this.store.mode();
      const run = this.simulations.selectedRunId();
      if (run && this.store.mode() === 'results') queryParams['run'] = run;
      const url = this.router.serializeUrl(
        this.router.createUrlTree(['/rooms', id], { queryParams }),
      );
      if (url !== this.location.path()) this.location.replaceState(url);
    });

    inject(DestroyRef).onDestroy(() => this.session.close());
  }

  protected onBeforeUnload(e: BeforeUnloadEvent): void {
    if (this.store.dirty() && !this.store.readOnly()) e.preventDefault();
  }

  protected onKey(e: KeyboardEvent): void {
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (mod && key === 's') {
      e.preventDefault();
      // Commit a half-typed field first (fields commit on change).
      if (isTextInput(e.target)) (e.target as HTMLElement).blur();
      if (this.session.canSave()) void this.session.save();
      else if (this.store.dirty() && this.session.saveBlockedReason())
        this.toast.show(this.session.saveBlockedReason()!);
      return;
    }
    if (isTextInput(e.target)) return;
    const editing = this.store.mode() === 'edit';

    if (mod && key === 'z') {
      e.preventDefault();
      if (!editing) return;
      if (e.shiftKey) this.store.redo();
      else this.store.undo();
      return;
    }
    if (mod && key === 'y') {
      e.preventDefault();
      if (editing) this.store.redo();
      return;
    }
    // Copy, cut and paste furniture boxes; with no box selected the browser keeps the keys.
    if (mod && (key === 'c' || key === 'x') && editing && this.store.selectedFurniture().length) {
      e.preventDefault();
      if (key === 'c') this.store.copySelection();
      else this.store.cutSelection();
      return;
    }
    if (mod && key === 'v' && editing && this.store.clipboard()) {
      e.preventDefault();
      this.store.paste();
      return;
    }
    if (mod || e.altKey) return;

    switch (key) {
      case 'escape':
        if (this.viewport().cancelDrag()) return;
        if (this.store.placement()) this.store.placement.set(null);
        else this.store.select(null);
        return;
      case 'f':
        this.viewport().frameRoom();
        return;
      case 'r':
        if (editing && this.store.selection()?.kind === 'furniture')
          this.store.rotateSelectedFurniture(e.shiftKey ? -15 : 15);
        return;
      case 's':
        if (editing) {
          const kind = this.store.selection()?.kind;
          if (kind === 'floor' || kind === 'ceiling') this.store.sliceSelectedPanel();
          else this.store.sliceSelectedWall();
        }
        return;
      case 'delete':
      case 'backspace':
        if (editing) {
          e.preventDefault();
          if (this.store.selection()?.kind === 'corner') this.store.deleteSelectedCorner();
          else this.store.deleteSelectedObject();
        }
        return;
    }
  }
}

function isMode(m: string | undefined): m is EditorMode {
  return m === 'edit' || m === 'simulate' || m === 'results';
}
