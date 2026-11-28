import type { AppSummary, BackupRunStatus, DiskUsage } from '@ilex/shared';

/** A text to translate: a key with its params, and a count when it has plural forms. */
export interface Text {
  key: string;
  params?: Record<string, unknown>;
  count?: number;
}

/** A status light: green, amber, red, the primary colour while something runs, grey while unknown. */
export type Light = 'ok' | 'warn' | 'fail' | 'busy' | 'idle';

/** One of the rack's three units: what it's about, its light, what it says, where it leads. */
export interface RackUnit {
  id: 'apps' | 'backups' | 'space';
  light: Light;
  text: Text;
  sub: Text | null;
  link: string;
}

export interface AppTile {
  app: AppSummary;
  /** Its containers that aren't running: what Start starts. */
  stopped: string[];
  /** One of them is being started (or stopped) right now. */
  pending: boolean;
  /** Its own icon, else its template's; null: the box. */
  iconUrl: string | null;
}

/** One day of the backups' strip: its worst outcome, or null without a run. */
export interface BackupDay {
  date: string;
  outcome: Exclude<BackupRunStatus, 'running'> | null;
}

export type DiskKind = 'system' | 'backup' | 'other';

export interface DiskRow extends DiskUsage {
  kind: DiskKind;
  percent: number;
}
