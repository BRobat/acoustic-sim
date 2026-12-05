import { Injectable, InjectionToken, Signal, inject, signal } from '@angular/core';
import { HubConnection, HubConnectionBuilder, HubConnectionState, LogLevel } from '@microsoft/signalr';
import { Observable, Subject } from 'rxjs';
import { environment } from '../../../environments/environment';
import { JobCompletedEvent, JobEvent, JobFailedEvent, JobStatusEvent } from '../api/dto';
import { MockSimulationsApi } from '../api/mock/mock-simulations.api';

export type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

/** Server → client job events (BE §5.5). */
export interface RealtimeTransport {
  readonly state: Signal<ConnectionState>;
  readonly events: Observable<JobEvent>;
  /** Emits after a dropped connection comes back (events may have been missed). */
  readonly reconnected: Observable<void>;
  start(): Promise<void>;
  stop(): Promise<void>;
}

/** SignalR hub at `/hubs/simulations` (the auth cookie authenticates it). */
@Injectable({ providedIn: 'root' })
export class SignalRTransport implements RealtimeTransport {
  readonly state = signal<ConnectionState>('disconnected');
  readonly events = new Subject<JobEvent>();
  readonly reconnected = new Subject<void>();
  private connection: HubConnection | null = null;

  async start(): Promise<void> {
    if (this.connection) return;
    const c = new HubConnectionBuilder()
      .withUrl('/hubs/simulations')
      .withAutomaticReconnect([0, 2000, 5000, 10000, 30000])
      .configureLogging(LogLevel.Warning)
      .build();
    c.on('jobStatus', (payload: JobStatusEvent) => this.events.next({ type: 'jobStatus', payload }));
    c.on('jobCompleted', (payload: JobCompletedEvent) => this.events.next({ type: 'jobCompleted', payload }));
    c.on('jobFailed', (payload: JobFailedEvent) => this.events.next({ type: 'jobFailed', payload }));
    c.onreconnecting(() => this.state.set('reconnecting'));
    c.onreconnected(() => {
      this.state.set('connected');
      this.reconnected.next();
    });
    c.onclose(() => {
      this.state.set('disconnected');
      if (this.connection === c) this.connection = null;
    });
    this.connection = c;
    this.state.set('connecting');
    try {
      await c.start();
      this.state.set(c.state === HubConnectionState.Connected ? 'connected' : 'disconnected');
    } catch {
      this.state.set('disconnected');
      if (this.connection === c) this.connection = null;
    }
  }

  async stop(): Promise<void> {
    const c = this.connection;
    this.connection = null;
    await c?.stop();
    this.state.set('disconnected');
  }
}

/** Mock: forwards the mock API's pretend-worker events. */
@Injectable({ providedIn: 'root' })
export class MockTransport implements RealtimeTransport {
  private readonly api = inject(MockSimulationsApi);
  readonly state = signal<ConnectionState>('disconnected');
  readonly events = new Subject<JobEvent>();
  readonly reconnected = new Subject<void>();

  constructor() {
    this.api.events.subscribe((e) => {
      if (this.state() === 'connected') this.events.next(e);
    });
  }

  async start(): Promise<void> {
    this.state.set('connected');
  }

  async stop(): Promise<void> {
    this.state.set('disconnected');
  }
}

export const REALTIME_TRANSPORT = new InjectionToken<RealtimeTransport>('REALTIME_TRANSPORT', {
  providedIn: 'root',
  factory: () => (environment.useMockApi ? inject(MockTransport) : inject(SignalRTransport)),
});
