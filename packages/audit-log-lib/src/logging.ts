import type { AuditLog } from '.';
import type { LogLevel } from './types';

type LogMethod = 'log' | 'warn' | 'error';

const METHOD_LEVEL: Record<LogMethod, LogLevel> = {
  log: 'info',
  warn: 'warn',
  error: 'error',
};

export interface GlobalLoggingOptions {
  /** Patch console.log/warn/error. Default: true. */
  console?: boolean;
  /** Capture window.onerror / unhandledrejection. Default: true. */
  errors?: boolean;
  /**
   * A captured message (same source and text; other arguments don't matter) that repeats less than this many ms after its
   * last occurrence is not logged again; each repeat extends the window. Breaks render loops
   * where logging re-renders the UI and the render prints the same warning. 0 logs every
   * repeat. Default: 10000.
   */
  dedupeMs?: number;
}

/** Above this many remembered messages, entries older than the window are dropped. */
const DEDUPE_PRUNE_AT = 500;

/**
 * Mirrors console output and uncaught errors into the audit log. Returns a
 * teardown function that restores the original console + handlers, so it is
 * safe under HMR and component unmount.
 */
export function setupGlobalLogging(
  logger: AuditLog,
  options: GlobalLoggingOptions = {},
): () => void {
  const patchConsole = options.console ?? true;
  const captureErrors = options.errors ?? true;
  const dedupeMs = options.dedupeMs ?? 10000;
  const restorers: Array<() => void> = [];
  // Last time each message was seen, keyed by source + text.
  const lastSeen = new Map<string, number>();

  /** True when the same message was seen within dedupeMs; records this occurrence either way. */
  const isRepeat = (key: string): boolean => {
    if (dedupeMs <= 0) return false;
    const now = Date.now();
    const previous = lastSeen.get(key);
    lastSeen.set(key, now);
    if (lastSeen.size > DEDUPE_PRUNE_AT) {
      lastSeen.forEach((at, k) => {
        if (now - at >= dedupeMs) lastSeen.delete(k);
      });
    }
    return previous !== undefined && now - previous < dedupeMs;
  };

  // Guard against the feedback loop where logging itself writes to console.
  let inLog = false;
  const safeLog = (
    action: string,
    payload: unknown,
    level: LogLevel,
    type: string,
  ) => {
    if (inLog) return;
    // Text only, not the arguments: React's warnings carry a value that can be new on every
    // render (e.g. a duplicate key), and keying on it would let the render loop through.
    if (isRepeat(`${type}|${action}`)) return;
    inLog = true;
    try {
      // Swallow rejections: a failed write (e.g. IndexedDB quota) must not bubble
      // up as an unhandledrejection, which our own handler would re-capture in a loop.
      Promise.resolve(
        logger.log(action, payload, level, {
          type,
          url: typeof location !== 'undefined' ? location.href : undefined,
        }),
      ).catch(() => {});
    } finally {
      inLog = false;
    }
  };

  if (patchConsole && typeof console !== 'undefined') {
    (Object.keys(METHOD_LEVEL) as LogMethod[]).forEach((method) => {
      // Keep the function itself, not a bound copy, so teardown puts back the
      // exact original (repeated setup/teardown, e.g. under HMR, stays clean).
      const original = console[method];
      console[method] = (...args: unknown[]) => {
        original.apply(console, args);
        const action = String(args[0] ?? '');
        const payload = args.length <= 2 ? args[1] : args.slice(1);
        safeLog(action, payload ?? null, METHOD_LEVEL[method], 'console');
      };
      restorers.push(() => {
        console[method] = original;
      });
    });
  }

  if (captureErrors && typeof window !== 'undefined') {
    const prevOnError = window.onerror;
    window.onerror = (message, source, lineno, colno, error) => {
      safeLog(
        message ? String(message) : 'Unknown error',
        { source, lineno, colno, stack: error?.stack ?? null },
        'error',
        'window.onerror',
      );
      return prevOnError?.(message, source, lineno, colno, error) ?? false;
    };
    restorers.push(() => {
      window.onerror = prevOnError;
    });

    const prevOnRejection = window.onunhandledrejection;
    window.onunhandledrejection = (event) => {
      safeLog(
        'Unhandled promise rejection',
        { reason: event.reason?.message ?? event.reason ?? null },
        'error',
        'unhandledrejection',
      );
      prevOnRejection?.call(window, event);
    };
    restorers.push(() => {
      window.onunhandledrejection = prevOnRejection;
    });
  }

  return () => restorers.forEach((restore) => restore());
}
