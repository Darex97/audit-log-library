import { describe, expect, it, vi } from 'vitest';
import { AuditLogStorage } from '../src/storage';
import { createAudit, FAST, fakeTransport, installWebLocks, sleep, uniqueDb, waitFor } from './helpers';

describe('delivery (shipper)', () => {
  // Connecting flushes the backlog once; let that pass so it doesn't take part in the test.
  const connected = async (t: ReturnType<typeof fakeTransport>) => {
    await waitFor(() => t.starts === 1);
    await sleep(20);
  };

  it('#1 sends entries logged within one interval as a single batch', async () => {
    const t = fakeTransport();
    const audit = createAudit({ transport: t, shipper: { flushIntervalMs: 300 } });
    await connected(t);
    await audit.log('a');
    await audit.log('b');
    await audit.log('c');
    await sleep(100);
    expect(t.sent).toHaveLength(0); // nothing goes out per log() call

    await waitFor(() => t.sent.length === 1);
    expect(t.sent[0].map((e) => e.action)).toEqual(['a', 'b', 'c']);
  });

  it('drains full batches back to back instead of waiting an interval each', async () => {
    const t = fakeTransport();
    const audit = createAudit({ transport: t, shipper: { batchSize: 2, flushIntervalMs: 200 } });
    await connected(t);
    for (let i = 0; i < 5; i++) await audit.log(`e${i}`);
    await waitFor(() => t.delivered.length === 5, 600);
    expect(t.sent.map((b) => b.length)).toEqual([2, 2, 1]);
  });

  it('marks delivered entries as synced and emits "shipped"', async () => {
    const t = fakeTransport();
    const audit = createAudit({ transport: t, shipper: FAST });
    const shipped: number[] = [];
    audit.on('shipped', (batch) => shipped.push(batch.length));
    await audit.log('a');
    await waitFor(() => shipped.length === 1);
    expect((await audit.getLogs())[0].synced).toBe(1);
  });

  it('keeps entries while offline and delivers them once back, emitting shipError', async () => {
    const t = fakeTransport();
    t.offline = true;
    const audit = createAudit({ transport: t, shipper: FAST });
    const errors: string[] = [];
    audit.on('shipError', (e) => errors.push(e.message));
    await audit.log('a');
    await audit.log('b');
    await waitFor(() => errors.length >= 2);
    expect(t.delivered).toHaveLength(0);

    t.offline = false;
    await waitFor(() => t.delivered.length === 2);
    expect((await audit.getLogs()).every((e) => e.synced === 1)).toBe(true);
  });

  it('#4 halves a batch the server keeps rejecting until everything gets through', async () => {
    const t = fakeTransport({ maxBatch: 3 });
    const audit = createAudit({ transport: t, shipper: { ...FAST, batchSize: 8, flushIntervalMs: 200 } });
    const logged: string[] = [];
    for (let i = 0; i < 8; i++) {
      await audit.log(`e${i}`);
      logged.push(`e${i}`);
    }
    await waitFor(() => t.delivered.length === 8);
    expect(t.sent.every((b) => b.length <= 3)).toBe(true);
    expect(t.delivered.map((e) => e.action).sort()).toEqual(logged.sort());
  });

  it('#5 two instances on the same store (two tabs) never send the same entry twice', async () => {
    installWebLocks();
    const dbName = uniqueDb();
    const t1 = fakeTransport({ sendDelayMs: 30 });
    const t2 = fakeTransport({ sendDelayMs: 30 });
    const tab1 = createAudit({ dbName, transport: t1, shipper: { flushIntervalMs: 60_000 } });
    const tab2 = createAudit({ dbName, transport: t2, shipper: { flushIntervalMs: 60_000 } });
    await connected(t1);
    await connected(t2);
    for (let i = 0; i < 10; i++) await tab1.log(`e${i}`);

    await Promise.all([tab1.flush(), tab2.flush(), tab1.flush(), tab2.flush()]);
    await tab2.flush(); // picks up whatever the skipped round left
    await tab1.flush();

    const ids = [...t1.delivered, ...t2.delivered].map((e) => e.entryId);
    expect(ids).toHaveLength(10);
    expect(new Set(ids).size).toBe(10);
  });

  it('flush() called while another flush is running resolves only after delivery', async () => {
    const t = fakeTransport({ sendDelayMs: 50 });
    const audit = createAudit({ transport: t, shipper: { flushIntervalMs: 60_000 } });
    await connected(t);
    await audit.log('a');
    const running = audit.flush();
    await audit.flush();
    expect(t.delivered).toHaveLength(1);
    await running;
  });

  it('a failed storage read emits shipError, retries, and then delivers', async () => {
    const spy = vi.spyOn(AuditLogStorage.prototype, 'getUnsynced').mockRejectedValueOnce(new Error('idb read failed'));
    try {
      const t = fakeTransport();
      const audit = createAudit({ transport: t, shipper: FAST });
      const errors: string[] = [];
      audit.on('shipError', (e) => errors.push(e.message));
      await audit.log('a');
      await audit.log('b');
      await waitFor(() => t.delivered.length === 2);
      expect(errors).toContain('idb read failed');
      expect(t.delivered.map((e) => e.action)).toEqual(['a', 'b']);
    } finally {
      spy.mockRestore();
    }
  });

  it('pause stops sending and resume sends the queue', async () => {
    const t = fakeTransport();
    const audit = createAudit({ transport: t, shipper: { flushIntervalMs: 60_000 } });
    await waitFor(() => t.starts === 1);
    t.pushCommand({ type: 'pause' });
    await audit.log('a');
    await audit.flush();
    expect(t.delivered).toHaveLength(0);

    t.pushCommand({ type: 'resume' });
    await waitFor(() => t.delivered.length === 1);
  });
});
