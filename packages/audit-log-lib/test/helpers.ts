import { vi } from 'vitest';
import { AuditLog } from '../src';
import type {
  AuditCommand,
  AuditCommandAck,
  AuditLogEntry,
  AuditLogOptions,
  RemoteTransport,
  TransportState,
} from '../src';

/** Shipper timings small enough that real-time tests stay fast. */
export const FAST = { flushIntervalMs: 50, retryBaseMs: 10, retryMaxMs: 40 };

let dbCounter = 0;
/** A fresh IndexedDB name per test, so tests never share stored entries. */
export const uniqueDb = (): string => `test-db-${Date.now()}-${++dbCounter}`;

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Polls `cond` until it is true; fails the test after `timeout` ms. */
export async function waitFor(
  cond: () => boolean | Promise<boolean>,
  timeout = 3000,
): Promise<void> {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await cond()) return;
    await sleep(15);
  }
  throw new Error('waitFor: condition not met in time');
}

const live: AuditLog[] = [];

/** Creates an AuditLog on its own DB (unless dbName is given) and destroys it after the test. */
export function createAudit(options: AuditLogOptions = {}): AuditLog {
  const audit = new AuditLog({ dbName: uniqueDb(), ...options });
  live.push(audit);
  return audit;
}

export async function destroyAll(): Promise<void> {
  await Promise.all(live.splice(0).map((a) => a.destroy()));
}

export interface FakeTransportOptions {
  /** Rejects batches larger than this, like a server message-size limit. */
  maxBatch?: number;
  /** The first N start() calls reject. */
  failStarts?: number;
  /** Delay inside send(), to make concurrent sends overlap. */
  sendDelayMs?: number;
}

/** In-memory RemoteTransport that records everything the library does with it. */
export function fakeTransport(opts: FakeTransportOptions = {}) {
  const t = {
    sent: [] as AuditLogEntry[][],
    starts: 0,
    acks: [] as Array<[string, AuditCommandAck]>,
    offline: false,
    pushCommand: (_cmd: AuditCommand) => {},
    setState: (_s: TransportState) => {},
    get delivered(): AuditLogEntry[] {
      return t.sent.flat();
    },
    async start() {
      t.starts++;
      if (t.starts <= (opts.failStarts ?? 0)) throw new Error('backend down');
    },
    async stop() {},
    async send(entries: AuditLogEntry[]) {
      if (opts.sendDelayMs) await sleep(opts.sendDelayMs);
      if (t.offline) throw new Error('offline');
      if (opts.maxBatch && entries.length > opts.maxBatch) {
        throw new Error('message too large');
      }
      t.sent.push(entries);
    },
    onCommand(handler: (cmd: AuditCommand) => void) {
      t.pushCommand = handler;
    },
    onStateChange(handler: (s: TransportState) => void) {
      t.setState = handler;
    },
    async ack(id: string, result: AuditCommandAck) {
      t.acks.push([id, result]);
    },
  };
  return t satisfies RemoteTransport;
}

/** Minimal Web Locks stand-in (happy-dom has none): exclusive locks with ifAvailable. */
export function installWebLocks(): void {
  const held = new Set<string>();
  const locks = {
    async request(
      name: string,
      options: { ifAvailable?: boolean },
      callback: (lock: { name: string } | null) => Promise<unknown>,
    ) {
      if (held.has(name) && options.ifAvailable) return callback(null);
      held.add(name);
      try {
        return await callback({ name });
      } finally {
        held.delete(name);
      }
    },
  };
  vi.stubGlobal('navigator', { ...navigator, locks });
}

/** Fake @microsoft/signalr HubConnection: records invokes and registered handlers. */
export function fakeHubConnection(failStarts = 0) {
  const c = {
    state: 'Disconnected',
    starts: 0,
    invokes: [] as unknown[][],
    handlers: {} as Record<string, Array<(...args: unknown[]) => void>>,
    reconnecting: [] as Array<() => void>,
    reconnected: [] as Array<() => void>,
    closed: [] as Array<() => void>,
    async start() {
      c.starts++;
      if (c.starts <= failStarts) throw new Error('hub down');
      c.state = 'Connected';
    },
    async stop() {
      c.state = 'Disconnected';
    },
    async invoke(method: string, ...args: unknown[]) {
      c.invokes.push([method, ...args]);
      return undefined;
    },
    on(method: string, handler: (...args: unknown[]) => void) {
      (c.handlers[method] ??= []).push(handler);
    },
    onreconnecting(h: () => void) {
      c.reconnecting.push(h);
    },
    onreconnected(h: () => void) {
      c.reconnected.push(h);
    },
    onclose(h: () => void) {
      c.closed.push(h);
    },
  };
  return c;
}
