import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AUTH_API } from '../api/auth.api';
import { MeDto } from '../api/dto';
import { describeError, httpStatus } from '../api/problem';

export type AuthState = 'unknown' | 'signedIn' | 'signedOut';

/** Who is signed in (spec §9). Asks `/auth/me` once; a later 401 flips it to signed out. */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly api = inject(AUTH_API);

  readonly user = signal<MeDto | null>(null);
  readonly state = signal<AuthState>('unknown');
  /** Why the last check failed, when it wasn't a plain 401 (e.g. the server is down). */
  readonly error = signal<string | null>(null);
  readonly signedIn = computed(() => this.state() === 'signedIn');

  private checking: Promise<boolean> | null = null;

  /** Resolves whether the user is signed in, calling `/auth/me` at most once per session. */
  ensure(): Promise<boolean> {
    if (this.state() !== 'unknown') return Promise.resolve(this.signedIn());
    this.checking ??= firstValueFrom(this.api.me())
      .then((me) => {
        this.user.set(me);
        this.state.set('signedIn');
        this.error.set(null);
        return true;
      })
      .catch((err: unknown) => {
        this.user.set(null);
        this.state.set('signedOut');
        this.error.set(httpStatus(err) === 401 ? null : describeError(err, 'Could not check your session'));
        return false;
      })
      .finally(() => (this.checking = null));
    return this.checking;
  }

  /** Forget the cached answer, so the next `ensure()` asks again. */
  recheck(): Promise<boolean> {
    this.state.set('unknown');
    return this.ensure();
  }

  /** Called when any request returns 401: the session has expired. */
  sessionExpired(): void {
    this.user.set(null);
    this.state.set('signedOut');
  }

  login(returnUrl: string): void {
    this.api.startLogin(returnUrl);
  }

  async logout(): Promise<void> {
    try {
      await firstValueFrom(this.api.logout());
    } finally {
      this.sessionExpired();
    }
  }
}
