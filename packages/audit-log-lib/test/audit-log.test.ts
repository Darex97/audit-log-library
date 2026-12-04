import { describe, expect, it } from 'vitest';
import { SCHEMA_VERSION } from '../src';
import { AuditLogStorage } from '../src/storage';
import { createAudit, FAST, fakeTransport, sleep, uniqueDb, waitFor } from './helpers';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('AuditLog.log', () => {
  it('#6 stamps a unique entryId, the schema version and the session id', async () => {
    const audit = createAudit();
    await audit.log('a');
    await audit.log('b');
    const [a, b] = await audit.getLogs();
    expect(a.entryId).toMatch(UUID);
    expect(b.entryId).not.toBe(a.entryId);
    expect(a.schemaVersion).toBe(SCHEMA_VERSION);
    expect(a.sessionId).toBe(audit.getSessionId());
    expect(a).toMatchObject({ action: 'a', level: 'info', synced: 0 });
  });

  it('drops entries below minLevel', async () => {
    const audit = createAudit({ minLevel: 'warn' });
    await audit.log('d', null, 'debug');
    await audit.log('i', null, 'info');
    await audit.log('w', null, 'warn');
    expect((await audit.getLogs()).map((e) => e.action)).toEqual(['w']);
  });

  it('merges getContext with per-call context and redacts both payload and context', async () => {
    const audit = createAudit({
      redaction: {},
      getContext: () => ({ app: '1.2', token: 'secret' }),
    });
    await audit.log('a', { password: 'p' }, 'info', { route: '/x' });
    const [e] = await audit.getLogs();
    expect(e.payload).toEqual({ password: '[REDACTED]' });
    expect(e.context).toEqual({ app: '1.2', token: '[REDACTED]', route: '/x' });
  });

  it('emits "log" with the stored entry', async () => {
    const audit = createAudit();
    const seen: string[] = [];
    audit.on('log', (e) => seen.push(`${e.action}#${typeof e.id}`));
    await audit.log('a');
    expect(seen).toEqual(['a#number']);
  });

  it('without a transport calls onLog once per entry', async () => {
    const received: string[] = [];
    const audit = createAudit({ onLog: (e) => void received.push(e.action) });
    await audit.log('a');
    await audit.log('b');
    expect(received).toEqual(['a', 'b']);
  });

  it('records a failed onLog as an "onLog.failed" entry that is never shipped', async () => {
    const audit = createAudit({
      onLog: () => {
        throw new Error('sink down');
      },
    });
    await audit.log('a');
    const failed = (await audit.getLogs()).find((e) => e.action === 'onLog.failed');
    expect(failed).toMatchObject({ level: 'error', synced: 1, payload: { error: 'sink down' } });
  });
});

describe('AuditLog.getLogs filters', () => {
  it('filters by minLevel, action, time range and limit', async () => {
    const audit = createAudit();
    await audit.log('user.login', null, 'info');
    await sleep(5);
    const mid = Date.now();
    await sleep(5);
    await audit.log('user.login', null, 'error');
    await audit.log('pay', null, 'warn');
    await audit.log('pay', null, 'debug');

    const levels = async (q: Parameters<typeof audit.getLogs>[0]) =>
      (await audit.getLogs(q)).map((e) => `${e.action}:${e.level}`);

    expect(await levels({ minLevel: 'warn' })).toEqual(['user.login:error', 'pay:warn']);
    expect(await levels({ action: 'user.login', from: mid })).toEqual(['user.login:error']);
    expect(await levels({ to: mid })).toEqual(['user.login:info']);
    expect(await levels({ limit: 2 })).toEqual(['pay:warn', 'pay:debug']);
  });
});

