import type { Clock } from '../../core/clock';
import type { SessionUser } from '../../../shared/types';

interface Session {
  userId: number;
  createdAt: number;
  lastActivity: number;
}

/**
 * In-memory sessions living only in the Electron main process, keyed by the renderer's webContents id.
 * The renderer never holds a token it could leak or forge; closing the app ends the session.
 */
export class SessionManager {
  private readonly sessions = new Map<number, Session>();

  constructor(private readonly clock: Clock, private readonly timeoutMs: () => number) {}

  create(senderId: number, user: Pick<SessionUser, 'id'>): void {
    const now = this.clock.now().getTime();
    this.sessions.set(senderId, { userId: user.id, createdAt: now, lastActivity: now });
  }

  /** Returns the user id for a live session and slides the idle timeout; null if absent or expired. */
  touch(senderId: number): number | null {
    const s = this.sessions.get(senderId);
    if (!s) return null;
    const now = this.clock.now().getTime();
    if (now - s.lastActivity > this.timeoutMs()) {
      this.sessions.delete(senderId);
      return null;
    }
    s.lastActivity = now;
    return s.userId;
  }

  destroy(senderId: number): void {
    this.sessions.delete(senderId);
  }

  destroyForUser(userId: number): void {
    for (const [k, s] of this.sessions) if (s.userId === userId) this.sessions.delete(k);
  }
}
