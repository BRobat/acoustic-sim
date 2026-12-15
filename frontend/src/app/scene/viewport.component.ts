import { Stage, TreatmentPreviewService } from '../editor/treatment-preview.service';
import { I18nService, MessageKey } from '../i18n/i18n.service';
import { FEATURES } from '../core/features';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';
import { ResultsSync } from './results-sync';
import { SceneService } from './scene.service';

/** Hosts the single persistent three.js canvas (spec §4.1). All 3D work happens in `SceneService`. */
@Component({
  selector: 'app-viewport',
  providers: [ResultsSync],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'relative block h-full w-full overflow-hidden' },
  templateUrl: './viewport.component.html',
  styleUrl: './viewport.component.css',
})
export class ViewportComponent {
  readonly compare = output<Stage>();
  readonly details = output<void>();
  readonly showcase = input(false);
  protected readonly preview = inject(TreatmentPreviewService);
  protected readonly t = inject(I18nService).t;
  protected label(key: string) {
    return this.t(('model.' + key) as MessageKey);
  }
  protected seconds(n: number) {
    return this.t('card.seconds', { t: Math.round(n * 100) / 100 });
  }
  protected area(n: number) {
    return this.t('model.area', { area: Math.round(n * 100) / 100 });
  }
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly scene = inject(SceneService);

  constructor() {
    // Results (heatmaps, animations) belong to the detailed simulation; without it the viewport needs no backend.
    if (FEATURES.detailedSimulation) inject(ResultsSync);
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      this.scene.attach(this.canvas().nativeElement, this.showcase());
      destroyRef.onDestroy(() => this.scene.detach());
    });
  }

  /** Called by the editor's `F` shortcut. */
  frameRoom(): void {
    this.scene.frameRoom();
  }

  /** Esc during a drag. Returns true if something was cancelled. */
  cancelDrag(): boolean {
    return this.scene.cancelDrag();
  }
}