describe('AuditLog connection', () => {
  it('#2 retries the transport when the backend is down at startup, then delivers', async () => {
    const t = fakeTransport({ failStarts: 1 });
    const audit = createAudit({ transport: t, shipper: FAST });
    await audit.log('queued-while-down');
    await waitFor(() => t.starts === 2, 4000); // first retry after 2 s
    await waitFor(() => t.delivered.length === 1);
  });

  it('#3 reopens a transport that reports "disconnected" and flushes on "connected"', async () => {
    const t = fakeTransport();
    const audit = createAudit({ transport: t, shipper: { flushIntervalMs: 60_000 } });
    await waitFor(() => t.starts === 1);
    t.setState('disconnected');
    await waitFor(() => t.starts === 2);

    await audit.log('a');
    t.setState('connected');
    await waitFor(() => t.delivered.length === 1);
  });

  it('runs a single reconnect loop even if "disconnected" repeats while retrying', async () => {
    const t = fakeTransport({ failStarts: 99 });
    createAudit({ transport: t });
    await waitFor(() => t.starts === 1);
    t.setState('disconnected');
    t.setState('disconnected');
    await sleep(100);
    expect(t.starts).toBe(1);
  });

  it('stops reconnecting after destroy()', async () => {
    const t = fakeTransport({ failStarts: 99 });
    const audit = createAudit({ transport: t });
    await waitFor(() => t.starts === 1);
    await audit.destroy();
    await sleep(2300);
    expect(t.starts).toBe(1);
  });
});

describe('AuditLog.destroy', () => {
  it('#15 sends the queue before closing and can be called twice', async () => {
    const t = fakeTransport();
    const audit = createAudit({ transport: t, shipper: { flushIntervalMs: 60_000 } });
    await audit.log('last');
    await audit.destroy();
    await audit.destroy();
    expect(t.delivered.map((e) => e.action)).toEqual(['last']);
  });
});

describe('AuditLog maintenance', () => {
  it('a new instance with maxDays prunes old sent entries but never an old unsent one', async () => {
    const dbName = uniqueDb();
    const old = Date.now() - 8 * 24 * 60 * 60 * 1000;
    const seed = new AuditLogStorage({ dbName });
    await seed.add({ action: 'old-unsent', level: 'info', timestamp: old, synced: 0 });
    await seed.add({ action: 'old-sent', level: 'info', timestamp: old, synced: 1 });
    await seed.close();

    const audit = createAudit({ dbName, maxDays: 7 });
    await waitFor(async () => (await audit.getLogs()).length === 1);
    expect((await audit.getLogs()).map((e) => e.action)).toEqual(['old-unsent']);
  });
});

describe('AuditLog flush on hide', () => {
  it('#11 sends the queue when the tab becomes hidden', async () => {
    const t = fakeTransport();
    const audit = createAudit({ transport: t, shipper: { flushIntervalMs: 60_000 } });
    await audit.log('a');
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    try {
      document.dispatchEvent(new Event('visibilitychange'));
      await waitFor(() => t.delivered.length === 1);
    } finally {
      delete (document as { visibilityState?: string }).visibilityState;
    }
  });
});

