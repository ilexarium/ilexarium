import type { ProcessSignal, PublicUser, SystemServiceAction } from '@ilex/shared';
import type { ClientChannel, Client, SFTPWrapper } from 'ssh2';
import type { LinuxHelper } from './linux-helper.js';

/** What the helper is asked (system/programs/ilex-helper.mts lists the same). */
export type HelperRequest =
  | { action: 'hello' }
  | { action: 'sudo.unlock'; password: string }
  | { action: 'sudo.touch' }
  | { action: 'process.signal'; pid: number; signal: ProcessSignal; administrator: boolean }
  | { action: 'docker.access' }
  | {
      action: 'app.task';
      folder: string;
      project: string;
      task: 'up' | 'update' | 'down';
      system: boolean;
    }
  | { action: 'app.taskState'; unit: string; system: boolean }
  | { action: 'compose.check'; folder: string; project: string }
  | { action: 'volumes.remove'; names: string[]; docker: 'direct' | 'sudo' }
  | { action: 'paths.size'; paths: string[] }
  | { action: 'paths.remove'; paths: string[]; administrator: boolean }
  | { action: 'units.list' }
  | { action: 'units.show'; unit: string }
  | { action: 'units.control'; unit: string; command: SystemServiceAction }
  | {
      action: 'journal.read';
      unit?: string;
      /** journald's priority: this one and the more urgent. */
      priority: number;
      /** An ID, or 0 (this boot) / -1 (the previous one). */
      boot: string | 0 | -1;
      after?: string;
      before?: string;
      administrator: boolean;
    }
  | { action: 'journal.boots'; administrator: boolean }
  | {
      action: 'root.run';
      program: 'backup' | 'disk' | 'update';
      /** The program's own action. */
      command: string;
      input: string;
      timeoutMs?: number;
    };

/** Its answer; `ended` and `timed_out` also come from this side (the helper gone, no answer). */
export type HelperAnswer =
  { ok: true; [field: string]: unknown } | { ok: false; error: string; message?: string };

/** Why root's SFTP didn't open. */
export type RootSftpFailure =
  'password_required' | 'wrong_password' | 'not_allowed' | 'not_found' | 'timed_out' | 'failed';

/** Why a Linux session closed. */
export type LinuxCloseReason =
  'idle' | 'app-sign-out' | 'closed' | 'replaced' | 'shutdown' | 'ended';

/** Who acts, for the audit log. */
export interface LinuxActor {
  user: PublicUser;
  ip?: string;
}

/** An open Linux session: its SSH connection and SFTP channel. */
export interface OpenLinuxSession {
  client: Client;
  sftp: SFTPWrapper;
  username: string;
  home: string;
  uid: number | null;
  gid: number | null;
  /** Its helper; null when it didn't start (Files and the terminal still work). */
  helper: LinuxHelper | null;
  /** Until when ilex-root runs (ms): its idle limit after the last action; null: locked. */
  sudoUntil: number | null;
  /** Files as administrator: root's SFTP, open while sudo is unlocked (null: not open). */
  rootSftp: SFTPWrapper | null;
  /** When root's SFTP last restarted ilex-root's idle time (ms). */
  rootTouchedAt: number;
  /** The app user who opened it (an "everywhere" sign-out closes all of theirs). */
  userId: string;
  /** Closes it after 30 minutes without use; refreshed on every use. */
  idle: NodeJS.Timeout;
  /** Called once when it closes, whatever the reason (the terminal ends with it). */
  closing: Set<(why: LinuxCloseReason) => void>;
}

/** A shell opened on a Linux session (the web terminal). */
export interface LinuxShell {
  channel: ClientChannel;
  username: string;
  /** Runs `listener` when the Linux session closes; returns the unsubscribe. */
  onSessionClose(listener: (why: LinuxCloseReason) => void): () => void;
}
