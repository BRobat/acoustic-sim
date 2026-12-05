import { HttpClient } from '@angular/common/http';
import { Injectable, InjectionToken, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { EstimateDto, JobDto, LimitsDto, ResultDto, RunDto, RunStartedDto, SimulationRequest } from './dto';
import { MockSimulationsApi } from './mock/mock-simulations.api';

/** Simulations and their results (BE §5.4). */
export interface SimulationsApi {
  limits(): Observable<LimitsDto>;
  estimate(req: SimulationRequest): Observable<EstimateDto>;
  run(req: SimulationRequest): Observable<RunStartedDto>;
  list(roomId: string, versionNo?: number): Observable<RunDto[]>;
  getJob(jobId: string): Observable<JobDto>;
  cancel(jobId: string): Observable<void>;
  /** Result metadata; 404 until the job has succeeded. */
  result(jobId: string): Observable<ResultDto>;
  /** Raw little-endian array; dtype and shape are in the metadata's `blobs`. */
  blob(jobId: string, name: string): Observable<ArrayBuffer>;
}

@Injectable({ providedIn: 'root' })
export class HttpSimulationsApi implements SimulationsApi {
  private readonly http = inject(HttpClient);

  limits(): Observable<LimitsDto> {
    return this.http.get<LimitsDto>('/api/simulations/limits');
  }

  estimate(req: SimulationRequest): Observable<EstimateDto> {
    return this.http.post<EstimateDto>('/api/simulations/estimate', req);
  }

  run(req: SimulationRequest): Observable<RunStartedDto> {
    return this.http.post<RunStartedDto>('/api/simulations', req);
  }

  list(roomId: string, versionNo?: number): Observable<RunDto[]> {
    const params: Record<string, string> = { roomId };
    if (versionNo !== undefined) params['versionNo'] = String(versionNo);
    return this.http.get<RunDto[]>('/api/simulations', { params });
  }

  getJob(jobId: string): Observable<JobDto> {
    return this.http.get<JobDto>(`/api/simulations/jobs/${encodeURIComponent(jobId)}`);
  }

  cancel(jobId: string): Observable<void> {
    return this.http.post<void>(`/api/simulations/jobs/${encodeURIComponent(jobId)}/cancel`, null);
  }

  result(jobId: string): Observable<ResultDto> {
    return this.http.get<ResultDto>(`/api/simulations/jobs/${encodeURIComponent(jobId)}/result`);
  }

  blob(jobId: string, name: string): Observable<ArrayBuffer> {
    const url = `/api/simulations/jobs/${encodeURIComponent(jobId)}/result/blobs/${encodeURIComponent(name)}`;
    return this.http.get(url, { responseType: 'arraybuffer' });
  }
}

export const SIMULATIONS_API = new InjectionToken<SimulationsApi>('SIMULATIONS_API', {
  providedIn: 'root',
  factory: () => (environment.useMockApi ? inject(MockSimulationsApi) : inject(HttpSimulationsApi)),
});
