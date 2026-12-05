import { Injectable, effect, inject, signal } from '@angular/core';
import { Subject } from 'rxjs';
import { JobCompletedEvent, JobFailedEvent, JobStatusEvent } from '../api/dto';
import { AuthService } from '../auth/auth.service';
import { REALTIME_TRANSPORT } from './realtime.transport';

/**
 * Live job updates (spec §7). Connects while signed in and keeps the latest
 * `jobStatus` per job; REST data from the job list is merged with it by the caller.
 */
@Injectable({ providedIn: 'root' })
export class RealtimeService {
  private readonly transport = inject(REALTIME_TRANSPORT);
  private readonly auth = inject(AuthService);

  readonly state = this.transport.state;
  /** Latest pushed status per job id. */
  readonly jobs = signal<ReadonlyMap<string, JobStatusEvent>>(new Map());
  readonly completed = new Subject<JobCompletedEvent>();
  readonly failed = new Subject<JobFailedEvent>();
  /** Re-fetch job lists: the connection dropped and events may be missing. */
  readonly resync = this.transport.reconnected;

  constructor() {
    this.transport.events.subscribe((e) => {
      switch (e.type) {
        case 'jobStatus':
          this.jobs.update((m) => new Map(m).set(e.payload.jobId, e.payload));
          break;
        case 'jobCompleted':
          this.completed.next(e.payload);
          break;
        case 'jobFailed':
          this.failed.next(e.payload);
          break;
      }
    });
    effect(() => {
      if (this.auth.signedIn()) void this.transport.start();
      else {
        void this.transport.stop();
        this.jobs.set(new Map());
      }
    });
  }

  /** Drops pushed statuses that a fresher REST read has superseded. */
  forget(jobIds: Iterable<string>): void {
    const ids = [...jobIds];
    if (!ids.some((id) => this.jobs().has(id))) return;
    this.jobs.update((m) => {
      const next = new Map(m);
      for (const id of ids) next.delete(id);
      return next;
    });
  }
}
