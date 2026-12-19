import type { ZodType } from 'zod';
import type { Container } from '../app/container';
import { AppError, ValidationError, toErrorPayload } from '../core/errors';
import type { PermissionCode } from '../../shared/permissions';
import type { IpcResult, SessionUser } from '../../shared/types';

/** Native OS interactions the main process offers to handlers (stubbed in tests). */
export interface UiBridge {
  /** Shows a native "save as" dialog; resolves to a chosen path or null if cancelled. */
  chooseSavePath(opts: { defaultName: string; extension: string; title: string }): Promise<string | null>;
  /** Native folder picker (backups). */
  chooseFolder(title: string): Promise<string | null>;
  /** Native file picker restricted to the given extensions. */
  chooseOpenFile(opts: { title: string; extensions: string[] }): Promise<string | null>;
  /** Picks an image, downsizes it and returns a small data URL (product pictures / logo). */
  pickImage(opts: { title: string; maxSize: number }): Promise<string | null>;
  /** Prints HTML on a real printer (or saves a PDF when no printer exists). */
  printHtml(html: string, opts: { widthMm?: number; silent: boolean; landscape?: boolean }): Promise<{ printed: boolean; pdfPath?: string }>;
  /** Applies the "start with Windows" setting. */
  setAutoLaunch(enabled: boolean): void;
  /** Relaunches the application (used after a staged restore). */
  restartApp(): void;
}

export interface HandlerContext {
  senderId: number;
  user: SessionUser | null;
  container: Container;
  ui: UiBridge;
}

export type Access = 'public' | 'user' | PermissionCode;

export interface HandlerDef<I = unknown, O = unknown> {
  channel: string;
  access: Access;
  /** Zod schema applied to the raw renderer payload. Use `null` for handlers that take no input. */
  schema: ZodType<I> | null;
  run(ctx: HandlerContext, input: I): Promise<O> | O;
}

/** Transport-agnostic dispatcher: validates input, authenticates/authorises, and wraps errors. */
export class IpcRouter {
  private readonly handlers = new Map<string, HandlerDef>();

  constructor(private readonly container: Container, private readonly ui: UiBridge) {}

  register<I, O>(def: HandlerDef<I, O>): void {
    if (this.handlers.has(def.channel)) throw new Error(`Duplicate IPC channel: ${def.channel}`);
    this.handlers.set(def.channel, def as HandlerDef);
  }

  channels(): string[] {
    return [...this.handlers.keys()];
  }

  async dispatch(channel: string, senderId: number, raw: unknown): Promise<IpcResult<unknown>> {
    try {
      const def = this.handlers.get(channel);
      if (!def) throw new ValidationError('طلب غير معروف.');

      let user: SessionUser | null = null;
      if (def.access === 'user') user = this.container.auth.authenticate(senderId);
      else if (def.access !== 'public') user = this.container.auth.authorize(senderId, def.access);
      else user = this.container.auth.currentUser(senderId);

      let input: unknown = undefined;
      if (def.schema) {
        const parsed = def.schema.safeParse(raw);
        if (!parsed.success) {
          const details: Record<string, string> = {};
          for (const issue of parsed.error.issues) details[issue.path.join('.') || '_'] ??= issue.message;
          throw new ValidationError(parsed.error.issues[0]?.message ?? 'بيانات غير صحيحة.', details);
        }
        input = parsed.data;
      }

      const data = await def.run({ senderId, user, container: this.container, ui: this.ui }, input);
      return { ok: true, data };
    } catch (error) {
      if (!(error instanceof AppError)) this.container.logger.error('ipc handler failed', { channel, error });
      return { ok: false, error: toErrorPayload(error) };
    }
  }
}
