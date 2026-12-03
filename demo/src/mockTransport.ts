import type {
  AuditCommand,
  AuditLogEntry,
  RemoteTransport,
  TransportState,
} from 'audit-log-lib';

/**
 * Stand-in for the real backend so the demo runs with no server.
 *
 * It behaves exactly like SignalRTransport from the library's point of view:
 *  - `send()` "uploads" a batch (here we just collect it + can simulate failure)
 *  - the backend can push a command at any time via `fireCommand()`, which is
 *    what the library's `audit.on('command', ...)` listeners receive.
 *
 * To talk to a real hub instead, run the ASP.NET Core sample (dotnet/samples) and set
 * VITE_AUDIT_HUB_URL (see .env.example); App.tsx then uses:
 *
 *   import { SignalRTransport } from 'audit-log-lib';
 *   const transport = new SignalRTransport({ url: 'http://localhost:5295/hubs/audit' });
 */
export class MockTransport implements RemoteTransport {
  private commandHandler: ((cmd: AuditCommand) => void) | null = null;
  private stateHandler: ((state: TransportState) => void) | null = null;

  /** Everything the "backend" has received, for display in the demo. */
  received: AuditLogEntry[] = [];
  /** When true, the next send() rejects — to demo the offline retry queue. */
  offline = false;

  private onReceive?: (entries: AuditLogEntry[]) => void;

  constructor(onReceive?: (entries: AuditLogEntry[]) => void) {
    this.onReceive = onReceive;
  }

  async start(): Promise<void> {
    this.stateHandler?.('connecting');
    await delay(300);
    this.stateHandler?.('connected');
  }

  async stop(): Promise<void> {
    this.stateHandler?.('disconnected');
  }

  async send(entries: AuditLogEntry[]): Promise<void> {
    await delay(150);
    if (this.offline) {
      throw new Error('backend unreachable (simulated)');
    }
    this.received.push(...entries);
    this.onReceive?.(entries);
  }

  onCommand(handler: (cmd: AuditCommand) => void): void {
    this.commandHandler = handler;
  }

  onStateChange(handler: (state: TransportState) => void): void {
    this.stateHandler = handler;
  }

  /** Simulates the backend pushing a command down to the browser. */
  fireCommand(cmd: AuditCommand): void {
    this.commandHandler?.(cmd);
  }
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
