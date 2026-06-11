import './App.css';
import { useEffect, useRef, useState } from 'react';
import {
  AuditLog,
  setupGlobalLogging,
  type AuditCommand,
  type AuditLogEntry,
  type TransportState,
} from 'audit-log-lib';
import { MockTransport } from './mockTransport';

// The mock "backend". Swap for `new SignalRTransport({ url })` to go live.
const transport = new MockTransport();

const audit = new AuditLog({
  maxDays: 7,
  maxEntries: 5000,
  minLevel: 'debug',
  // GDPR-friendly: redact secrets/PII before anything is stored or shipped.
  redaction: { strategy: 'mask' },
  // Attach who/where to every entry automatically.
  getContext: () => ({ app: 'demo', appVersion: '2.0.0' }),
  transport,
  shipper: { batchSize: 10, flushIntervalMs: 3000 },
});
setupGlobalLogging(audit);

type CommandLine = { at: number; text: string };

function App() {
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [received, setReceived] = useState<AuditLogEntry[]>([]);
  const [state, setState] = useState<TransportState>('disconnected');
  const [offline, setOffline] = useState(false);
  const [commands, setCommands] = useState<CommandLine[]>([]);
  const banner = useRef<HTMLDivElement>(null);

  const refresh = async () => setLogs(await audit.getLogs());

  useEffect(() => {
    refresh();

    // Connection state from the transport.
    const offState = audit.on('state', setState);

    // A batch reached the backend — refresh the "delivered" panel.
    const offShipped = audit.on('shipped', () => {
      setReceived([...transport.received]);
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
        <h1>AuditLog <span className="v">v2</span></h1>
        <div className={`conn conn--${state}`}>● {state}</div>
      </header>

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
            Simulate the backend firing a command. The UI listens via{' '}
            <code>audit.on('command', …)</code> and the library auto-reacts.
          </p>
          <div className="btns">
            <button onClick={() => transport.fireCommand({ type: 'pull' })}>
              “Send me your logs” (pull)
            </button>
            <button onClick={() => transport.fireCommand({ type: 'flush' })}>
              Flush now
            </button>
            <button onClick={() => transport.fireCommand({ type: 'clear' })}>
              Clear client logs
            </button>
            <button
              onClick={() => transport.fireCommand({ type: 'setLevel', payload: 'warn' })}
            >
              Set level → warn
            </button>
            <button
              className="ghost"
              onClick={() => transport.fireCommand({ type: 'toast', payload: 'Hi from backend!' })}
            >
              Custom command (toast)
            </button>
          </div>
          <label className="toggle">
            <input
              type="checkbox"
              checked={offline}
              onChange={(e) => {
                transport.offline = e.target.checked;
                setOffline(e.target.checked);
              }}
            />
            Simulate offline (logs queue &amp; retry with backoff)
          </label>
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
          <h2>Delivered to backend · {received.length}</h2>
          <p className="muted">What the mock backend has actually received (PII already redacted).</p>
          <LogList logs={received} />
        </div>
      </section>
    </div>
  );
}

function LogList({ logs }: { logs: AuditLogEntry[] }) {
  if (logs.length === 0) return <p className="muted">— empty —</p>;
  return (
    <ul className="logs">
      {logs.slice().reverse().slice(0, 40).map((log) => (
        <li key={log.id} className={`lvl lvl--${log.level}`}>
          <span className="tag">{log.level}</span>
          <span className="action">{log.action}</span>
          <span className="payload">{JSON.stringify(log.payload)}</span>
        </li>
      ))}
    </ul>
  );
}

function describe(cmd: AuditCommand): string {
  const extra = cmd.payload !== undefined ? ` (${JSON.stringify(cmd.payload)})` : '';
  return `${cmd.type}${extra}`;
}

function flash(el: HTMLDivElement | null, text: string) {
  if (!el) return;
  el.textContent = text;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 1800);
}

export default App;
