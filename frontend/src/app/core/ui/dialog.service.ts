import { Injectable, signal } from '@angular/core';

export interface DialogAction<T extends string = string> {
  id: T;
  label: string;
  kind?: 'primary' | 'danger' | 'default';
}

export interface DialogRequest<T extends string = string> {
  title: string;
  message: string;
  actions: DialogAction<T>[];
}

interface OpenDialog extends DialogRequest {
  resolve: (id: string | null) => void;
}

/** Modal choice dialogs. `open()` resolves with the chosen action id, or null when dismissed. */
@Injectable({ providedIn: 'root' })
export class DialogService {
  readonly current = signal<OpenDialog | null>(null);

  open<T extends string>(req: DialogRequest<T>): Promise<T | null> {
    this.current()?.resolve(null);
    return new Promise((resolve) => this.current.set({ ...req, resolve: resolve as (id: string | null) => void }));
  }

  confirm(title: string, message: string, confirmLabel: string, kind: 'primary' | 'danger' = 'primary'): Promise<boolean> {
    return this.open({
      title,
      message,
      actions: [
        { id: 'cancel', label: 'Cancel' },
        { id: 'ok', label: confirmLabel, kind },
      ],
    }).then((id) => id === 'ok');
  }

  close(id: string | null): void {
    const d = this.current();
    if (!d) return;
    this.current.set(null);
    d.resolve(id);
  }
}
