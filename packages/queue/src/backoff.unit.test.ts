import { describe, expect, it } from 'vitest';
import { jitteredBackoff } from './index';

describe('queue backoff', () => {
  it('grows with the attempt and stays inside a cap', () => {
    const first = jitteredBackoff(1);
    const third = jitteredBackoff(3);
    expect(first).toBeGreaterThan(0);
    expect(third).toBeGreaterThanOrEqual(first);
    expect(jitteredBackoff(20)).toBeLessThanOrEqual(30_000 * 1.3);
  });
});
