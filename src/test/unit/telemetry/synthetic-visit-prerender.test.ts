/**
 * @jest-environment node
 */
import { isSyntheticVisit } from '@/lib/telemetry/synthetic-visit';

describe('isSyntheticVisit while the static export is built', () => {
  it('counts a visitor when there is no document to read (edge)', () => {
    expect(typeof document).toBe('undefined');
    expect(isSyntheticVisit()).toBe(false);
  });
});
