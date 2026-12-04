import type {
  AuditCommand,
  AuditCommandAck,
  AuditLogEntry,
  RemoteTransport,
  TransportState,
} from '../types';

/**
 * `@microsoft/signalr` is an optional peer dependency. We type only the slice
 * we use and import it dynamically so the core bundle stays free of it for
 * users who bring their own transport.
 */
interface HubConnection {
  start(): Promise<void>;
  stop(): Promise<void>;
  invoke(methodName: string, ...args: unknown[]): Promise<unknown>;
  on(methodName: string, handler: (...args: unknown[]) => void): void;
  onreconnecting(handler: () => void): void;
  onreconnected(handler: () => void): void;
  onclose(handler: () => void): void;
  state: string;
}

export interface SignalRTransportOptions {
  /** Hub URL, e.g. "https://localhost:5001/hubs/audit". Ignored if `connection` is given. */
  url?: string;
  /**
   * Bring your own configured HubConnection instead of `url`. Its logging stays as you set it;
   * a connection built from `url` logs nothing to the console.
   */
  connection?: HubConnection;
  /** Returns a bearer token for the connection. */
  accessTokenFactory?: () => string | Promise<string>;
  /** Hub method the client invokes to upload a batch. Default: 'UploadLogs'. */
  uploadMethod?: string;
  /** Hub method the server calls to push a command. Default: 'AuditCommand'. */
  commandMethod?: string;
  /** Hub method the client invokes to ack a command: (id, ok, error). Default: 'AckCommand'. */
  ackMethod?: string;
  /** Enable SignalR automatic reconnect. Default: true. */
  automaticReconnect?: boolean;
}

/**
 * Two-way SignalR channel: uploads log batches to the backend and receives
 * commands the backend pushes (the "backend fires an event the UI listens to"
 * piece), acking those that carry an `id`. Lazy-loads `@microsoft/signalr` on `start()`.
 */
export class SignalRTransport implements RemoteTransport {
  private connection: HubConnection | null = null;
  /** The connection whose handlers are already registered. */
  private wired: HubConnection | null = null;
  private commandHandler: ((cmd: AuditCommand) => void) | null = null;
  private stateHandler: ((state: TransportState) => void) | null = null;
  private readonly uploadMethod: string;
  private readonly commandMethod: string;
  private readonly ackMethod: string;

  constructor(private options: SignalRTransportOptions) {
    this.uploadMethod = options.uploadMethod ?? 'UploadLogs';
    this.commandMethod = options.commandMethod ?? 'AuditCommand';
    this.ackMethod = options.ackMethod ?? 'AckCommand';
  }

  async start(): Promise<void> {
    this.setState('connecting');
    const connection = this.options.connection ?? (await this.build());
    this.connection = connection;

    // start() is retried after a failed attempt; a user-supplied connection is
    // the same object every time, so wire it only once or every command would
    // be delivered once per retry.
    if (this.wired !== connection) {
      this.wired = connection;
      connection.on(this.commandMethod, (raw: unknown) => {
        const cmd = normalizeCommand(raw);
        if (cmd) this.commandHandler?.(cmd);
      });
      connection.onreconnecting(() => this.setState('reconnecting'));
      connection.onreconnected(() => this.setState('connected'));
      connection.onclose(() => this.setState('disconnected'));
    }

    await connection.start();
    this.setState('connected');
  }

  async stop(): Promise<void> {
    await this.connection?.stop();
    this.connection = null;
    this.setState('disconnected');
  }

  async send(entries: AuditLogEntry[]): Promise<void> {
    if (!this.connection) throw new Error('SignalR connection not started');
    if (this.connection.state !== 'Connected') {
      throw new Error(`SignalR not connected (state: ${this.connection.state})`);
    }
    await this.connection.invoke(this.uploadMethod, entries);
  }

  async ack(commandId: string, result: AuditCommandAck): Promise<void> {
    // The command came over this connection; if it is gone, the ack is dropped
    // silently (no retry).
    if (this.connection?.state !== 'Connected') return;
    await this.connection.invoke(this.ackMethod, commandId, result.ok, result.error ?? null);
  }

  onCommand(handler: (cmd: AuditCommand) => void): void {
    this.commandHandler = handler;
  }

  onStateChange(handler: (state: TransportState) => void): void {
    this.stateHandler = handler;
  }

  private setState(state: TransportState): void {
    this.stateHandler?.(state);
  }

  private async build(): Promise<HubConnection> {
    if (!this.options.url) {
      throw new Error('SignalRTransport requires either `url` or `connection`');
    }
    let signalR: typeof import('@microsoft/signalr');
    try {
      signalR = await import('@microsoft/signalr');
    } catch {
      throw new Error(
        'SignalRTransport requires the "@microsoft/signalr" package. Install it: npm i @microsoft/signalr',
      );
    }
    // No SignalR console output: with setupGlobalLogging every reconnect attempt would land in
    // the audit log as errors. State and failures still come through 'state' and 'shipError'.
    // The setting belongs to this builder only; the app's own SignalR connections keep theirs.
    let builder = new signalR.HubConnectionBuilder()
      .withUrl(this.options.url, {
        accessTokenFactory: this.options.accessTokenFactory,
      })
      .configureLogging(signalR.LogLevel.None);
    if (this.options.automaticReconnect !== false) {
      builder = builder.withAutomaticReconnect();
    }
    return builder.build() as unknown as HubConnection;
  }
}

/** Accepts either a structured command object or a bare string command type. */
function normalizeCommand(raw: unknown): AuditCommand | null {
  if (typeof raw === 'string') return { type: raw };
  if (raw && typeof raw === 'object' && 'type' in raw) {
    return raw as AuditCommand;
  }
  return null;
}
