import { Routes } from '@angular/router';
import { authGuard, loginGuard } from './core/auth/auth.guard';
import { unsavedChangesGuard } from './editor/unsaved-changes.guard';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'rooms' },
  {
    path: 'login',
    canActivate: [loginGuard],
    loadComponent: () => import('./shell/login-page.component').then((m) => m.LoginPageComponent),
  },
  {
    // The demo needs no account: only an explicit C80 recalculation needs the demo solver.
    path: 'demo',
    loadComponent: () => import('./demo/demo-page.component').then((m) => m.DemoPageComponent),
  },
  {
    path: 'rooms',
    canActivate: [authGuard],
    loadComponent: () => import('./shell/rooms-page.component').then((m) => m.RoomsPageComponent),
  },
  {
    path: 'rooms/:id',
    canActivate: [authGuard],
    canDeactivate: [unsavedChangesGuard],
    loadComponent: () =>
      import('./editor/editor-page.component').then((m) => m.EditorPageComponent),
  },
  { path: '**', redirectTo: 'rooms' },
];