describe('backend commands', () => {
  const setup = (dbName = uniqueDb()) => {
    const t = fakeTransport();
    const audit = createAudit({ dbName, transport: t, shipper: { flushIntervalMs: 60_000 } });
    return { t, audit };
  };

  it('pull sends the queue now and acks', async () => {
    const { t, audit } = setup();
    await audit.log('a');
    t.pushCommand({ type: 'pull', id: 'c1' });
    await waitFor(() => t.acks.length === 1);
    expect(t.delivered).toHaveLength(1);
    expect(t.acks[0]).toEqual(['c1', { ok: true, error: undefined }]);
  });

  it('clear deletes local entries', async () => {
    const { t, audit } = setup();
    await audit.log('a');
    t.pushCommand({ type: 'clear', id: 'c1' });
    await waitFor(() => t.acks.length === 1);
    expect(await audit.getLogs()).toEqual([]);
  });

  it('#16 setLevel survives a reload and null goes back to minLevel', async () => {
    const dbName = uniqueDb();
    const first = setup(dbName);
    first.t.pushCommand({ type: 'setLevel', payload: 'warn', id: 'c1' });
    await waitFor(() => first.t.acks.length === 1);
    await first.audit.log('debug-dropped', null, 'debug');
    expect(await first.audit.getLogs()).toEqual([]);
    await first.audit.destroy();

    const reloaded = setup(dbName); // same store, as after a page reload
    await reloaded.audit.log('still-dropped', null, 'debug');
    expect(await reloaded.audit.getLogs()).toEqual([]);

    reloaded.t.pushCommand({ type: 'setLevel', payload: null, id: 'c2' });
    await waitFor(() => reloaded.t.acks.length === 1);
    await reloaded.audit.log('kept', null, 'debug');
    expect((await reloaded.audit.getLogs()).map((e) => e.action)).toEqual(['kept']);
  });

  it('pause survives a reload: a new instance on the same store does not send', async () => {
    const dbName = uniqueDb();
    const first = setup(dbName);
    await waitFor(() => first.t.starts === 1);
    first.t.pushCommand({ type: 'pause', id: 'c1' });
    await waitFor(() => first.t.acks.length === 1);
    expect(localStorage.getItem(`audit-log:${dbName}/logs:paused`)).not.toBeNull();
    await first.audit.destroy();

    const reloaded = setup(dbName);
    await waitFor(() => reloaded.t.starts === 1);
    await reloaded.audit.log('a');
    await reloaded.audit.flush();
    await sleep(50);
    expect(reloaded.t.delivered).toHaveLength(0);
  });

  it('resume removes the saved pause and a new instance sends again', async () => {
    const dbName = uniqueDb();
    const first = setup(dbName);
    await waitFor(() => first.t.starts === 1);
    first.t.pushCommand({ type: 'pause', id: 'c1' });
    await waitFor(() => first.t.acks.length === 1);
    first.t.pushCommand({ type: 'resume', id: 'c2' });
    await waitFor(() => first.t.acks.length === 2);
    expect(localStorage.getItem(`audit-log:${dbName}/logs:paused`)).toBeNull();
    await first.audit.destroy();

    const reloaded = setup(dbName);
    await reloaded.audit.log('a');
    await reloaded.audit.flush();
    await waitFor(() => reloaded.t.delivered.length === 1);
  });

  it('emits "command" after clear has run, so the listener sees no entries', async () => {
    const { t, audit } = setup();
    await audit.log('a');
    let seen: unknown[] | undefined;
    audit.on('command', async (cmd) => {
      if (cmd.type === 'clear') seen = await audit.getLogs();
    });
    t.pushCommand({ type: 'clear', id: 'c1' });
    await waitFor(() => seen !== undefined);
    expect(seen).toEqual([]);
  });

  it('emits "command" after setLevel has run, so the new level is already applied', async () => {
    const { t, audit } = setup();
    let loggedAtCommand: number | undefined;
    audit.on('command', async (cmd) => {
      if (cmd.type !== 'setLevel') return;
      await audit.log('d', null, 'debug');
      loggedAtCommand = (await audit.getLogs()).length;
    });
    t.pushCommand({ type: 'setLevel', payload: 'warn', id: 'c1' });
    await waitFor(() => loggedAtCommand !== undefined);
    expect(loggedAtCommand).toBe(0);
  });

  it('acks an invalid setLevel with ok:false and keeps the level', async () => {
    const { t, audit } = setup();
    t.pushCommand({ type: 'setLevel', payload: 'loud', id: 'c1' });
    await waitFor(() => t.acks.length === 1);
    expect(t.acks[0][1]).toEqual({ ok: false, error: 'setLevel: invalid level "loud"' });
    await audit.log('d', null, 'debug');
    expect(await audit.getLogs()).toHaveLength(1);
  });

  it('passes custom commands to listeners, acks them, and skips the ack without an id', async () => {
    const { t, audit } = setup();
    const seen: string[] = [];
    audit.on('command', (cmd) => seen.push(cmd.type));
    t.pushCommand({ type: 'toast', payload: 'hi', id: 'c1' });
    t.pushCommand({ type: 'toast' });
    await waitFor(() => seen.length === 2);
    await sleep(20);
    expect(t.acks).toEqual([['c1', { ok: true, error: undefined }]]);
  });
});
