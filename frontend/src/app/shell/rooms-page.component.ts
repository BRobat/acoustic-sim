import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { DEFAULT_ROOM_MATERIALS } from '../core/api/built-in-materials';
import { RoomSummaryDto } from '../core/api/dto';
import { describeError } from '../core/api/problem';
import { ROOMS_API } from '../core/api/rooms.api';
import { DialogService } from '../core/ui/dialog.service';
import { ToastService } from '../core/ui/toast.service';
import { createDefaultRoom } from '../editor/room-model';
import { UserMenuComponent } from './user-menu.component';

/** `/rooms`: the user's rooms; "New room" creates the default rectangle and opens it (spec §10). */
@Component({
  selector: 'app-rooms-page',
  imports: [RouterLink, DatePipe, UserMenuComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex h-full flex-col' },
  templateUrl: './rooms-page.component.html',
  styleUrl: './rooms-page.component.css',
})
export class RoomsPageComponent {
  private readonly api = inject(ROOMS_API);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly dialogs = inject(DialogService);

  protected readonly rooms = signal<RoomSummaryDto[]>([]);
  protected readonly state = signal<'loading' | 'ready' | 'error'>('loading');
  protected readonly creating = signal(false);

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.state.set('loading');
    try {
      this.rooms.set(await firstValueFrom(this.api.list()));
      this.state.set('ready');
    } catch {
      this.state.set('error');
    }
  }

  protected async newRoom(): Promise<void> {
    this.creating.set(true);
    try {
      const { id } = await firstValueFrom(
        this.api.create({ name: 'Untitled room', geometry: createDefaultRoom(DEFAULT_ROOM_MATERIALS) }),
      );
      await this.router.navigate(['/rooms', id]);
    } catch (err) {
      this.toast.error(describeError(err, 'Could not create a room'));
    } finally {
      this.creating.set(false);
    }
  }

  protected async remove(r: RoomSummaryDto): Promise<void> {
    const ok = await this.dialogs.confirm(
      `Delete “${r.name}”?`,
      'All its versions and simulation results will be deleted. This cannot be undone.',
      'Delete room',
      'danger',
    );
    if (!ok) return;
    try {
      await firstValueFrom(this.api.delete(r.id));
      this.rooms.update((list) => list.filter((x) => x.id !== r.id));
    } catch (err) {
      this.toast.error(describeError(err, 'Could not delete the room'));
    }
  }
}
