import { describe, expect, it } from 'vitest';
import { LIVE_INTERVALS_MS, liveIntervalUpdateSchema } from './settings.js';

describe('liveIntervalUpdateSchema', () => {
  it('accepts the five choices', () => {
    for (const liveIntervalMs of LIVE_INTERVALS_MS) {
      expect(liveIntervalUpdateSchema.parse({ liveIntervalMs })).toEqual({ liveIntervalMs });
    }
  });

  it('refuses anything else', () => {
    for (const liveIntervalMs of [0, 250, 1500, 3000, 60_000, -1000, '2000', null, NaN]) {
      const result = liveIntervalUpdateSchema.safeParse({ liveIntervalMs });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.message).toBe('validation.optionInvalid');
    }
  });

  it('refuses other fields', () => {
    expect(liveIntervalUpdateSchema.safeParse({ liveIntervalMs: 2000, other: 1 }).success).toBe(
      false,
    );
  });
});
