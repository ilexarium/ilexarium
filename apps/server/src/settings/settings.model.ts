import type { PublicUser } from '@ilex/shared';

/** Who changes a setting, for the audit log. */
export interface SettingsActor {
  user: PublicUser;
  ip: string;
}
