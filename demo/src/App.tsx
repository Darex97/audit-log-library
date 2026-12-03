import './App.css';
import { useEffect, useRef, useState } from 'react';
import {
  AuditLog,
  SignalRTransport,
  setupGlobalLogging,
  type AuditCommand,
  type AuditLogEntry,
  type RemoteTransport,
  type TransportState,
} from 'audit-log-lib';
import { MockTransport } from './mockTransport';

// Two modes. By default the backend is simulated in the browser, so the demo runs as a static
// site. With VITE_AUDIT_HUB_URL set (see .env.example) it talks to the real ASP.NET Core sample
// in dotnet/samples, which uses the AuditLogLib.AspNetCore NuGet package.
const hubUrl: string | undefined = import.meta.env.VITE_AUDIT_HUB_URL || undefined;
const apiBase = hubUrl ? new URL(hubUrl).origin : '';
const mock = hubUrl ? null : new MockTransport();
const transport: RemoteTransport = mock ?? new SignalRTransport({ url: hubUrl! });

const audit = new AuditLog({
  maxDays: 7,
  maxEntries: 5000,
  minLevel: 'debug',
  // GDPR-friendly: redact secrets/PII before anything is stored or shipped.
  redaction: { strategy: 'mask' },
  // Attach who/where to every entry automatically.
  getContext: () => ({ app: 'demo', appVersion: '2.1.0' }),
  transport,
  shipper: { batchSize: 10, flushIntervalMs: 3000 },
});
setupGlobalLogging(audit);

// The server side of this demo, as it looks in a real app (from the NuGet package README).
const SERVER_SNIPPET = `// Program.cs (ASP.NET Core)
builder.Services.AddAuditLog();
builder.Services.AddScoped<IAuditLogSink, MyAuditLogSink>();

app.MapAuditLogHub("/hubs/audit").RequireAuthorization();

// MyAuditLogSink.cs: store the batch in your database
public class MyAuditLogSink(AppDbContext db) : IAuditLogSink
{
    public async Task WriteAsync(AuditLogBatch batch, CancellationToken cancelToken = default)
    {
        foreach (var entry in batch.Entries)
            db.AuditLogs.Add(new AuditLogRow { EntryId = entry.EntryId, UserId = batch.UserId,
                Action = entry.Action, Payload = entry.Payload?.GetRawText() });
        await db.SaveChangesAsync(cancelToken);
    }
}

// Push a command to a user's browsers
await commands.PullAsync(userId);`;

type CommandLine = { at: number; text: string };

/** Sends a command "from the backend": the mock fires it locally, live mode asks the sample API. */
async function sendCommand(cmd: AuditCommand): Promise<void> {
  if (mock) {
    mock.fireCommand(cmd);
    return;
  }
  // No payload (undefined or null) means no query: the API then sends a real null, not "null".
  const query = cmd.payload == null ? '' : `?payload=${encodeURIComponent(String(cmd.payload))}`;
  await fetch(`${apiBase}/commands/${encodeURIComponent(cmd.type)}${query}`, { method: 'POST' });
}

/** What the backend has stored: the mock's memory, or the sample API's in-memory store. */
async function loadReceived(): Promise<AuditLogEntry[]> {
  if (mock) return [...mock.received];
  const res = await fetch(`${apiBase}/audit-logs`);
  const body: { entries: { entry: AuditLogEntry }[] } = await res.json();
  // The API returns newest first; the list below expects oldest first.
  return body.entries.map((e) => e.entry).reverse();
}

