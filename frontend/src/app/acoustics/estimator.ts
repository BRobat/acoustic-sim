import { ReverbInput, ReverbResult, estimateReverb } from './reverb';

/**
 * A way of estimating reverberation. Today there is only the statistical (Sabine/Eyring) estimator, which runs
 * instantly in the browser. A later, more detailed estimator (e.g. GPU ray tracing for long or L-shaped rooms) can
 * implement the same interface, so the UI does not change.
 */
export interface ReverbEstimator {
  readonly id: string;
  /** True when the result is available synchronously and cheaply enough to recompute on every edit. */
  readonly instant: boolean;
  estimate(input: ReverbInput): ReverbResult | Promise<ReverbResult>;
}

export const statisticalEstimator: ReverbEstimator = {
  id: 'statistical',
  instant: true,
  estimate: estimateReverb,
};
