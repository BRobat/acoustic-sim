import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { environment } from '../../environments/environment';
import { safeReturnUrl } from '../core/auth/auth.guard';
import { AuthService } from '../core/auth/auth.service';

/** `/login`: "Sign in with Google" (spec §9, §10). */
@Component({
  selector: 'app-login-page',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex h-full items-center justify-center p-4' },
  templateUrl: './login-page.component.html',
  styleUrl: './login-page.component.css',
})
export class LoginPageComponent {
  protected readonly auth = inject(AuthService);
  protected readonly mock = environment.useMockApi;

  /** Query params, bound by the router. */
  readonly returnUrl = input<string | undefined>();
  readonly error = input<string | undefined>();

  private readonly target = computed(() => safeReturnUrl(this.returnUrl()));

  protected signIn(): void {
    this.auth.login(this.target());
  }
}
