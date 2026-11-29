import type { IncomingMessage } from 'node:http';
import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import {
  AuthenticationEvents,
  type AuthenticationResult,
  type AuthenticationSignOutEvent,
  SessionService,
  WsAuthenticator,
} from '@nestjs/authentication';
import { filter, type Subscription } from 'rxjs';
import { WS_CLOSE_CODES } from '@ilex/shared';
import { WebSocket } from 'ws';
import { MessageRateLimiter } from './message-rate-limiter.js';
import {
  HEARTBEAT_MISSES,
  INTERNAL_ERROR,
  POLICY_VIOLATION,
  REALTIME_OPTIONS,
} from './realtime.constants.js';
import { isSameOrigin } from './same-origin.js';
import type { Connection, RealtimeOptions } from './realtime.model.js';

/**
 * Admits or refuses each socket and keeps the admitted ones in check:
 *
 * - **Admission** — same origin, a live session (`WsAuthenticator`, the auth package's handshake
 *   check) and at most `maxConnectionsPerSession` sockets per session. Refused: closed before
 *   anything is sent, `4401` without a session, 1008 otherwise.
 * - **Sign-out** — a session signed out (or every session of a user, "everywhere") closes its
 *   sockets at once with `4401`, so nothing more reaches them — log lines can hold secrets.
 * - **Re-check** — every open socket's session again every `sessionRecheckMs`; ended → closed with
 *   `4401`. This catches sessions that end without a sign-out event (expiry). It only reads: an
 *   open tab is no activity, so a session left open still idles out. (Every message is also checked
 *   by the global authentication guard.)
 * - **Heartbeat** — every admitted socket is pinged every `heartbeatMs` (browsers answer by
 *   themselves); one that answered none of the last `HEARTBEAT_MISSES` pings is terminated, which
 *   ends its subscriptions through the gateway's disconnect like any close. More than one: a ping
 *   waits behind the updates already queued, which on a slow link can take a while.
 *
 * Nest starts delivering messages before the async connection hook finishes, so message handling
 * waits for {@link admitted} — otherwise a cross-site page could subscribe in that gap.
 */
