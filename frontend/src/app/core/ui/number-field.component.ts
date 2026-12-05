import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

/**
 * A number input that commits on change/blur (not per keystroke), so each edit is one
 * undo step. If the committed value is clamped or rejected, the field shows the real value again.
 */
@Component({
  selector: 'app-number-field',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './number-field.component.html',
  styleUrl: './number-field.component.css',
})
export class NumberFieldComponent {
  readonly label = input<string>('');
  readonly value = input.required<number>();
  readonly step = input<number>(0.1);
  readonly min = input<number | null>(null);
  readonly max = input<number | null>(null);
  readonly unit = input<string>('');
  readonly decimals = input<number>(2);
  readonly disabled = input(false);
  readonly commit = output<number>();

  protected format(v: number): string {
    return Number.isFinite(v) ? String(Number(v.toFixed(this.decimals()))) : '';
  }

  protected onChange(el: HTMLInputElement): void {
    const v = el.valueAsNumber;
    if (Number.isFinite(v) && v !== this.value()) this.commit.emit(v);
    // Re-sync with the stored value (it may have been clamped, snapped or rejected).
    setTimeout(() => (el.value = this.format(this.value())));
  }
}
