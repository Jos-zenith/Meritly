/**
 * Version of every transformation in the labour-market intelligence engine.
 * Every derived record stores the versions that produced it; bump a version
 * whenever its output for the same input can change.
 */
export const VERSIONS = {
  pipeline: "intel-pipeline@1.0.0",
  validator: "validate@1.1.0",
  dedupe: "dedupe@1.0.0",
  classifier: "family-classifier@1.0.0",
  experience: "experience@1.0.0",
  extractor: "skill-rules@2.0.0",
  mapping: "alias-map@1.0.0",
  demand: "demand-model@1.0.0",
  nco_extractor: "nco2015-concordance@1.0.0",
} as const;

export type Versions = typeof VERSIONS;
