import { inject } from '@angular/core';
import { CanDeactivateFn } from '@angular/router';
import { AuthService } from '../core/auth/auth.service';
import { RoomSessionService } from './room-session.service';

/** Asks before leaving the editor with unsaved changes (spec §6.2). */
export const unsavedChangesGuard: CanDeactivateFn<unknown> = async () => {
  const auth = inject(AuthService);
  const session = inject(RoomSessionService);
  // Signed out (expired session or sign-out already confirmed): nothing more to ask.
  if (!auth.signedIn()) return true;
  return session.confirmDiscard();
};
