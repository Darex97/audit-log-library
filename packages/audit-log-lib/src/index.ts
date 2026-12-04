import { Emitter } from './emitter';
import { deliverViaCallback, Shipper } from './shipper';
import { AuditLogStorage } from './storage';
import { compileRedaction, redact } from './redact';
import { downloadLogs } from './utils';
import { LEVEL_SEVERITY, SCHEMA_VERSION } from './types';
import type {
  AuditCommand,
  AuditEvents,
  AuditLogEntry,
  AuditLogOptions,
  DownloadFormat,
  LogLevel,
  LogQuery,
  RemoteTransport,
} from './types';

export { setupGlobalLogging } from './logging';
export type { GlobalLoggingOptions } from './logging';
export { SignalRTransport } from './transport/signalr';
export type { SignalRTransportOptions } from './transport/signalr';
export { HttpTransport } from './transport/http';
export type { HttpTransportOptions } from './transport/http';
export { SCHEMA_VERSION } from './types';
// Exported so apps can extend the defaults: `keys` / `patterns` replace them.
export { DEFAULT_REDACT_KEYS, DEFAULT_REDACT_PATTERNS } from './redact';
export type {
  AuditCommand,
  AuditCommandAck,
  AuditEvents,
  AuditLogEntry,
  AuditLogOptions,
  DownloadFormat,
  LogLevel,
  LogQuery,
  RedactionOptions,
  RedactStrategy,
  RemoteTransport,
  ShipperOptions,
  TransportState,
} from './types';

const DAY_MS = 24 * 60 * 60 * 1000;

export class AuditLog {
  private storage: AuditLogStorage;
  private emitter = new Emitter<AuditEvents>();
  private redaction = compileRedaction(undefined);
  private maxDays: number;
  private maxEntries?: number;
  private minSeverity: number;
  /** `minLevel` from options; what `setLevel` with a null payload reverts to. */
  private defaultSeverity: number;
  private levelKey: string;
  /** localStorage key of the backend's `pause`, kept across reloads like the level. */
  private pausedKey: string;
  private onHidden?: () => void;
  private sessionId = generateId();
  private getContext?: () => Record<string, unknown>;
  private onLog?: (entry: AuditLogEntry) => void | Promise<void>;
  private transport?: RemoteTransport;
  private shipper?: Shipper;
  private pruneTimer: ReturnType<typeof setInterval>;
  private connectTimer?: ReturnType<typeof setTimeout>;
  private destroyed = false;
  private connecting = false;
  private writesSinceTrim = 0;

  constructor(options?: AuditLogOptions) {
    this.storage = new AuditLogStorage(options);
    this.maxDays = options?.maxDays ?? 30;
    this.maxEntries = options?.maxEntries;
    this.defaultSeverity = LEVEL_SEVERITY[options?.minLevel ?? 'debug'];
    // A level the backend set with `setLevel` survives reloads.
    this.levelKey = `${this.storage.lockName}:minLevel`;
    this.pausedKey = `${this.storage.lockName}:paused`;
    const savedLevel = readSetting(this.levelKey);
    this.minSeverity = isLogLevel(savedLevel)
      ? LEVEL_SEVERITY[savedLevel]
      : this.defaultSeverity;
    this.redaction = compileRedaction(options?.redaction);
    this.getContext = options?.getContext;
    this.onLog = options?.onLog;
    this.transport = options?.transport;

    // Prune on startup (the old version only pruned after 24h), then daily.
    void this.maintenance();
    this.pruneTimer = setInterval(() => void this.maintenance(), DAY_MS);
    // Under Node (SSR, tests) don't let the daily prune keep the process alive.
    (this.pruneTimer as unknown as { unref?: () => void }).unref?.();

    if (this.transport) {
      this.transport.onCommand((cmd) => void this.handleCommand(cmd));
      this.transport.onStateChange?.((state) => {
        this.emitter.emit('state', state);
        // Send what queued up while offline instead of waiting out the shipper's
        // backoff, which may have grown to a minute by now.
        if (state === 'connected') void this.shipper?.flush();
        // SignalR gives up after its own reconnect attempts (~42s) and closes;
        // reopen it with our backoff. destroy() sets `destroyed` before stop(),
        // so the 'disconnected' that stop() reports does not trigger this.
        if (state === 'disconnected') void this.connect(0);
      });
      this.shipper = new Shipper(
        this.storage,
        this.transport,
        this.emitter,
        options?.shipper,
      );
      // A pause from the backend survives reloads, until it sends `resume`.
      if (readSetting(this.pausedKey) !== null) this.shipper.pause();
      // The shipper runs regardless of the connection: while the transport is
      // down its sends fail and back off, and entries wait safely in IndexedDB.
      this.shipper.start();
      void this.connect(0);

      // Best effort: when the tab is hidden (switching away, closing, mobile
      // backgrounding) send the queue now instead of waiting for the next visit.
      // 'hidden' is the last event browsers reliably fire before unloading.
      if (typeof document !== 'undefined') {
        this.onHidden = () => {
          if (document.visibilityState === 'hidden') void this.shipper?.flush();
        };
        document.addEventListener('visibilitychange', this.onHidden);
      }
    }
  }

