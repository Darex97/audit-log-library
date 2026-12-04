export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

/**
 * Shape version stamped on every entry. Bump it only together with the server
 * package when a field changes meaning or is removed (adding one is fine).
 */
export const SCHEMA_VERSION = 1;

/** Numeric severity used for level filtering (higher = more severe). */
export const LEVEL_SEVERITY: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export interface AuditLogEntry {
  /** Auto-incrementing IndexedDB key. Present once stored. */
  id?: number;
  /**
   * Globally unique id (UUID) set when the entry is created. `id` repeats across
   * browsers, so the backend dedupes on this (a retry after a lost ack resends
   * the same entry). Missing only on entries written by v2.0.
   */
  entryId?: string;
  /** Short identifier for what happened, e.g. "user.login". */
  action: string;
  /** Arbitrary data related to the action (redaction is applied to this). */
  payload?: unknown;
  /** Epoch millis. Always set by the library when the entry is created. */
  timestamp: number;
  level: LogLevel;
  /** Optional extra context (url, userId, ...). Redaction is applied to this too. */
  context?: Record<string, unknown>;
  /** Per-instance session id, auto-attached so the backend can correlate. */
  sessionId?: string;
  /**
   * Version of this entry shape (SCHEMA_VERSION), so the backend can accept old
   * and new clients side by side. Missing on entries written before v2.1.
   */
  schemaVersion?: number;
  /** 0 = not yet sent to backend, 1 = acknowledged. Used by the shipper. */
  synced?: 0 | 1;
}

export type ReadableLogEntry = Omit<AuditLogEntry, 'timestamp'> & {
  timestamp: string;
};

export type DownloadFormat = 'json' | 'excel' | 'both';

/** Replacement strategy for a redacted value. */
export type RedactStrategy = 'mask' | 'remove' | 'hash';

export interface RedactionOptions {
  /** Object keys whose values get redacted (case-insensitive). */
  keys?: string[];
  /** Regex patterns matched against string values anywhere in the tree. */
  patterns?: RegExp[];
  /** How to replace a matched value. Default: 'mask'. */
  strategy?: RedactStrategy;
  /** Replacement token for the 'mask'/'remove' strategies. Default: '[REDACTED]'. */
  replacement?: string;
}

export interface ShipperOptions {
  /** Max entries sent per network batch. Default: 50. Shrinks temporarily after a failed send. */
  batchSize?: number;
  /** How often the buffer is flushed, in ms. Default: 5000. */
  flushIntervalMs?: number;
  /** Base delay for exponential backoff after a failed send, in ms. Default: 2000. */
  retryBaseMs?: number;
  /** Cap on the backoff delay, in ms. Default: 60000. */
  retryMaxMs?: number;
}

/**
 * A command pushed from the backend (via the transport) down to the browser.
 * `flush` / `pull` (send the queue now), `clear` (wipe local logs), `pause` /
 * `resume` (shipper; a pause is kept across reloads until `resume`) and `setLevel` (payload: a LogLevel, or null to revert to
 * `minLevel`) are handled by the library automatically; any type can also be
 * observed by the UI via `audit.on('command', ...)`.
 */
export interface AuditCommand {
  type: 'flush' | 'pull' | 'clear' | 'pause' | 'resume' | 'setLevel' | (string & {});
  payload?: unknown;
  /** When set, the client acks the command (RemoteTransport.ack) once it ran. */
  id?: string;
}

/** Result the client reports back for a command that carried an `id`. */
export interface AuditCommandAck {
  /** False when running a built-in command threw (e.g. IndexedDB failed on `clear`, or `setLevel` got an invalid level). */
  ok: boolean;
  error?: string;
}

/** Filter for AuditLog.getLogs(). All fields are optional and combined with AND. */
export interface LogQuery {
  /** Only entries at this level or above. */
  minLevel?: LogLevel;
  /** Only entries with exactly this action. */
  action?: string;
  /** Epoch millis, inclusive. */
  from?: number;
  /** Epoch millis, inclusive. */
  to?: number;
  /** Only the newest N matches (still returned oldest first). */
  limit?: number;
}

export type TransportState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting';

/**
 * Pluggable backend channel. The built-in SignalRTransport (two-way) and
 * HttpTransport (send only) implement this, but anything (SSE, WebSocket) can
 * be supplied instead.
 */
export interface RemoteTransport {
  /** Open the connection. */
  start(): Promise<void>;
  /** Close the connection. */
  stop(): Promise<void>;
  /** Send a batch of logs. MUST throw/reject on failure so the shipper retries. */
  send(entries: AuditLogEntry[]): Promise<void>;
  /** Register the handler invoked when the backend pushes a command. */
  onCommand(handler: (cmd: AuditCommand) => void): void;
  /** Optional: observe connection-state transitions. */
  onStateChange?(handler: (state: TransportState) => void): void;
  /** Optional: report back that a command with an `id` was handled. */
  ack?(commandId: string, result: AuditCommandAck): Promise<void>;
}

/** Map of event name -> payload, used by the typed emitter. */
export interface AuditEvents {
  /** Every command pushed from the backend, emitted after a built-in one has run (even if it failed). */
  command: AuditCommand;
  /** A single log entry was just written locally. */
  log: AuditLogEntry;
  /** A batch was successfully delivered to the backend. */
  shipped: AuditLogEntry[];
  /** A send attempt failed (will be retried). */
  shipError: Error;
  /** Transport connection state changed. */
  state: TransportState;
}

export interface AuditLogOptions {
  dbName?: string;
  storeName?: string;
  /** Prune synced entries older than this many days; unsent ones are kept. Default: 30. */
  maxDays?: number;
  /** Hard cap on stored entries; oldest synced ones are trimmed past it. */
  maxEntries?: number;
  /**
   * Minimum level to record. Entries below it are dropped. Default: 'debug'.
   * A level the backend set with the `setLevel` command (saved in localStorage)
   * takes precedence on later loads; `setLevel` with null reverts to this value.
   */
  minLevel?: LogLevel;
  /** Redact sensitive data from payload/context before it is stored or sent. */
  redaction?: RedactionOptions;
  /**
   * Backend channel (SignalRTransport or HttpTransport). When set, logs are
   * batched and shipped automatically, and `onLog` is not called. Backend
   * commands (including `setLevel`) arrive only if the transport is two-way.
   */
  transport?: RemoteTransport;
  /** Batching/retry tuning for the shipper. */
  shipper?: ShipperOptions;
  /**
   * Injected on every entry's context at log time — handy for userId, tenant,
   * app version, etc. Called synchronously per log.
   */
  getContext?: () => Record<string, unknown>;
  /**
   * Low-level escape hatch: called after every entry is stored. Prefer
   * `transport` for backend delivery; this stays for custom one-off sinks.
   */
  onLog?: (entry: AuditLogEntry) => void | Promise<void>;
}
