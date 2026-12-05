import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { RealtimeService } from './core/realtime/realtime.service';
import { DialogHostComponent } from './core/ui/dialog-host.component';
import { ToastContainerComponent } from './core/ui/toast-container.component';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, ToastContainerComponent, DialogHostComponent],
  host: { class: 'block h-full' },
  templateUrl: './app.html',
  styleUrl: './app.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  /** Connects the job-updates hub whenever someone is signed in. */
  private readonly realtime = inject(RealtimeService);
}
