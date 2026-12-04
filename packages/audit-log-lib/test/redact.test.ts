import { describe, expect, it } from 'vitest';
import {
  compileRedaction,
  DEFAULT_REDACT_KEYS,
  DEFAULT_REDACT_PATTERNS,
  redact,
} from '../src/redact';

const defaults = () => compileRedaction({});

describe('redact', () => {
  it('is off without options and returns the input untouched', () => {
    const data = { password: 'x' };
    expect(redact(data, compileRedaction(undefined))).toBe(data);
  });

  it('masks default keys case-insensitively, at any depth and inside arrays', () => {
    const out = redact(
      { Password: 'p', user: { apiKey: 'k', name: 'Ana' }, list: [{ token: 't' }] },
      defaults(),
    );
    expect(out).toEqual({
      Password: '[REDACTED]',
      user: { apiKey: '[REDACTED]', name: 'Ana' },
      list: [{ token: '[REDACTED]' }],
    });
  });

  it('masks emails inside strings', () => {
    expect(redact({ note: 'write to ana@example.com today' }, defaults())).toEqual({
      note: 'write to [REDACTED] today',
    });
  });

  it('#8 masks Luhn-valid card numbers only, never epoch millis', () => {
    const out = redact(
      {
        valid: 'card 4111 1111 1111 1111',
        invalidLuhn: 'card 4111 1111 1111 1112',
        epoch: 'created at 1733140000000',
      },
      defaults(),
    );
    expect(out).toEqual({
      valid: 'card [REDACTED]',
      invalidLuhn: 'card 4111 1111 1111 1112',
      epoch: 'created at 1733140000000',
    });
  });

  it("'remove' drops the key and 'hash' is deterministic", () => {
    expect(redact({ password: 'p', a: 1 }, compileRedaction({ strategy: 'remove' }))).toEqual({
      a: 1,
    });
    const hash = compileRedaction({ strategy: 'hash' });
    const first = redact({ password: 'hunter2' }, hash) as { password: string };
    const second = redact({ password: 'hunter2' }, hash) as { password: string };
    expect(first.password).toMatch(/^h_[0-9a-f]+$/);
    expect(second.password).toBe(first.password);
    expect((redact({ password: 'other' }, hash) as { password: string }).password).not.toBe(
      first.password,
    );
  });

  it('uses a custom replacement token', () => {
    expect(redact({ pin: '1234' }, compileRedaction({ replacement: '***' }))).toEqual({
      pin: '***',
    });
  });

  it('never mutates the input', () => {
    const input = { password: 'p', nested: { token: 't' } };
    redact(input, defaults());
    expect(input).toEqual({ password: 'p', nested: { token: 't' } });
  });

  it('survives circular references', () => {
    const a: Record<string, unknown> = { name: 'a' };
    a.self = a;
    expect(redact(a, defaults())).toEqual({ name: 'a', self: '[Circular]' });
  });

  it('copies an object used twice both times; only a real cycle is [Circular]', () => {
    const shared = { name: 'x' };
    expect(redact({ a: shared, b: shared, list: [shared] }, defaults())).toEqual({
      a: { name: 'x' },
      b: { name: 'x' },
      list: [{ name: 'x' }],
    });
    const a: Record<string, unknown> = { child: { name: 'c' } };
    (a.child as Record<string, unknown>).parent = a;
    expect(redact(a, defaults())).toEqual({ child: { name: 'c', parent: '[Circular]' } });
  });

  it('turns a Date into an ISO string and an invalid Date into null', () => {
    const out = redact({ ok: new Date('2026-01-02T03:04:05.000Z'), bad: new Date('nope') }, defaults());
    expect(out).toEqual({ ok: '2026-01-02T03:04:05.000Z', bad: null });
  });

  it('turns an Error into { name, message, stack } and masks the message', () => {
    const err = new Error('failed for ana@example.com');
    const out = redact({ err }, defaults()) as { err: { name: string; message: string; stack: string } };
    expect(out.err.name).toBe('Error');
    expect(out.err.message).toBe('failed for [REDACTED]');
    expect(out.err.stack).toEqual(expect.any(String));
  });

  it('turns a Set into an array and a Map into [key, value] pairs', () => {
    const out = redact({ s: new Set([1, 'ana@example.com']), m: new Map([['k', { password: 'p' }]]) }, defaults());
    expect(out).toEqual({ s: [1, '[REDACTED]'], m: [['k', { password: '[REDACTED]' }]] });
  });

  it('keeps a "__proto__" key as plain data without changing the prototype', () => {
    const input = JSON.parse('{"__proto__": {"polluted": true}, "ok": 1}');
    const out = redact(input, defaults()) as Record<string, unknown>;
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(out, '__proto__')).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('custom keys replace the defaults; spreading the exported list keeps them', () => {
    const replaced = compileRedaction({ keys: ['iban'], patterns: [] });
    expect(redact({ iban: 'RS35', password: 'p' }, replaced)).toEqual({
      iban: '[REDACTED]',
      password: 'p',
    });

    const extended = compileRedaction({
      keys: [...DEFAULT_REDACT_KEYS, 'iban'],
      patterns: [...DEFAULT_REDACT_PATTERNS],
    });
    expect(redact({ iban: 'RS35', password: 'p' }, extended)).toEqual({
      iban: '[REDACTED]',
      password: '[REDACTED]',
    });
  });

  it('is disabled when both keys and patterns are empty', () => {
    expect(compileRedaction({ keys: [], patterns: [] })).toBeNull();
  });
});
