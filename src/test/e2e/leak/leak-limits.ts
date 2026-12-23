/**
 * Growth limits for the short leak check. PER CYCLE, not totals: a fixed total would let a
 * leak through on a long run and fail a clean one that simply ran more cycles.
 *
 * Measured on 2026-12-23 against https://vilnacrmtest.com (commit 614bbbba): every clean
 * scenario grew by at most 0.14 nodes and 0.14 listeners per cycle, and the deliberate leak of the
 * self-test exceeded both limits. Each limit sits above that measured noise and below one, so a
 * scenario that keeps one node or one listener per cycle fails.
 */
export interface GrowthLimits {
  /** DOM nodes (attached and detached, as counted by the browser) gained per cycle. */
  nodesPerCycle: number;
  /** JS event listeners gained per cycle. */
  listenersPerCycle: number;
}

export const GROWTH_LIMITS: Readonly<GrowthLimits> = {
  nodesPerCycle: 0.5,
  listenersPerCycle: 0.25,
};

/** Cycles run before the first sample, so one-off caches and lazy chunks are not "growth". */
export const WARM_UP_CYCLES: number = 3;

/** Cycles measured between the two samples. */
export const MEASURED_CYCLES: number = 15;
