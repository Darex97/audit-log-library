import type { RedactionOptions, RedactStrategy } from './types';

/** Sensible defaults so users get GDPR-friendly behavior out of the box. */
export const DEFAULT_REDACT_KEYS = [
  'password',
  'pass',
  'pwd',
  'token',
  'accesstoken',
  'refreshtoken',
  'authorization',
  'auth',
  'secret',
  'apikey',
  'api_key',
  'creditcard',
  'card',
  'cardnumber',
  'cvv',
  'ssn',
  'pin',
];

/**
 * 15-19 digit card-like number, optionally separated. Starts at 15 so epoch
 * millis (13 digits) never match; matches are also Luhn-checked before they
 * are redacted, see redactString().
 */
const CARD_PATTERN = /\b(?:\d[ -]?){15,19}\b/g;

/** Common PII value patterns (email, card numbers). */
export const DEFAULT_REDACT_PATTERNS: RegExp[] = [
  // email
  /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi,
  CARD_PATTERN,
];

/** Luhn checksum — real card numbers pass it, ~90% of random digit runs don't. */
function isLuhnValid(value: string): boolean {
  const digits = value.replace(/\D/g, '');
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

/** djb2 — tiny, dependency-free, deterministic hash for correlation. */
function djb2(input: string): string {
  let hash = 5381;
  for (let i = 0; i < input.length; i++) {
    hash = (hash * 33) ^ input.charCodeAt(i);
  }
  return 'h_' + (hash >>> 0).toString(16);
}

function applyStrategy(
  value: unknown,
  strategy: RedactStrategy,
  replacement: string,
): unknown {
  switch (strategy) {
    case 'remove':
      return undefined;
    case 'hash':
      return djb2(typeof value === 'string' ? value : JSON.stringify(value));
    case 'mask':
    default:
      return replacement;
  }
}

interface CompiledRedaction {
  keySet: Set<string>;
  patterns: RegExp[];
  strategy: RedactStrategy;
  replacement: string;
}

export function compileRedaction(
  options?: RedactionOptions,
): CompiledRedaction | null {
  if (!options) return null;
  const keys = options.keys ?? DEFAULT_REDACT_KEYS;
  const patterns = options.patterns ?? DEFAULT_REDACT_PATTERNS;
  if (keys.length === 0 && patterns.length === 0) return null;
  return {
    keySet: new Set(keys.map((k) => k.toLowerCase())),
    patterns,
    strategy: options.strategy ?? 'mask',
    replacement: options.replacement ?? '[REDACTED]',
  };
}

function redactString(value: string, cfg: CompiledRedaction): string {
  let out = value;
  for (const pattern of cfg.patterns) {
    out = out.replace(pattern, (match) =>
      pattern === CARD_PATTERN && !isLuhnValid(match)
        ? match
        : String(applyStrategy(match, cfg.strategy, cfg.replacement) ?? ''),
    );
  }
  return out;
}

/**
 * Deep-clone `data`, replacing values whose key matches `keys` and string
 * values matching `patterns`. Never mutates the input. Cycle-safe: only a real
 * cycle becomes '[Circular]', an object used twice is copied twice. Date becomes
 * an ISO string, Error `{ name, message, stack }`, Set and Map arrays.
 */
export function redact(data: unknown, cfg: CompiledRedaction | null): unknown {
  if (!cfg) return data;
  return walk(data, cfg, new WeakSet());
}

function walk(
  data: unknown,
  cfg: CompiledRedaction,
  seen: WeakSet<object>,
): unknown {
  if (typeof data === 'string') return redactString(data, cfg);
  if (data === null || typeof data !== 'object') return data;
  // Object.entries sees nothing in these, so the clone would be {}. An invalid
  // Date becomes null, as JSON.stringify does.
  if (data instanceof Date) return Number.isNaN(data.getTime()) ? null : data.toISOString();

  if (seen.has(data)) return '[Circular]';
  seen.add(data);

  let result: unknown;
  if (data instanceof Error) {
    // Walked, so an email or card number in the message is redacted too.
    result = walk({ name: data.name, message: data.message, stack: data.stack }, cfg, seen);
  } else if (Array.isArray(data) || data instanceof Set || data instanceof Map) {
    // A Map becomes [key, value] pairs.
    result = Array.from(data as Iterable<unknown>, (item) => walk(item, cfg, seen));
  } else {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
      if (cfg.keySet.has(key.toLowerCase())) {
        const replaced = applyStrategy(value, cfg.strategy, cfg.replacement);
        if (replaced !== undefined) safeAssign(out, key, replaced);
      } else {
        safeAssign(out, key, walk(value, cfg, seen));
      }
    }
    result = out;
  }

  // Only the current path counts as a cycle: an object met again elsewhere is copied again.
  seen.delete(data);
  return result;
}

/**
 * Assign as an own data property. Plain `out[key] = v` would invoke the
 * `__proto__` setter for a key named "__proto__", changing the object's
 * prototype; this keeps the clone a plain, safe object.
 */
function safeAssign(out: Record<string, unknown>, key: string, value: unknown): void {
  if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
    Object.defineProperty(out, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  } else {
    out[key] = value;
  }
}