  /**
   * Opens the transport, retrying with exponential backoff (2s → 60s) when the
   * backend is unreachable, so a backend that is down at page load doesn't
   * leave the whole session without delivery. Also reopens a transport that
   * closed for good. Stops once destroy() is called. `connecting` keeps a
   * second loop from starting while one is already retrying.
   */
  private async connect(attempt: number): Promise<void> {
    if (this.destroyed || !this.transport) return;
    if (attempt === 0) {
      if (this.connecting) return;
      this.connecting = true;
    }
    try {
      await this.transport.start();
      this.connecting = false;
      // Same as on 'connected', for transports that don't report state.
      void this.shipper?.flush();
    } catch (err) {
      this.emitter.emit('shipError', toError(err));
      if (this.destroyed) return;
      const delay = Math.min(2000 * 2 ** attempt, 60000);
      this.connectTimer = setTimeout(() => void this.connect(attempt + 1), delay);
    }
  }

  /** Subscribe to library events. Returns an unsubscribe function. */
  on<K extends keyof AuditEvents>(
    event: K,
    handler: (payload: AuditEvents[K]) => void,
  ): () => void {
    return this.emitter.on(event, handler);
  }

  /** The id auto-attached to every entry so the backend can correlate a session. */
  getSessionId(): string {
    return this.sessionId;
  }

  async log(
    action: string,
    payload?: unknown,
    level: LogLevel = 'info',
    context?: Record<string, unknown>,
  ): Promise<void> {
    if (LEVEL_SEVERITY[level] < this.minSeverity) return;

    const mergedContext = {
      ...this.getContext?.(),
      ...context,
    };

    const entry: AuditLogEntry = {
      entryId: generateId(),
      action,
      payload: redact(payload, this.redaction),
      level,
      timestamp: Date.now(),
      sessionId: this.sessionId,
      schemaVersion: SCHEMA_VERSION,
      context: redact(mergedContext, this.redaction) as Record<string, unknown>,
      synced: 0,
    };

    const stored = await this.storage.add(entry);
    this.emitter.emit('log', stored);

    // Bound storage during a long session: maintenance() only runs daily, so a
    // chatty app could otherwise grow IndexedDB unchecked until the next prune.
    this.maybeTrim();

    // Transport path: nothing to do here — the shipper's timer picks the entry up
    // on its next tick, so entries go out in batches instead of one send per log.
    // Fallback path: fire the one-off onLog sink immediately.
    if (!this.transport && this.onLog) {
      await deliverViaCallback(stored, this.onLog, this.storage);
    }
  }

  /** Periodically enforce `maxEntries` without doing a count() on every log. */
  private maybeTrim(): void {
    if (this.maxEntries === undefined) return;
    const threshold = Math.max(1, Math.min(200, Math.floor(this.maxEntries / 5)));
    if (++this.writesSinceTrim < threshold) return;
    this.writesSinceTrim = 0;
    void this.storage
      .trimToMax(this.maxEntries)
      .catch((err) => this.emitter.emit('shipError', toError(err)));
  }

  /** Force an immediate delivery of any buffered (un-synced) entries. */
  async flush(): Promise<void> {
    await this.shipper?.flush();
  }

  /** Stored entries, oldest first, optionally filtered (see LogQuery). */
  async getLogs(query?: LogQuery): Promise<AuditLogEntry[]> {
    const minSeverity = query?.minLevel ? LEVEL_SEVERITY[query.minLevel] : 0;
    const logs = (await this.storage.getAll())
      .filter(
        (e) =>
          LEVEL_SEVERITY[e.level] >= minSeverity &&
          (query?.action === undefined || e.action === query.action) &&
          (query?.from === undefined || e.timestamp >= query.from) &&
          (query?.to === undefined || e.timestamp <= query.to),
      )
      .sort((a, b) => a.timestamp - b.timestamp);
    return query?.limit !== undefined ? logs.slice(-query.limit) : logs;
  }

