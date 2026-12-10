import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthenticationEvents } from '@nestjs/authentication';
import {
  FILES_ERROR_CODES,
  type FilesErrorCode,
  type LinuxSession,
  type LinuxSignInRequest,
} from '@ilex/shared';
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { filter, type Subscription } from 'rxjs';
import { Client, type ClientChannel, type SFTPWrapper } from 'ssh2';
import { AuditService } from '../audit/audit.service.js';
import type { Env } from '../config/env.schema.js';
import { linuxError, linuxSessionRequired } from './linux-session-errors.js';
import { LinuxHelper } from './linux-helper.js';
import {
  CONNECT_TIMEOUT_MS,
  HELPER_QUICK_MS,
  HELPER_TIMEOUT_MS,
  HOST_KEY_FILE,
  IDLE_MS,
  KEEPALIVE_COUNT_MAX,
  KEEPALIVE_INTERVAL_MS,
  ROOT_TOUCH_EVERY_MS,
  SSH_HOST,
  SUDO_ERRORS,
  SUDO_IDLE_MS,
} from './linux-sessions.constants.js';
import type {
  HelperAnswer,
  HelperRequest,
  LinuxActor,
  LinuxCloseReason,
  LinuxShell,
  OpenLinuxSession,
} from './linux-sessions.model.js';
import { openRootSftp, RootSftpError } from './root-sftp.js';
import { Sftp } from './sftp.js';

/**
 * The Linux sign-in: an SSH connection to this machine's own
 * `sshd` as a Linux account — `sshd` checks the password, Linux decides everything after. One per
 * app session (by its id), closed after 30 minutes without use, at the app's sign-out (the auth
 * package's events) or on request. The password is used for the handshake only: never kept,
 * logged or audited. The server's host key is pinned (the `ssh_host_*_key.pub` of
 * `SSH_HOST_KEYS`): nothing else can pretend to be `sshd`.
 *
 * Each session runs the helper (`LINUX_HELPER`) as the account, for
 * what Ilexarium does as that person: ending processes, and sudo — unlocked with the same password,
 * which starts ilex-root through the account's own sudo; the password
 * is never kept here. Unlocked means ilex-root runs: it ends 15 minutes after its last action
 * (the helper says so), at "Lock now", and with the session. Unlocking also opens root's SFTP
 * (Files as administrator: OpenSSH's sftp-server through the same sudo), closed with it.
 */
