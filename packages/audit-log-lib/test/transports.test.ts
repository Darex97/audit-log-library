import { describe, expect, it, vi } from 'vitest';
import { HttpTransport, SignalRTransport } from '../src';
import type { AuditCommand, AuditLogEntry, TransportState } from '../src';
import { fakeHubConnection } from './helpers';

const entries = (n: number, payload: unknown = null): AuditLogEntry[] =>
  Array.from({ length: n }, (_, i) => ({
    action: `e${i}`,
    level: 'info',
    timestamp: 1,
    payload,
  }));

describe('HttpTransport', () => {
  const mockFetch = (status = 200) => {
    const fetchMock = vi.fn(
      async (_url: string, _init: RequestInit) => new Response(null, { status, statusText: 'X' }),
    );
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  };
  const lastInit = (f: ReturnType<typeof mockFetch>) =>
    f.mock.calls.at(-1)![1] as unknown as RequestInit & { headers: Record<string, string> };

  it('POSTs the batch as a JSON array with auth and custom headers', async () => {
    const f = mockFetch();
    const t = new HttpTransport({
      url: '/api/audit-logs',
      accessTokenFactory: async () => 'tok',
      headers: { 'X-Tenant': 'acme' },
    });
    await t.send(entries(2));
    expect(f).toHaveBeenCalledWith('/api/audit-logs', expect.anything());
    const init = lastInit(f);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toHaveLength(2);
    expect(init.headers).toMatchObject({
      'Content-Type': 'application/json',
      'X-Tenant': 'acme',
      Authorization: 'Bearer tok',
    });
    expect(init.credentials).toBe('same-origin');
  });

  it('omits Authorization when there is no token', async () => {
    const f = mockFetch();
    await new HttpTransport({ url: '/x', accessTokenFactory: () => '' }).send(entries(1));
    expect(lastInit(f).headers.Authorization).toBeUndefined();
  });

  it('throws on a non-2xx response so the shipper retries', async () => {
    mockFetch(503);
    await expect(new HttpTransport({ url: '/x' }).send(entries(1))).rejects.toThrow('HTTP 503');
  });

  it('uses keepalive only below 60 KB, counted in bytes', async () => {
    const f = mockFetch();
    const t = new HttpTransport({ url: '/x' });
    await t.send(entries(1, 'a'.repeat(1000)));
    expect(lastInit(f).keepalive).toBe(true);
    // 35k chars but ~70 KB in UTF-8: a char count would wrongly allow keepalive.
    await t.send(entries(1, 'š'.repeat(35_000)));
    expect(lastInit(f).keepalive).toBe(false);
  });
});

describe('SignalRTransport', () => {
  const setup = (failStarts = 0) => {
    const conn = fakeHubConnection(failStarts);
    // The fake implements just the slice of HubConnection the transport uses.
    const t = new SignalRTransport({ connection: conn as never });
    const commands: AuditCommand[] = [];
    const states: TransportState[] = [];
    t.onCommand((c) => commands.push(c));
    t.onStateChange((s) => states.push(s));
    return { conn, t, commands, states };
  };

  it('requires a url or a connection', async () => {
    await expect(new SignalRTransport({}).start()).rejects.toThrow('requires either `url` or `connection`');
  });

  it('uploads with UploadLogs once connected and refuses before that', async () => {
    const { conn, t } = setup();
    await expect(t.send(entries(1))).rejects.toThrow('not started');
    await t.start();
    await t.send(entries(2));
    expect(conn.invokes[0][0]).toBe('UploadLogs');
    expect(conn.invokes[0][1]).toHaveLength(2);

    conn.state = 'Disconnected';
    await expect(t.send(entries(1))).rejects.toThrow('not connected');
  });

  it('registers its handlers once even when start() is retried', async () => {
    const { conn, t } = setup(2);
    await expect(t.start()).rejects.toThrow();
    await expect(t.start()).rejects.toThrow();
    await t.start();
    expect(conn.handlers.AuditCommand).toHaveLength(1);
    expect(conn.closed).toHaveLength(1);
  });

  it('normalizes commands: objects pass, strings become {type}, junk is ignored', async () => {
    const { conn, t, commands } = setup();
    await t.start();
    const push = conn.handlers.AuditCommand[0];
    push({ type: 'setLevel', payload: 'warn', id: 'c1' });
    push('pull');
    push(42);
    push({ notAType: true });
    expect(commands).toEqual([{ type: 'setLevel', payload: 'warn', id: 'c1' }, { type: 'pull' }]);
  });

  it('acks with AckCommand(id, ok, error|null) and drops the ack when disconnected', async () => {
    const { conn, t } = setup();
    await t.start();
    await t.ack('c1', { ok: true });
    await t.ack('c2', { ok: false, error: 'bad' });
    expect(conn.invokes).toEqual([
      ['AckCommand', 'c1', true, null],
      ['AckCommand', 'c2', false, 'bad'],
    ]);
    conn.state = 'Disconnected';
    await t.ack('c3', { ok: true });
    expect(conn.invokes).toHaveLength(2);
  });

  it('reports connection states', async () => {
    const { conn, t, states } = setup();
    await t.start();
    conn.reconnecting[0]();
    conn.reconnected[0]();
    conn.closed[0]();
    expect(states).toEqual(['connecting', 'connected', 'reconnecting', 'connected', 'disconnected']);
  });

  it('honours custom hub method names', async () => {
    const conn = fakeHubConnection();
    const t = new SignalRTransport({
      connection: conn as never,
      uploadMethod: 'Up',
      commandMethod: 'Cmd',
      ackMethod: 'Ack',
    });
    await t.start();
    await t.send(entries(1));
    await t.ack('c1', { ok: true });
    expect(Object.keys(conn.handlers)).toEqual(['Cmd']);
    expect(conn.invokes.map((i) => i[0])).toEqual(['Up', 'Ack']);
  });
});