@Injectable()
export class RealtimeConnections implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RealtimeConnections.name);
  private readonly admissions = new WeakMap<WebSocket, Promise<Connection | null>>();
  private readonly connections = new Map<WebSocket, Connection>();
  private signOuts?: Subscription;
  private recheckTimer?: NodeJS.Timeout;
  private heartbeatTimer?: NodeJS.Timeout;
  /** Pings in a row each socket hasn't answered. */
  private readonly unanswered = new Map<WebSocket, number>();
  /** A re-check still going: the next tick is skipped (a slow session store mustn't pile them up). */
  private rechecking = false;

  constructor(
    private readonly wsAuthenticator: WsAuthenticator,
    private readonly sessionService: SessionService,
    private readonly authenticationEvents: AuthenticationEvents,
    @Inject(REALTIME_OPTIONS) private readonly realtimeOptions: RealtimeOptions,
  ) {}

  onModuleInit(): void {
    this.signOuts = this.authenticationEvents.events$
      .pipe(filter((event) => event.type === 'sign-out'))
      .subscribe((event) => this.closeSignedOut(event));
    this.recheckTimer = setInterval(() => this.recheckAll(), this.realtimeOptions.sessionRecheckMs);
    this.recheckTimer.unref();
    this.heartbeatTimer = setInterval(() => this.heartbeat(), this.realtimeOptions.heartbeatMs);
    this.heartbeatTimer.unref();
  }

  /** Call synchronously when the socket opens, before any message can arrive. Never rejects. */
  admit(client: WebSocket, request: IncomingMessage): Promise<Connection | null> {
    const admission = this.check(client, request).catch((error: unknown) => {
      this.logger.error('Admitting a WebSocket connection failed', (error as Error).stack);
      client.close(INTERNAL_ERROR, 'Internal Error');
      return null;
    });
    this.admissions.set(client, admission);
    return admission;
  }

  /** The connection once admitted; `null` if it was refused, has closed, or is unknown. */
  async admitted(client: WebSocket): Promise<Connection | null> {
    await this.admissions.get(client);
    return this.connections.get(client) ?? null;
  }

  /** Forgets a closed socket. Idempotent. */
  release(client: WebSocket): void {
    this.connections.delete(client);
    this.unanswered.delete(client);
  }

  /** Closes for a policy violation (e.g. message flooding). */
  closeForViolation(client: WebSocket, reason: string): void {
    client.close(POLICY_VIOLATION, reason);
    this.release(client);
  }

  /** Closes because the session ended — the web app goes back to the login page. */
  closeForEndedSession(client: WebSocket): void {
    client.close(WS_CLOSE_CODES.sessionEnded, 'Session ended');
    this.release(client);
  }

  onModuleDestroy(): void {
    this.signOuts?.unsubscribe();
    clearInterval(this.recheckTimer);
    clearInterval(this.heartbeatTimer);
    this.connections.clear();
    this.unanswered.clear();
  }

  private async check(client: WebSocket, request: IncomingMessage): Promise<Connection | null> {
    if (!isSameOrigin(request.headers)) {
      client.close(POLICY_VIOLATION, 'Origin not allowed');
      return null;
    }
    const result = await this.authenticate(client, request);
    // Closed meanwhile — by the client, or by the authenticator on a store failure (1011).
    if (client.readyState !== WebSocket.OPEN) return null;
    if (!result?.session) {
      client.close(WS_CLOSE_CODES.sessionEnded, 'Session required');
      return null;
    }
    const sessionId = result.session.id;
    const open = [...this.connections.values()].filter((c) => c.sessionId === sessionId).length;
    if (open >= this.realtimeOptions.maxConnectionsPerSession) {
      client.close(POLICY_VIOLATION, 'Too many connections');
      return null;
    }
    const connection: Connection = {
      sessionId,
      userId: result.user.id,
      limiter: new MessageRateLimiter(
        this.realtimeOptions.messageLimit,
        this.realtimeOptions.messageWindowMs,
      ),
    };
    this.connections.set(client, connection);
    client.on('pong', () => this.unanswered.delete(client));
    return connection;
  }

  private heartbeat(): void {
    for (const client of this.connections.keys()) {
      const missed = this.unanswered.get(client) ?? 0;
      if (missed >= HEARTBEAT_MISSES) {
        client.terminate();
        this.release(client);
      } else if (client.readyState === WebSocket.OPEN) {
        this.unanswered.set(client, missed + 1);
        client.ping();
      }
    }
  }

  /** A token-family sign-out (no session id) concerns no socket: they all use session cookies. */
  private closeSignedOut(event: AuthenticationSignOutEvent): void {
    for (const [client, connection] of this.connections) {
      const ended = event.everywhere
        ? connection.userId === event.userId
        : connection.sessionId === event.sessionId;
      if (ended) this.closeForEndedSession(client); // deleting while iterating a Map is safe
    }
  }

  private recheckAll(): void {
    if (this.rechecking) return;
    this.rechecking = true;
    const userIds = new Set([...this.connections.values()].map((c) => c.userId));
    void Promise.all([...userIds].map((userId) => this.recheck(userId))).finally(
      () => (this.rechecking = false),
    );
  }

  /** `list`, not `validate`: a re-check must not count as activity (it would keep idle tabs alive). */
  private async recheck(userId: string): Promise<void> {
    try {
      const live = new Set((await this.sessionService.list(userId)).map((session) => session.id));
      for (const [client, connection] of this.connections) {
        if (connection.userId === userId && !live.has(connection.sessionId)) {
          this.closeForEndedSession(client);
        }
      }
    } catch (error) {
      this.logger.error('Re-checking a WebSocket session failed', (error as Error).stack);
    }
  }

  /** `required: false`: the closing is ours, with our codes. */
  private async authenticate(
    client: WebSocket,
    request: IncomingMessage,
  ): Promise<AuthenticationResult | null> {
    const result = await this.wsAuthenticator.authenticateConnection(client, request, {
      required: false,
    });
    return result as AuthenticationResult | null;
  }
}