function App() {
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [received, setReceived] = useState<AuditLogEntry[]>([]);
  const [state, setState] = useState<TransportState>('disconnected');
  const [offline, setOffline] = useState(false);
  const [commands, setCommands] = useState<CommandLine[]>([]);
  const banner = useRef<HTMLDivElement>(null);

  const refresh = async () => setLogs(await audit.getLogs());
  const refreshReceived = async () => setReceived(await loadReceived().catch(() => []));

  useEffect(() => {
    refresh();
    refreshReceived();

    // Connection state from the transport.
    const offState = audit.on('state', setState);

    // A batch reached the backend — refresh the "delivered" panel.
    const offShipped = audit.on('shipped', () => {
      refreshReceived();
      refresh();
    });

    // THE KEY FEATURE: backend pushes a command, the UI reacts to it here.
    const offCommand = audit.on('command', (cmd: AuditCommand) => {
      setCommands((prev) =>
        [{ at: Date.now(), text: describe(cmd) }, ...prev].slice(0, 8),
      );
      flash(banner.current, `Backend sent: ${cmd.type}`);
      refresh();
    });

    return () => {
      offState();
      offShipped();
      offCommand();
    };
  }, []);

  const addLog = async (
    action: string,
    payload: unknown,
    level: AuditLogEntry['level'] = 'info',
  ) => {
    await audit.log(action, payload, level);
    await refresh();
  };

  return (
    <div className="wrap">
      <header>
        <h1>AuditLog <span className="v">v2.1</span></h1>
        <div className="mode">
          {mock ? 'Simulated backend' : `Live: ${apiBase}`}
        </div>
        <div className={`conn conn--${state}`}>● {state}</div>
      </header>

      {mock && (
        <p className="notice">
          This page runs with a <strong>simulated backend</strong> inside your browser, so it works
          without a server. In your app the library ships logs to your backend: an ASP.NET Core
          server with the <code>AuditLogLib.AspNetCore</code> package (shown below), or any server
          that implements the contract.
        </p>
      )}

      <div ref={banner} className="banner" />

      <section className="grid">
        {/* ---- Left: produce logs ---- */}
        <div className="card">
          <h2>1 · Produce logs</h2>
          <p className="muted">Each log is stored locally, then batched to the backend.</p>
          <div className="btns">
            <button onClick={() => addLog('user.click', { button: 'submit' })}>
              Info event
            </button>
            <button onClick={() => addLog('api.slow', { ms: 1900 }, 'warn')}>
              Warn event
            </button>
            <button onClick={() => addLog('payment.failed', { orderId: 456 }, 'error')}>
              Error event
            </button>
            <button
              className="ghost"
              onClick={() =>
                addLog('user.signup', {
                  email: 'ana@example.com',
                  password: 'hunter2',
                  card: '4111 1111 1111 1111',
                })
              }
            >
              Log with PII (watch redaction)
            </button>
            <button className="ghost" onClick={() => console.error('boom from console')}>
              console.error (auto-captured)
            </button>
          </div>
        </div>

        {/* ---- Right: backend pushes commands ---- */}
        <div className="card">
          <h2>2 · Backend → UI push</h2>
          <p className="muted">
            {mock ? 'Simulate the backend firing a command.' : 'Ask the sample API to send a command.'}{' '}
            The UI listens via <code>audit.on('command', …)</code> and the library auto-reacts.
          </p>
          <div className="btns">
            <button onClick={() => sendCommand({ type: 'pull' })}>
              “Send me your logs” (pull)
            </button>
            <button onClick={() => sendCommand({ type: 'flush' })}>
              Flush now
            </button>
            <button onClick={() => sendCommand({ type: 'clear' })}>
              Clear client logs
            </button>
            <button onClick={() => sendCommand({ type: 'setLevel', payload: 'warn' })}>
              Set level → warn
            </button>
            {/* The level is kept across reloads, so the demo needs a way back. */}
            <button onClick={() => sendCommand({ type: 'setLevel', payload: null })}>
              Reset level
            </button>
            <button
              className="ghost"
              onClick={() => sendCommand({ type: 'toast', payload: 'Hi from backend!' })}
            >
              Custom command (toast)
            </button>
          </div>
          {mock ? (
            <label className="toggle">
              <input
                type="checkbox"
                checked={offline}
                onChange={(e) => {
                  mock.offline = e.target.checked;
                  setOffline(e.target.checked);
                }}
              />
              Simulate offline (logs queue &amp; retry with backoff)
            </label>
          ) : (
            <p className="muted">Stop the sample API to see logs queue up and retry with backoff.</p>
          )}
        </div>
      </section>

      {commands.length > 0 && (
        <section className="card">
          <h2>Commands received from backend</h2>
          <ul className="cmd">
            {commands.map((c, i) => (
              <li key={i}>
                <time>{new Date(c.at).toLocaleTimeString()}</time> {c.text}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="grid">
        <div className="card">
          <h2>Local logs · {logs.length}</h2>
          <div className="actions">
            <button onClick={() => audit.downloadLogs('both')}>Download (zip)</button>
            <button className="ghost" onClick={async () => { await audit.clearLogs(); refresh(); }}>
              Clear
            </button>
          </div>
          <LogList logs={logs} />
        </div>

        <div className="card">
          <h2>{mock ? 'Simulated backend' : 'Sample API (ASP.NET Core)'} · {received.length}</h2>
          <p className="muted">
            {mock
              ? 'What the simulated backend received (PII already redacted). In your app, this is your server.'
              : 'What the AuditLogLib.AspNetCore sample stored (PII already redacted).'}
          </p>
          <LogList logs={received} />
        </div>
      </section>

      <section className="card">
        <h2>Your server</h2>
        <p className="muted">
          The backend side with the <code>AuditLogLib.AspNetCore</code> NuGet package. Other stacks
          implement the same small contract (a SignalR hub or one POST endpoint).
        </p>
        <pre className="snippet"><code>{SERVER_SNIPPET}</code></pre>
      </section>
    </div>
  );
}

function LogList({ logs }: { logs: AuditLogEntry[] }) {
  if (logs.length === 0) return <p className="muted">— empty —</p>;
  return (
    <ul className="logs">
      {logs.slice().reverse().slice(0, 40).map((log, i) => (
        // Entries from the server have no local id, so fall back to entryId.
        <li key={log.id ?? log.entryId ?? i} className={`lvl lvl--${log.level}`}>
          <span className="tag">{log.level}</span>
          <span className="action">{log.action}</span>
          <span className="payload">{JSON.stringify(log.payload)}</span>
        </li>
      ))}
    </ul>
  );
}

function describe(cmd: AuditCommand): string {
  const extra = cmd.payload !== undefined && cmd.payload !== null ? ` (${JSON.stringify(cmd.payload)})` : '';
  return `${cmd.type}${extra}`;
}

function flash(el: HTMLDivElement | null, text: string) {
  if (!el) return;
  el.textContent = text;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 1800);
}

export default App;
