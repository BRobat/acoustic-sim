import { ChangeDetectionStrategy, Component, computed, inject, output, signal } from '@angular/core';
import { MaterialsStore } from '../../core/materials.store';
import { ToastService } from '../../core/ui/toast.service';
import { BANDS_HZ } from '../room-model';

/** Creates a user material via `POST /api/materials` (spec §5.1). */
@Component({
  selector: 'app-new-material-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'closed.emit(null)' },
  templateUrl: './new-material-dialog.component.html',
  styleUrl: './new-material-dialog.component.css',
})
export class NewMaterialDialogComponent {
  private readonly materials = inject(MaterialsStore);
  private readonly toast = inject(ToastService);
  /** Emits the new material id, or null when cancelled. */
  readonly closed = output<string | null>();

  protected readonly bands = BANDS_HZ;
  protected readonly name = signal('');
  protected readonly alpha = signal<number[]>([0.1, 0.1, 0.1, 0.1, 0.1, 0.1]);
  protected readonly scattering = signal(0.1);
  protected readonly saving = signal(false);

  protected readonly error = computed(() => {
    if (!this.name().trim()) return 'Enter a name.';
    if (this.alpha().some((a) => !(a >= 0 && a <= 0.99))) return 'Each α must be between 0 and 0.99.';
    const s = this.scattering();
    if (!(s >= 0 && s <= 1)) return 'Scattering must be between 0 and 1.';
    return null;
  });

  protected setAlpha(i: number, v: number): void {
    this.alpha.update((a) => a.map((x, j) => (j === i ? v : x)));
  }

  protected async save(): Promise<void> {
    if (this.error()) return;
    this.saving.set(true);
    try {
      const m = await this.materials.create({
        name: this.name().trim(),
        category: 'Custom',
        absorption: this.alpha(),
        scattering: this.scattering(),
      });
      this.closed.emit(m.id);
    } catch {
      this.toast.error('Could not create the material');
      this.saving.set(false);
    }
  }
}
