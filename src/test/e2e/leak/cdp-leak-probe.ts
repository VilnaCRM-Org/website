import type { CDPSession, Page } from '@playwright/test';

import { GROWTH_LIMITS, MEASURED_CYCLES, WARM_UP_CYCLES, type GrowthLimits } from './leak-limits';

export interface BrowserSample {
  nodes: number;
  listeners: number;
  /** Informational only: detached DOM lives outside the JS heap, so heap size misses it. */
  heapBytes: number;
}

export interface GrowthReport {
  cycles: number;
  nodesPerCycle: number;
  listenersPerCycle: number;
  heapBytesPerCycle: number;
}

export interface GrowthVerdict {
  leaking: boolean;
  reasons: string[];
}

const GC_PASSES: number = 3;

/** Chromium only: `newCDPSession` does not exist in Firefox or WebKit. */
async function sample(client: CDPSession): Promise<BrowserSample> {
  // One pass can leave garbage that only the next pass frees (finalisers, weak refs).
  for (let pass: number = 0; pass < GC_PASSES; pass += 1) {
    await client.send('HeapProfiler.collectGarbage');
  }
  const counters = await client.send('Memory.getDOMCounters');
  const heap = await client.send('Runtime.getHeapUsage');

  return { nodes: counters.nodes, listeners: counters.jsEventListeners, heapBytes: heap.usedSize };
}

/**
 * Runs `cycle` (one open-and-close of the thing under test), warm-up first, then measures
 * growth between two garbage-collected samples.
 */
export async function measureGrowth(
  page: Page,
  cycle: () => Promise<void>,
  cycles: number = MEASURED_CYCLES
): Promise<GrowthReport> {
  const client: CDPSession = await page.context().newCDPSession(page);
  await client.send('HeapProfiler.enable');

  try {
    for (let i: number = 0; i < WARM_UP_CYCLES; i += 1) {
      await cycle();
    }
    const before: BrowserSample = await sample(client);

    for (let i: number = 0; i < cycles; i += 1) {
      await cycle();
    }
    const after: BrowserSample = await sample(client);

    return {
      cycles,
      nodesPerCycle: (after.nodes - before.nodes) / cycles,
      listenersPerCycle: (after.listeners - before.listeners) / cycles,
      heapBytesPerCycle: (after.heapBytes - before.heapBytes) / cycles,
    };
  } finally {
    // A page that is already closed (a timeout) has no session left to detach; failing here would
    // hide the error that closed it.
    await client.detach().catch(() => undefined);
  }
}

/**
 * Throws on a value that is not finite: NaN is not greater than any limit, so a counter that the
 * browser stopped reporting would otherwise pass as "no growth".
 */
export function judgeGrowth(
  report: GrowthReport,
  limits: Readonly<GrowthLimits> = GROWTH_LIMITS
): GrowthVerdict {
  const reasons: string[] = [];

  if (![report.nodesPerCycle, report.listenersPerCycle].every(Number.isFinite)) {
    throw new Error(`the leak check measured nothing: ${JSON.stringify(report)}`);
  }
  if (report.nodesPerCycle > limits.nodesPerCycle) {
    reasons.push(`DOM nodes grew ${report.nodesPerCycle}/cycle (limit ${limits.nodesPerCycle})`);
  }
  if (report.listenersPerCycle > limits.listenersPerCycle) {
    reasons.push(
      `listeners grew ${report.listenersPerCycle}/cycle (limit ${limits.listenersPerCycle})`
    );
  }

  return { leaking: reasons.length > 0, reasons };
}
