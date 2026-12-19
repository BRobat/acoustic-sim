import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { EditorMode, EditorStore, PlacementKind } from '../editor/editor.store';
import { FURNITURE_MODELS, ROOM_TYPES, FurnitureModel, Issue, SelectionKind, findWindow, hasWall } from '../editor/room-model';
import { MAX_ROOM_NAME, RoomSessionService } from '../editor/room-session.service';
import { UserMenuComponent } from './user-menu.component';

/** Top bar: room name, mode tabs, edit actions and the issues badge (spec §1, §2 shell). */
@Component({
  selector: 'app-top-bar',
  imports: [RouterLink, DatePipe, UserMenuComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex h-12 shrink-0 items-center gap-3 border-b border-slate-700 bg-slate-900 px-3' },
  templateUrl: './top-bar.component.html',
  styleUrl: './top-bar.component.css',
})
export class TopBarComponent {
  protected readonly store = inject(EditorStore);
  protected readonly session = inject(RoomSessionService);
  protected readonly categories = ['All', ...ROOM_TYPES] as const;
  protected readonly category = signal<typeof this.categories[number]>('All');
  protected readonly models = computed(() => {
    const room = this.category();
    return room === 'All' ? FURNITURE_MODELS : FURNITURE_MODELS.filter(m => m.rooms.includes(room));
  });

  protected filterFurniture(room: typeof this.categories[number], grid: HTMLElement): void {
    this.category.set(room);
    grid.scrollTop = 0;
  }

  protected chooseModel(model: FurnitureModel): void {
    this.store.placementModel.set(model);
    this.store.placement.set('furniture');
  }

  protected readonly issuesOpen = signal(false);
  protected readonly maxName = MAX_ROOM_NAME;

  protected readonly modes: { id: EditorMode; label: string }[] = [
    { id: 'edit', label: 'Edit' },
    { id: 'simulate', label: 'Simulate' },
    { id: 'results', label: 'Results' },
  ];

  protected setMode(mode: EditorMode): void {
    this.store.placement.set(null);
    this.store.mode.set(mode);
  }

  protected rename(input: HTMLInputElement): void {
    if (!input.value.trim()) input.value = this.store.roomName();
    else void this.session.rename(input.value);
  }

  protected async viewVersion(select: HTMLSelectElement): Promise<void> {
    await this.session.viewVersion(Number(select.value));
    // If it was cancelled, show the version actually on screen again.
    select.value = String(this.store.versionNo());
  }

  protected togglePlacement(kind: PlacementKind): void {
    this.store.placement.update((p) => (p === kind ? null : kind));
  }

  /** Selects the first element an issue refers to. */
  protected focusIssue(issue: Issue): void {
    const doc = this.store.room();
    for (const id of issue.ids) {
      const kind: SelectionKind | null = findWindow(doc, id) ? 'window' : hasWall(doc, id)
        ? 'wall'
        : doc.sources.some((s) => s.id === id)
          ? 'source'
          : doc.receivers.some((r) => r.id === id)
            ? 'receiver'
            : doc.furniture.some((f) => f.id === id)
              ? 'furniture'
            : doc.floor.id === id
              ? 'floor'
              : doc.ceiling.id === id
                ? 'ceiling'
                : null;
      if (kind) {
        this.store.mode.set('edit');
        this.store.select({ kind, id });
        break;
      }
    }
    this.issuesOpen.set(false);
  }
}
