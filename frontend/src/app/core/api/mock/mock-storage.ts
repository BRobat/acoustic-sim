import { HttpErrorResponse } from '@angular/common/http';
import { Observable, delay, mergeMap, of, throwError, timer } from 'rxjs';
import { ProblemDetails } from '../dto';

const PREFIX = 'acoustic-sim.mock.';

/** Mock-API state survives reloads in localStorage (best effort). */
export function readMock<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function writeMock(key: string, value: unknown): void {
  try {
    if (value === undefined) localStorage.removeItem(PREFIX + key);
    else localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // Storage unavailable: the mock just forgets on reload.
  }
}

/** A response after a short artificial latency; the value is deep-copied like a real round trip. */
export function respond<T>(value: T, ms = 60): Observable<T> {
  return of(value === undefined ? value : (structuredClone(value) as T)).pipe(delay(ms));
}

/** An error shaped like the backend's ProblemDetails responses. */
export function fail(url: string, status: number, problem: ProblemDetails): Observable<never> {
  const err = new HttpErrorResponse({ url, status, error: { status, ...problem } });
  return timer(60).pipe(mergeMap(() => throwError(() => err))); // `delay` doesn't delay errors
}

export const notFound = (url: string) =>
  fail(url, 404, { type: 'https://acoustic-sim/errors/not-found', title: 'Not found' });