@Injectable()
export class LinuxSessions implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LinuxSessions.name);
  private readonly sessions = new Map<string, OpenLinuxSession>();
  private readonly port: number;
  private readonly hostKeyDir: string;
  private readonly helperPath: string;
  private hostKeys: Buffer[] = [];
  private signOuts?: Subscription;

  constructor(
    config: ConfigService<Env, true>,
    private readonly authenticationEvents: AuthenticationEvents,
    private readonly auditService: AuditService,
  ) {
    this.port = config.get('SSH_PORT', { infer: true });
    this.hostKeyDir = resolve(config.get('SSH_HOST_KEYS', { infer: true }));
    this.helperPath = config.get('LINUX_HELPER', { infer: true });
  }

  async onModuleInit(): Promise<void> {
    this.signOuts = this.authenticationEvents.events$
      .pipe(filter((event) => event.type === 'sign-out'))
      .subscribe((event) => {
        for (const [sessionId, session] of this.sessions) {
          const ended = event.everywhere
            ? session.userId === event.userId
            : sessionId === event.sessionId;
          if (ended) this.close(sessionId, 'app-sign-out');
        }
      });
    await this.loadHostKeys();
  }

  onModuleDestroy(): void {
    this.signOuts?.unsubscribe();
    // Deleting while iterating a Map is safe.
    for (const sessionId of this.sessions.keys()) this.close(sessionId, 'shutdown');
  }

  /** The Linux session of this app session, or null. */
  current(appSessionId: string): LinuxSession | null {
    const session = this.sessions.get(appSessionId);
    return session ? this.view(session) : null;
  }

  /**
   * The open SFTP channel (counts as use: the idle time starts again), or a 403
   * `linux_session_required`. With `root`, root's (counts as use of sudo too): 403 `sudo_required`
   * while locked, `root_files_unavailable` when it didn't open.
   */
  sftp(appSessionId: string, { root = false } = {}): { sftp: Sftp; username: string } {
    const session = this.sessions.get(appSessionId);
    if (!session) throw linuxSessionRequired();
    session.idle.refresh();
    if (!root) return { sftp: new Sftp(session.sftp), username: session.username };
    // Unlocked means ilex-root runs: without its helper, sudo is locked whatever the time says.
    if (!this.unlocked(session) || !session.helper?.running) {
      this.locked(session);
      throw linuxError(FILES_ERROR_CODES.sudoRequired, 'sudo is locked');
    }
    if (!session.rootSftp) {
      throw linuxError(FILES_ERROR_CODES.rootFilesUnavailable, 'root’s SFTP is not open');
    }
    this.useRoot(appSessionId, session);
    return { sftp: new Sftp(session.rootSftp), username: session.username };
  }

  /** A root transfer still running counts as use of sudo (a large upload or download). */
  usedRoot(appSessionId: string): void {
    const session = this.sessions.get(appSessionId);
    if (session?.rootSftp) this.useRoot(appSessionId, session);
  }

  /** Who the session is signed in as (counts as use), or a 403 `linux_session_required`. */
  account(appSessionId: string): {
    username: string;
    home: string;
    uid: number | null;
    gid: number | null;
    sudoUnlocked: boolean;
  } {
    const session = this.sessions.get(appSessionId);
    if (!session) throw linuxSessionRequired();
    session.idle.refresh();
    return {
      username: session.username,
      home: session.home,
      uid: session.uid,
      gid: session.gid,
      sudoUnlocked: session.sudoUntil !== null && session.sudoUntil > Date.now(),
    };
  }

  /** Counts as use (terminal input): the idle time starts again. */
  touch(appSessionId: string): void {
    this.sessions.get(appSessionId)?.idle.refresh();
  }

  /**
   * A shell of the signed-in account (a pty, `xterm-256color`) on the session's SSH connection —
   * a login shell like `ssh` gives, with that account's rights and nothing more.
   */
  async shell(appSessionId: string, size: { cols: number; rows: number }): Promise<LinuxShell> {
    const session = this.sessions.get(appSessionId);
    if (!session) throw linuxSessionRequired();
    session.idle.refresh();
    const channel = await new Promise<ClientChannel>((ok, fail) =>
      session.client.shell(
        { term: 'xterm-256color', cols: size.cols, rows: size.rows },
        (error, stream) => (error ? fail(error) : ok(stream)),
      ),
    ).catch((error: Error) => {
      this.logger.warn(`No shell for ${session.username}: ${error.message}`);
      throw linuxError(FILES_ERROR_CODES.sshUnavailable, 'The SSH server gave no shell');
    });
    return {
      channel,
      username: session.username,
      onSessionClose: (listener) => {
        session.closing.add(listener);
        return () => session.closing.delete(listener);
      },
    };
  }

  /**
   * Asks the session's helper (counts as use). With `sudo`, the action is ilex-root's: an answer
   * starts its idle time again; `sudo_required`: it isn't running (locked).
   */
  async ask(
    appSessionId: string,
    request: HelperRequest,
    options: { sudo?: boolean; timeoutMs?: number } = {},
  ): Promise<HelperAnswer> {
    const session = this.sessions.get(appSessionId);
    if (!session) throw linuxSessionRequired();
    if (!session.helper?.running) {
      throw linuxError(FILES_ERROR_CODES.helperUnavailable, 'This Linux session has no helper');
    }
    session.idle.refresh();
    const answer = await session.helper.request(request, options.timeoutMs ?? HELPER_TIMEOUT_MS);
    if (options.sudo) {
      if (answer.ok) session.sudoUntil = Date.now() + SUDO_IDLE_MS;
      else if (answer.error === 'sudo_required') this.locked(session);
    }
    return answer;
  }

  /** Unlocks the account's sudo with its password: the helper starts ilex-root through it. */
  async unlockSudo(
    appSessionId: string,
    password: string,
    actor: LinuxActor,
  ): Promise<LinuxSession> {
    const session = this.sessions.get(appSessionId);
    if (!session) throw linuxSessionRequired();
    const entry = (outcome: 'requested' | 'success' | 'failure', reason?: string) => ({
      action: 'linux.sudo_unlock' as const,
      outcome,
      userId: actor.user.id,
      username: actor.user.username,
      ip: actor.ip,
      details: { linuxUser: session.username, ...(reason && { reason }) },
    });
    // Root for a while: recorded first, like every privileged action (no record, no unlock).
    try {
      await this.auditService.record(entry('requested'));
    } catch {
      throw linuxError(FILES_ERROR_CODES.auditUnavailable, 'The audit log is unavailable');
    }
    const answer = await this.ask(
      appSessionId,
      { action: 'sudo.unlock', password },
      { sudo: true },
    );
    // Signed out, idle or replaced while sudo ran: that session is gone.
    if (this.sessions.get(appSessionId) !== session || (!answer.ok && answer.error === 'ended')) {
      await this.auditService.tryRecord(entry('failure', FILES_ERROR_CODES.linuxSessionRequired));
      throw linuxSessionRequired();
    }
    if (answer.ok) {
      const rootFiles = await this.openRoot(appSessionId, session, password);
      await this.auditService.tryRecord({
        ...entry('success'),
        details: { linuxUser: session.username, rootFiles },
      });
      return this.view(session);
    }
    const code = SUDO_ERRORS[answer.error] ?? FILES_ERROR_CODES.sudoFailed;
    if (code === FILES_ERROR_CODES.sudoFailed) {
      this.logger.warn(`Unlocking sudo for ${session.username} failed: ${answer.error}`);
    }
    await this.auditService.tryRecord(entry('failure', code));
    throw linuxError(code, 'sudo was not unlocked');
  }

  /**
   * "Lock now": a new helper. ilex-root ends with the old one (after what it's doing; an answer
   * still awaited is `ended`); the Linux session stays.
   */
  async lockSudo(appSessionId: string, actor: LinuxActor): Promise<LinuxSession | null> {
    const session = this.sessions.get(appSessionId);
    if (!session) return null;
    session.helper?.close();
    this.locked(session);
    session.helper = await this.startHelper(session.client, session.username);
    // Closed or replaced meanwhile: its new helper goes too.
    if (this.sessions.get(appSessionId) !== session) session.helper?.close();
    else this.follow(session);
    await this.auditService.tryRecord({
      action: 'linux.sudo_lock',
      outcome: 'success',
      userId: actor.user.id,
      username: actor.user.username,
      ip: actor.ip,
      details: { linuxUser: session.username },
    });
    return this.sessions.get(appSessionId) === session ? this.view(session) : null;
  }

  /** Signs in as a Linux user; replaces this app session's previous Linux session. */
  async signIn(
    appSessionId: string,
    request: LinuxSignInRequest,
    actor: LinuxActor,
  ): Promise<LinuxSession> {
    const entry = (outcome: 'success' | 'failure', reason?: string) => ({
      action: 'linux.signin' as const,
      outcome,
      userId: actor.user.id,
      username: actor.user.username,
      ip: actor.ip,
      details: { linuxUser: request.username, ...(reason && { reason }) },
    });
    if (request.username === 'root') {
      await this.auditService.tryRecord(entry('failure', FILES_ERROR_CODES.linuxRootRefused));
      throw linuxError(FILES_ERROR_CODES.linuxRootRefused, 'root never signs in here');
    }
    // The previous session stays until this one works (a typo never closes a running terminal).
    let client: Client;
    try {
      client = await this.connect(request.username, request.password);
    } catch (error) {
      const code = (error as { code?: FilesErrorCode }).code ?? FILES_ERROR_CODES.sshUnavailable;
      await this.auditService.tryRecord(entry('failure', code));
      throw linuxError(
        code,
        code === FILES_ERROR_CODES.linuxLoginRefused
          ? 'Wrong user name or password'
          : code === FILES_ERROR_CODES.linuxPasswordLoginsOff
            ? 'The SSH server allows no password logins from this machine'
            : 'The SSH server is not available',
      );
    }
    let rootRefused = false;
    try {
      const sftp = await new Promise<SFTPWrapper>((ok, fail) =>
        client.sftp((error, channel) => (error ? fail(error) : ok(channel))),
      );
      const home = await new Promise<string>((ok, fail) =>
        sftp.realpath('.', (error, path) => (error ? fail(error) : ok(path))),
      );
      // No helper (an account without a shell, not installed): its files still open.
      const helper = await this.startHelper(client, request.username);
      // Whose processes it may end.
      const hello = helper ? await helper.request({ action: 'hello' }, HELPER_QUICK_MS) : null;
      const uid = hello?.ok && Number.isSafeInteger(hello['uid']) ? (hello['uid'] as number) : null;
      const gid = hello?.ok && Number.isSafeInteger(hello['gid']) ? (hello['gid'] as number) : null;
      // Root under another name (a second uid-0 account) is root too.
      if (uid === 0) {
        rootRefused = true;
        throw new Error('uid 0');
      }
      // Closes this session only — never a newer one of the same app session.
      const idle = setTimeout(() => {
        if (this.sessions.get(appSessionId) === session) this.close(appSessionId, 'idle');
      }, IDLE_MS);
      idle.unref();
      const session: OpenLinuxSession = {
        client,
        sftp,
        username: request.username,
        home,
        uid,
        gid,
        helper,
        sudoUntil: null,
        rootSftp: null,
        rootTouchedAt: 0,
        userId: actor.user.id,
        idle,
        closing: new Set(),
      };
      this.follow(session);
      // Replaces the previous one, also one signed in at the same time (no connection left open).
      this.close(appSessionId, 'replaced');
      this.sessions.set(appSessionId, session);
      // The server ended it (restarted, the account locked): forgotten at once.
      client.on('close', () => {
        if (this.sessions.get(appSessionId) === session) this.forget(appSessionId, 'ended');
      });
      await this.auditService.tryRecord(entry('success'));
      return this.view(session);
    } catch (error) {
      client.end();
      if (rootRefused) {
        await this.auditService.tryRecord(entry('failure', FILES_ERROR_CODES.linuxRootRefused));
        throw linuxError(FILES_ERROR_CODES.linuxRootRefused, 'root never signs in here');
      }
      // Signed in, but no file access (no SFTP for this account).
      this.logger.warn(`SFTP refused for ${request.username}: ${(error as Error).message}`);
      await this.auditService.tryRecord(entry('failure', FILES_ERROR_CODES.linuxLoginRefused));
      throw linuxError(FILES_ERROR_CODES.linuxLoginRefused, 'This account can’t open its files');
    }
  }

  /** "Close" on the page. */
  async signOut(appSessionId: string, actor: LinuxActor): Promise<void> {
    const session = this.sessions.get(appSessionId);
    if (!session) return;
    this.close(appSessionId, 'closed');
    await this.auditService.tryRecord({
      action: 'linux.signout',
      outcome: 'success',
      userId: actor.user.id,
      username: actor.user.username,
      ip: actor.ip,
      details: { linuxUser: session.username },
    });
  }

  /** The account's helper on this connection; null when it doesn't start (logged). */
  private startHelper(client: Client, username: string): Promise<LinuxHelper | null> {
    return LinuxHelper.start(client, this.helperPath).catch((error: Error) => {
      this.logger.warn(`No helper for ${username}: ${error.message}`);
      return null;
    });
  }

  /** ilex-root ended on its own (idle): locked at once. */
  private follow(session: OpenLinuxSession): void {
    if (!session.helper) return;
    session.helper.onEvent = (event) => {
      if (event === 'sudo.locked') this.locked(session);
    };
  }

  private unlocked(session: OpenLinuxSession): boolean {
    return session.sudoUntil !== null && session.sudoUntil > Date.now();
  }

  /** sudo locked (ilex-root ended, or will): root's SFTP closes with it. */
  private locked(session: OpenLinuxSession): void {
    session.sudoUntil = null;
    const root = session.rootSftp;
    session.rootSftp = null;
    root?.end();
  }

  /**
   * Root's SFTP for Files as administrator, opened with the password that just unlocked sudo
   * (kept nowhere after). Never fails the unlock: without it, Files says it isn't available.
   */
  private async openRoot(
    appSessionId: string,
    session: OpenLinuxSession,
    password: string,
  ): Promise<boolean> {
    if (session.rootSftp) return true;
    let root: SFTPWrapper;
    try {
      root = await openRootSftp(session.client, password);
    } catch (error) {
      const reason = error instanceof RootSftpError ? error.reason : 'failed';
      this.logger.warn(
        `Files as administrator unavailable for ${session.username} (${reason}): ${(error as Error).message}`,
      );
      return false;
    }
    // Locked, replaced or signed out while it opened.
    if (this.sessions.get(appSessionId) !== session || !this.unlocked(session)) {
      root.end();
      return false;
    }
    // Two unlocks at once: the later channel is closed, never left running beside the first.
    if (session.rootSftp) {
      root.end();
      return true;
    }
    session.rootSftp = root;
    session.rootTouchedAt = Date.now();
    // Closed on its own (the process killed): locked, so the next use asks for the password and
    // opens a new one, instead of saying it isn't available.
    root.on('close', () => {
      if (session.rootSftp === root) this.locked(session);
    });
    root.on('error', (error: Error) => {
      this.logger.warn(`Root's SFTP for ${session.username} failed: ${error.message}`);
      if (session.rootSftp === root) this.locked(session);
    });
    return true;
  }

  /**
   * Root's SFTP used: ilex-root's idle time starts again (at most once a minute) — the time left
   * moves only on its answer, so it never says more than ilex-root has; no answer locks.
   */
  private useRoot(appSessionId: string, session: OpenLinuxSession): void {
    if (Date.now() - session.rootTouchedAt < ROOT_TOUCH_EVERY_MS) return;
    session.rootTouchedAt = Date.now();
    this.ask(appSessionId, { action: 'sudo.touch' }, { sudo: true }).then(
      (answer) => {
        if (!answer.ok && this.sessions.get(appSessionId) === session) this.locked(session);
      },
      () => {
        if (this.sessions.get(appSessionId) === session) this.locked(session);
      },
    );
  }

  private close(appSessionId: string, why: LinuxCloseReason): void {
    const session = this.sessions.get(appSessionId);
    if (!session) return;
    this.forget(appSessionId, why);
    session.client.end();
    if (why === 'idle' || why === 'app-sign-out') {
      void this.auditService.tryRecord({
        action: 'linux.signout',
        outcome: 'success',
        userId: session.userId,
        details: { linuxUser: session.username, reason: why },
      });
    }
  }

  private forget(appSessionId: string, why: LinuxCloseReason): void {
    const session = this.sessions.get(appSessionId);
    if (!session) return;
    clearTimeout(session.idle);
    this.sessions.delete(appSessionId);
    for (const listener of session.closing) listener(why);
    session.closing.clear();
  }

  private view(session: OpenLinuxSession): LinuxSession {
    const until =
      session.sudoUntil !== null && session.sudoUntil > Date.now() ? session.sudoUntil : null;
    return {
      username: session.username,
      home: session.home,
      uid: session.uid,
      sudoUntil: until === null ? null : new Date(until).toISOString(),
    };
  }

  private connect(username: string, password: string): Promise<Client> {
    return new Promise((ok, fail) => {
      const client = new Client();
      let hostKeyRefused = false;
      let passwordLoginsOff = false;
      let attempt = 0;
      client
        .on('ready', () => {
          // Without it, Nagle holds each SFTP answer's last piece for the delayed ACK (~40 ms):
          // ssh2 reads one piece at a time, so downloads crawled at ~1.5 MB/s.
          client.setNoDelay(true);
          ok(client);
        })
        .on('error', (error: Error & { level?: string }) => {
          if (error.level === 'client-authentication') {
            const code = passwordLoginsOff
              ? FILES_ERROR_CODES.linuxPasswordLoginsOff
              : FILES_ERROR_CODES.linuxLoginRefused;
            fail(Object.assign(error, { code }));
            return;
          }
          if (hostKeyRefused) {
            this.logger.error(`The SSH server on ${SSH_HOST}:${this.port} has an unknown host key`);
          } else {
            this.logger.warn(`The SSH server is not available: ${error.message}`);
          }
          fail(Object.assign(error, { code: FILES_ERROR_CODES.sshUnavailable }));
        })
        .connect({
          host: SSH_HOST,
          port: this.port,
          username,
          password,
          tryKeyboard: false,
          // "none" first: its refusal lists the methods the server allows, so a server that turned
          // password logins off is told apart from a wrong password (the machine check's fix).
          authHandler: (methodsLeft, _partial, next) => {
            attempt += 1;
            if (attempt === 1) return next('none');
            if (attempt === 2 && methodsLeft?.includes('password')) return next('password');
            if (attempt === 2) passwordLoginsOff = true;
            // No more methods (ssh2 takes false; its types don't say so).
            return next(false as never);
          },
          readyTimeout: CONNECT_TIMEOUT_MS,
          keepaliveInterval: KEEPALIVE_INTERVAL_MS,
          keepaliveCountMax: KEEPALIVE_COUNT_MAX,
          hostVerifier: (key: Buffer) => {
            const known = this.hostKeys.some((hostKey) => hostKey.equals(key));
            if (!known) hostKeyRefused = true;
            return known;
          },
        });
    });
  }

  /** `ssh_host_*_key.pub` files: `<type> <base64 key> [comment]` — the key blobs, pinned. */
  private async loadHostKeys(): Promise<void> {
    let names: string[] = [];
    try {
      names = (await readdir(this.hostKeyDir)).filter((name) => HOST_KEY_FILE.test(name));
    } catch {
      // No such folder: no Linux sign-in until it exists (logged below).
    }
    const keys: Buffer[] = [];
    for (const name of names) {
      const [, base64] = (await readFile(join(this.hostKeyDir, name), 'utf8')).trim().split(/\s+/);
      if (base64) keys.push(Buffer.from(base64, 'base64'));
    }
    this.hostKeys = keys;
    if (keys.length === 0) {
      this.logger.warn(`No SSH host keys in ${this.hostKeyDir}: the Linux sign-in is unavailable`);
    }
  }
}
