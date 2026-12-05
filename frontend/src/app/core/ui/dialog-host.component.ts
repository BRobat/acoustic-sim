import { ChangeDetectionStrategy, Component, ElementRef, effect, inject, viewChild } from '@angular/core';
import { DialogService } from './dialog.service';

@Component({
  selector: 'app-dialog-host',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'dialogs.current() && dialogs.close(null)' },
  templateUrl: './dialog-host.component.html',
  styleUrl: './dialog-host.component.css',
})
export class DialogHostComponent {
  protected readonly dialogs = inject(DialogService);
  private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');

  constructor() {
    effect(() => this.panel()?.nativeElement.focus());
  }
}
