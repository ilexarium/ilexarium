import { z } from 'zod';

/**
 * How often the timed live topics (`system`, `containers`, `processes`) send: one machine-wide
 * setting, chosen on Settings → General.
 */
export const LIVE_INTERVALS_MS = [500, 1_000, 2_000, 5_000, 10_000] as const;
export type LiveIntervalMs = (typeof LIVE_INTERVALS_MS)[number];
export const DEFAULT_LIVE_INTERVAL_MS: LiveIntervalMs = 2_000;
/** The fastest pace: what the system history is sized for. */
export const MIN_LIVE_INTERVAL_MS: LiveIntervalMs = LIVE_INTERVALS_MS[0];
/**
 * Containers and processes never go faster: Docker's stats come about once a second, and reading
 * every process more often costs more than anyone reads.
 */
export const MIN_CONTAINER_INTERVAL_MS = 1_000;

export const liveIntervalMsSchema = z
  .number({ error: 'validation.optionInvalid' })
  .refine((value): value is LiveIntervalMs => LIVE_INTERVALS_MS.includes(value as LiveIntervalMs), {
    error: 'validation.optionInvalid',
  });

export const liveIntervalUpdateSchema = z.strictObject({ liveIntervalMs: liveIntervalMsSchema });
export type LiveIntervalUpdate = z.infer<typeof liveIntervalUpdateSchema>;

/** `GET /api/settings`. */
export interface AppSettings {
  liveIntervalMs: LiveIntervalMs;
}

export const SETTINGS_ERROR_CODES = {
  auditUnavailable: 'audit_unavailable',
} as const;
export type SettingsErrorCode = (typeof SETTINGS_ERROR_CODES)[keyof typeof SETTINGS_ERROR_CODES];
