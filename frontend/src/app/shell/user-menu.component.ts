import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '../core/auth/auth.service';
import { RoomSessionService } from '../editor/room-session.service';

/** The signed-in user's initial with a sign-out menu. */
@Component({
  selector: 'app-user-menu',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'relative' },
  templateUrl: './user-menu.component.html',
  styleUrl: './user-menu.component.css',
})
export class UserMenuComponent {
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly session = inject(RoomSessionService);
  protected readonly open = signal(false);

  protected async signOut(): Promise<void> {
    this.open.set(false);
    if (!(await this.session.confirmDiscard())) return;
    await this.auth.logout().catch(() => undefined);
    await this.router.navigate(['/login']);
  }
}
