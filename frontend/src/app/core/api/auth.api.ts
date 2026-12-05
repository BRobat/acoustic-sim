import { HttpClient } from '@angular/common/http';
import { Injectable, InjectionToken, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { MeDto } from './dto';
import { fail, readMock, respond, writeMock } from './mock/mock-storage';

/** BFF auth endpoints (BE §5.1). */
export interface AuthApi {
  /** `200 MeDto`, or an error with status 401 when signed out. */
  me(): Observable<MeDto>;
  logout(): Observable<void>;
  /** Leaves the app for the sign-in flow; the browser comes back to `returnUrl`. */
  startLogin(returnUrl: string): void;
}

@Injectable({ providedIn: 'root' })
export class HttpAuthApi implements AuthApi {
  private readonly http = inject(HttpClient);

  me(): Observable<MeDto> {
    return this.http.get<MeDto>('/auth/me');
  }

  logout(): Observable<void> {
    return this.http.post<void>('/auth/logout', null);
  }

  startLogin(returnUrl: string): void {
    window.location.assign(`/auth/login?returnUrl=${encodeURIComponent(returnUrl)}`);
  }
}

/** Mock: always the same dev user; "signing out" sets a flag until the next sign-in. */
@Injectable({ providedIn: 'root' })
export class MockAuthApi implements AuthApi {
  static readonly user: MeDto = { id: 'de000000-0000-4000-8000-000000000001', email: 'dev@localhost', displayName: 'Dev User' };

  me(): Observable<MeDto> {
    return readMock('signedOut', false)
      ? fail('/auth/me', 401, { title: 'Unauthorized' })
      : respond(MockAuthApi.user, 30);
  }

  logout(): Observable<void> {
    writeMock('signedOut', true);
    return respond(undefined, 30);
  }

  startLogin(returnUrl: string): void {
    writeMock('signedOut', undefined);
    window.location.assign(returnUrl.startsWith('/') && !returnUrl.startsWith('//') ? returnUrl : '/');
  }
}

export const AUTH_API = new InjectionToken<AuthApi>('AUTH_API', {
  providedIn: 'root',
  factory: () => (environment.useMockApi ? inject(MockAuthApi) : inject(HttpAuthApi)),
});
