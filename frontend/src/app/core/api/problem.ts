import { HttpErrorResponse } from '@angular/common/http';
import { Issue } from '../../editor/room-model';
import { ProblemDetails } from './dto';

/** The HTTP status of an API error, or null if it isn't one. */
export function httpStatus(err: unknown): number | null {
  return err instanceof HttpErrorResponse ? err.status : null;
}

export function problemOf(err: unknown): ProblemDetails | null {
  if (!(err instanceof HttpErrorResponse)) return null;
  const body: unknown = err.error;
  return body && typeof body === 'object' ? (body as ProblemDetails) : null;
}

/** Domain-rule errors from a 422 (BE §4), as editor issues. */
export function validationIssues(err: unknown): Issue[] {
  if (httpStatus(err) !== 422) return [];
  const errors = problemOf(err)?.errors;
  if (!Array.isArray(errors)) return [];
  return errors.map((e) => ({ code: e.code, message: e.message, ids: e.ids ?? [], blocking: true }));
}

/** A one-line message for a toast. */
export function describeError(err: unknown, fallback = 'Something went wrong'): string {
  const status = httpStatus(err);
  if (status === 0) return 'Cannot reach the server';
  const p = problemOf(err);
  if (p?.detail) return p.detail;
  if (p?.title) return p.title;
  if (status === 404) return 'Not found';
  return status ? `${fallback} (HTTP ${status})` : fallback;
}
