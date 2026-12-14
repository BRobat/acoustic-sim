/**
 * Feature switches. Kept in one place so free and paid features stay separable (no billing yet).
 * Features are added here as they are built.
 */
export interface FeatureFlags {
  readonly clientPdf: boolean;
  readonly treatmentPreviews: boolean;
  /**
   * The detailed simulation (ray tracing and wave solver on the server, with heatmaps and animations). Hidden while
   * the product focuses on the fast comfort check; the code stays in place.
   */
  readonly detailedSimulation: boolean;
}

export const FEATURES: FeatureFlags = {
  clientPdf: true,
  treatmentPreviews: true,
  detailedSimulation: false,
};