  /**
   * Downloads the locally stored entries as JSON, Excel or both in a ZIP.
   * Legacy: kept for support/debugging and still fixed, but gets no new
   * features. Audit data is meant to live on the backend.
   */
  async downloadLogs(format: DownloadFormat = 'json'): Promise<void> {
    await downloadLogs(await this.getLogs(), format);
  }

  async clearLogs(): Promise<void> {
    await this.storage.clearAll();
  }

  /**
   * Sends what is still queued (one last attempt; anything unsent stays in
   * IndexedDB for the next instance), then stops timers, closes the transport
   * and the IndexedDB connection. Awaiting it is optional.
   */
  async destroy(): Promise<void> {
    if (this.destroyed) return;
    this.destroyed = true;
    clearTimeout(this.connectTimer);
    clearInterval(this.pruneTimer);
    if (this.onHidden) document.removeEventListener('visibilitychange', this.onHidden);
    try {
      // drain(), not flush(): a timer flush may be mid-send, and the DB must not
      // close under it; drain waits for it, then sends what arrived meanwhile.
      await this.shipper?.drain();
    } finally {
      this.shipper?.stop();
      this.emitter.clear();
      await Promise.allSettled([this.transport?.stop(), this.storage.close()]);
    }
  }

  /** Age-based pruning + max-entries trimming. Never drops un-synced entries. */
  private async maintenance(): Promise<void> {
    try {
      await this.storage.deleteOlderThan(Date.now() - this.maxDays * DAY_MS);
      if (this.maxEntries !== undefined) {
        await this.storage.trimToMax(this.maxEntries);
      }
    } catch (err) {
      this.emitter.emit('shipError', toError(err));
    }
  }

  /**
   * Runs a backend-pushed command, then emits it for UI listeners and, when
   * the command has an `id`, acks it. For custom types the ack only means
   * "received" — what the UI does with them is up to the app.
   */
  private async handleCommand(cmd: AuditCommand): Promise<void> {
    let error: string | undefined;
    try {
      await this.runCommand(cmd);
    } catch (err) {
      error = toError(err).message;
    }
    // After running it, so a listener that re-reads the logs or the level sees the result
    // (an emit before `clear` finished showed the old entries).
    this.emitter.emit('command', cmd);
    if (cmd.id && this.transport?.ack) {
      await this.transport
        .ack(cmd.id, { ok: error === undefined, error })
        .catch((err) => this.emitter.emit('shipError', toError(err)));
    }
  }

  private async runCommand(cmd: AuditCommand): Promise<void> {
    switch (cmd.type) {
      case 'flush':
      case 'pull':
        await this.flush();
        break;
      case 'clear':
        await this.clearLogs();
        break;
      case 'pause':
        // Saved so a reload doesn't start sending again; `resume` removes it.
        this.shipper?.pause();
        writeSetting(this.pausedKey, '1');
        break;
      case 'resume':
        writeSetting(this.pausedKey, null);
        this.shipper?.resume();
        break;
      case 'setLevel':
        // A level is saved so it survives reloads; null reverts to `minLevel`.
        if (isLogLevel(cmd.payload)) {
          this.minSeverity = LEVEL_SEVERITY[cmd.payload];
          writeSetting(this.levelKey, cmd.payload);
        } else if (cmd.payload === null) {
          this.minSeverity = this.defaultSeverity;
          writeSetting(this.levelKey, null);
        } else {
          throw new Error(`setLevel: invalid level ${JSON.stringify(cmd.payload)}`);
        }
        break;
      // Unknown command types are still emitted by handleCommand for the UI to handle.
    }
  }
}

/** localStorage read that tolerates SSR and storage blocked by privacy settings. */
function readSetting(key: string): string | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** localStorage write (null removes); failures are ignored — the level just won't persist. */
function writeSetting(key: string, value: string | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // ignore
  }
}

/** UUID for session and entry ids; the fallback covers non-secure (http) pages. */
function generateId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}-${Math.random().toString(36).slice(2, 10)}`;
}

function isLogLevel(value: unknown): value is LogLevel {
  return (
    value === 'debug' || value === 'info' || value === 'warn' || value === 'error'
  );
}

function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}
