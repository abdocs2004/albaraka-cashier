import fs from 'node:fs';
import path from 'node:path';

type Level = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';

const SENSITIVE = /pass(word)?|hash|token|secret/i;

function sanitize(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[depth]';
  if (value instanceof Error) return { name: value.name, message: value.message, stack: value.stack };
  if (Array.isArray(value)) return value.map((v) => sanitize(v, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE.test(k) ? '[redacted]' : sanitize(v, depth + 1);
    }
    return out;
  }
  return value;
}

export interface Logger {
  debug(msg: string, meta?: unknown): void;
  info(msg: string, meta?: unknown): void;
  warn(msg: string, meta?: unknown): void;
  error(msg: string, meta?: unknown): void;
}

/** File logger (one file per day). Passwords/hashes/tokens are always redacted. */
export function createLogger(logDir: string | null, echoToConsole = false): Logger {
  if (logDir) fs.mkdirSync(logDir, { recursive: true });

  const write = (level: Level, msg: string, meta?: unknown) => {
    const line = JSON.stringify({ ts: new Date().toISOString(), level, msg, ...(meta !== undefined ? { meta: sanitize(meta) } : {}) });
    if (echoToConsole) (level === 'ERROR' ? console.error : console.log)(line);
    if (!logDir) return;
    try {
      fs.appendFileSync(path.join(logDir, `app-${new Date().toISOString().slice(0, 10)}.log`), line + '\n', 'utf8');
    } catch {
      /* logging must never crash the app */
    }
  };

  return {
    debug: (m, x) => write('DEBUG', m, x),
    info: (m, x) => write('INFO', m, x),
    warn: (m, x) => write('WARN', m, x),
    error: (m, x) => write('ERROR', m, x),
  };
}

export const silentLogger: Logger = createLogger(null, false);
