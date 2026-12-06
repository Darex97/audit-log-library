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

/** How many rows a log list shows; the rest stays in storage. */
const LIST_LIMIT = 40;

const STATE_HELP: Record<TransportState, string> = {
  connecting: 'Opening the connection to the backend.',
  connected: 'Connected: queued logs are sent every few seconds, and the backend can push commands.',
  reconnecting: 'Connection lost. Logs keep queuing locally and are sent once it is back.',
  disconnected: 'Not connected. Logs keep queuing locally; the library retries with backoff.',
};

type CommandLine = { at: number; text: string };

/** Sends a command "from the backend": the mock fires it locally, live mode asks the sample API.
 * Throws when the request fails or the API answers with a non-2xx status. */
async function sendCommand(cmd: AuditCommand): Promise<void> {
  if (mock) {
    mock.fireCommand(cmd);
    return;
  }
  // No payload (undefined or null) means no query: the API then sends a real null, not "null".
  const query = cmd.payload == null ? '' : `?payload=${encodeURIComponent(String(cmd.payload))}`;
  const res = await fetch(`${apiBase}/commands/${encodeURIComponent(cmd.type)}${query}`, { method: 'POST' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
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
    // Initial load. State is set in .then, not by calling refresh() here, which the
    // react-hooks/set-state-in-effect lint rule rejects.
    audit.getLogs().then(setLogs);
    loadReceived().catch(() => []).then(setReceived);

    // Connection state from the transport.
    const offState = audit.on('state', setState);

    // A batch reached the backend — refresh both panels (the local one shows "sent" now).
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

  // sendCommand throws on network or HTTP errors; catch it here so it does not become an unhandled rejection that the audit log would capture.
  const send = (cmd: AuditCommand) =>
    sendCommand(cmd).catch(() => flash(banner.current, 'Sample API is not reachable'));

  const queued = logs.filter((l) => !l.synced).length;
  const backendName = mock ? 'Simulated backend' : 'Sample API (ASP.NET Core)';

  return (
    <div className="wrap">
      <header>
        <div>
          <h1>AuditLog <span className="v">v2.1</span></h1>
          <p className="tagline">Audit log for the browser that ships to your backend.</p>
          <nav className="links">
            <a href="https://github.com/Darex97/audit-log-library">GitHub</a>
            <a href="https://www.npmjs.com/package/audit-log-lib">npm</a>
            <a href="https://www.nuget.org/packages/AuditLogLib.AspNetCore">NuGet</a>
          </nav>
        </div>
        <div className="status">
          <span
            className="badge"
            tabIndex={0}
            data-tip={
              mock
                ? 'The backend runs inside this page, so the demo needs no server.'
                : `Talking to the ASP.NET Core sample at ${apiBase}.`
            }
          >
            {mock ? 'Simulated backend' : `Live: ${apiBase}`}
          </span>
          <span className={`badge conn conn--${state}`} tabIndex={0} data-tip={STATE_HELP[state]}>
            ● {state}
          </span>
        </div>
      </header>

      {mock && (
        <p className="notice">
          This page runs with a <strong>simulated backend</strong> inside your browser, so it works
          without a server. In your app the library ships logs to your backend: an ASP.NET Core
          server with the <code>AuditLogLib.AspNetCore</code> package (shown below), or any server
          that implements the contract.
        </p>
      )}

      {/* ---- How it works: the numbers match the cards below ---- */}
      <ol className="flow">
        <li data-tip="Call audit.log(), or let console errors and uncaught errors be captured automatically.">
          <b>1</b> Your app logs
        </li>
        <li data-tip="Every entry is redacted, then saved in IndexedDB. It survives reloads and offline periods.">
          <b>2</b> Saved in the browser
        </li>
        <li data-tip="Queued entries leave in batches every few seconds. Failures retry with backoff.">
          <b>3</b> Sent in batches
        </li>
        <li data-tip="Your server stores the batch, with the user taken from the login, not from the browser.">
          <b>4</b> Your backend stores it
        </li>
        <li className="back" data-tip="Over SignalR the server can ask a browser to send now, clear, pause or change level.">
          <b>5</b> Backend sends commands back
        </li>
      </ol>

      <div ref={banner} className="banner" />

      <div className="zones">
        {/* ================= Browser side ================= */}
        <section className="zone zone--browser">
          <h2 className="zone-title">
            In the browser <span>your app + audit-log-lib</span>
          </h2>

          <div className="card">
            <h3>
              <b className="step">1</b> Log something
              <Info text="Each button calls audit.log() (or console.error) the way your app would." />
            </h3>
            <div className="btns">
              <button data-tip="audit.log('user.click', { button: 'submit' })" onClick={() => addLog('user.click', { button: 'submit' })}>
                Info event
              </button>
              <button data-tip="audit.log('api.slow', …, 'warn')" onClick={() => addLog('api.slow', { ms: 1900 }, 'warn')}>
                Warn event
              </button>
              <button data-tip="audit.log('payment.failed', …, 'error')" onClick={() => addLog('payment.failed', { orderId: 456 }, 'error')}>
                Error event
              </button>
              <button
                className="ghost"
                data-tip="Email, password and card are masked before the entry is stored or sent."
                onClick={() =>
                  addLog('user.signup', {
                    email: 'ana@example.com',
                    password: 'hunter2',
                    card: '4111 1111 1111 1111',
                  })
                }
              >
                Log with PII
              </button>
              <button
                className="ghost"
                data-tip="setupGlobalLogging() mirrors console.error into the audit log. The list shows it when the next batch is sent (every few seconds, not while the backend is unreachable) or on the next click. The same message repeated within 10 s is logged once."
                onClick={() => console.error('boom from console')}
              >
                console.error
              </button>
            </div>
          </div>

          <div className="card">
            <h3>
              <b className="step">2</b> Saved locally
              <span className="count">{logs.length}</span>
              <Info text="Entries in IndexedDB. 'queued' ones wait for the next batch; 'sent' ones reached the backend and are kept for 7 days." />
            </h3>
            <p className="muted">
              {queued > 0
                ? <><span className="pill pill--queued">{queued} queued</span> waiting for the next batch</>
                : 'Everything has been sent.'}
            </p>
            <LogList logs={logs} showStatus />
            <div className="actions">
              <button className="ghost small" onClick={async () => { await audit.clearLogs(); refresh(); }}>
                Clear
              </button>
              <button
                className="ghost small"
                data-tip="Legacy: export local entries as JSON + Excel in a zip."
                onClick={() => audit.downloadLogs('both')}
              >
                Download (zip)
              </button>
            </div>
          </div>

          <div className="card">
            <h3>
              <b className="step">5</b> Commands received
              <Info text="What the backend pushed to this browser. The library runs built-in ones itself, then every command reaches audit.on('command')." />
            </h3>
            {commands.length === 0 ? (
              <p className="muted empty">None yet. Send one from the server side.</p>
            ) : (
              <ul className="cmd">
                {commands.map((c, i) => (
                  <li key={i}>
                    <time>{new Date(c.at).toLocaleTimeString()}</time> {c.text}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        {/* ================= Server side ================= */}
        <section className="zone zone--server">
          <h2 className="zone-title">
            On the server <span>{mock ? 'simulated in this page' : apiBase}</span>
          </h2>

          <div className="card">
            <h3>
              <b className="step">5</b> Send a command
              <Info text={mock
                ? 'In your app the server sends these with IAuditCommandSender, for example PullAsync(userId).'
                : 'Asks the sample API to push the command to this browser over SignalR.'} />
            </h3>
            <div className="btns">
              <button data-tip="The browser sends its queued entries right away." onClick={() => send({ type: 'pull' })}>
                Send me your logs
              </button>
              <button data-tip="The browser deletes all local entries, including unsent ones." onClick={() => send({ type: 'clear' })}>
                Clear client logs
              </button>
              <button data-tip="Only warn and error are logged from now on. Kept across reloads." onClick={() => send({ type: 'setLevel', payload: 'warn' })}>
                Set level → warn
              </button>
              {/* The level is kept across reloads, so the demo needs a way back. */}
              <button data-tip="Back to the level the app configured (debug here)." onClick={() => send({ type: 'setLevel', payload: null })}>
                Reset level
              </button>
              <button
                className="ghost"
                data-tip="Not built in: the app handles it in audit.on('command')."
                onClick={() => send({ type: 'toast', payload: 'Hi from backend!' })}
              >
                Custom command
              </button>
            </div>
            {mock ? (
              <label className="toggle" data-tip="Every send fails, so entries stay queued and retry with growing delays.">
                <input
                  type="checkbox"
                  checked={offline}
                  onChange={(e) => {
                    mock.offline = e.target.checked;
                    setOffline(e.target.checked);
                  }}
                />
                <b className="step">3</b> Backend unreachable (watch entries queue and retry)
              </label>
            ) : (
              <p className="muted">
                <b className="step">3</b> Stop the sample API to see entries queue up and retry with backoff.
              </p>
            )}
          </div>

          <div className="card">
            <h3>
              <b className="step">4</b> Stored by the backend
              <span className="count">{received.length}</span>
              <Info text={mock
                ? 'What the simulated backend received. In your app this is your database, written by your IAuditLogSink.'
                : 'What the AuditLogLib.AspNetCore sample stored in memory.'} />
            </h3>
            <p className="muted">{backendName}. Personal data is already masked.</p>
            <LogList logs={received} />
          </div>

          <details className="card code">
            <summary>
              <h3>Your server code <span className="hint">show</span></h3>
            </summary>
            <p className="muted">
              The backend side with the <code>AuditLogLib.AspNetCore</code> NuGet package. Other
              stacks implement the same small contract: a SignalR hub or one POST endpoint.
            </p>
            <pre className="snippet"><code>{SERVER_SNIPPET}</code></pre>
          </details>
        </section>
      </div>
    </div>
  );
}

/** Small (i) with an explanation on hover or keyboard focus. */
function Info({ text }: { text: string }) {
  return <span className="info" tabIndex={0} data-tip={text} aria-label={text}>i</span>;
}

function LogList({ logs, showStatus = false }: { logs: AuditLogEntry[]; showStatus?: boolean }) {
  if (logs.length === 0) return <p className="muted empty">Nothing here yet.</p>;
  const shown = logs.slice().reverse().slice(0, LIST_LIMIT);
  return (
    <>
      <ul className="logs">
        {shown.map((log, i) => {
          const payload = JSON.stringify(log.payload);
          return (
            // Position is part of the key so a repeated id can never produce duplicate keys:
            // React's warning would be captured by setupGlobalLogging and re-render in a loop.
            <li key={`${log.entryId ?? log.id}-${i}`} className={`lvl lvl--${log.level}`}>
              <time>{new Date(log.timestamp).toLocaleTimeString()}</time>
              <span className="tag">{log.level}</span>
              <span className="action" title={log.action}>{log.action}</span>
              <span className="payload" title={payload}>{payload}</span>
              {showStatus && (
                <span className={`pill ${log.synced ? 'pill--sent' : 'pill--queued'}`}>
                  {log.synced ? 'sent' : 'queued'}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {logs.length > LIST_LIMIT && <p className="muted more">Showing the latest {LIST_LIMIT} of {logs.length}.</p>}
    </>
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
