# audit-log-lib

Audit logging for the browser. Entries are stored in IndexedDB and sent to your
backend in batches, with retries when the network is down. Sensitive fields can
be redacted before they are stored or sent, and the backend can send commands
back to the client over SignalR.

Features:

- IndexedDB storage, works without a backend
- Batched delivery with an offline queue and retry with backoff
- PII redaction (passwords, tokens, emails, card numbers, ...)
- Commands from backend to client (built-in SignalR transport)
- Optional capture of `console.*` and uncaught errors
- Export to JSON, Excel (.xlsx), or both in a ZIP

## Installation

```bash
npm install audit-log-lib
```

Optional peer dependencies:

```bash
# for SignalRTransport
npm install @microsoft/signalr

# for downloadLogs('excel' | 'both')
npm install exceljs
```

JSON export needs no extra packages. Excel export without `exceljs` installed
throws an error you can catch.

## Quick start

```typescript
import { AuditLog, setupGlobalLogging } from 'audit-log-lib';

const audit = new AuditLog();

// optional: also log console.* and uncaught errors
setupGlobalLogging(audit);

await audit.log('user.login', { userId: 123 });
await audit.log('payment.failed', { orderId: 456 }, 'error');
```

Entries are kept in IndexedDB until you add a backend.

## Sending logs to a backend

### SignalR (recommended)

The client uploads batches to your hub, and the hub can send commands back.

```typescript
import { AuditLog, SignalRTransport } from 'audit-log-lib';

const audit = new AuditLog({
  transport: new SignalRTransport({
    url: 'https://your-api.com/hubs/audit',
    accessTokenFactory: () => localStorage.getItem('token') ?? '',
  }),
  shipper: { batchSize: 50, flushIntervalMs: 5000 }, // optional
});

await audit.log('user.login', { userId: 123 });
```

On the server, the hub receives `UploadLogs` and can send `AuditCommand`:

```csharp
public class AuditHub : Hub
{
    public async Task UploadLogs(List<AuditLogEntry> entries)
    {
        // save entries
    }
}

// ask a client to send its logs now
await hub.Clients.User(userId).SendAsync("AuditCommand", new { type = "pull" });
```

### Plain HTTP

To send each entry yourself, use `onLog`:

```typescript
const audit = new AuditLog({
  onLog: async (entry) => {
    await fetch('https://your-api.com/api/logs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entry),
    });
  },
});
```

`onLog` sends one entry at a time with no batching or retry, and it is ignored
when a `transport` is set.

## Commands from the backend

These commands are handled by the library:

| Command | Effect |
|---|---|
| `pull` / `flush` | sends queued entries now |
| `clear` | deletes local entries |
| `pause` / `resume` | stops / restarts sending |
| `setLevel` (`payload: LogLevel`) | changes the minimum level |

Any other command type is passed to your handler:

```typescript
audit.on('command', (cmd) => {
  if (cmd.type === 'pull') showToast('Logs requested by the server');
  if (cmd.type === 'toast') showToast(String(cmd.payload));
});
```

## PII redaction

Redaction runs before an entry is stored or sent. It is off unless you pass
`redaction`:

```typescript
const audit = new AuditLog({
  redaction: {
    strategy: 'mask',          // 'mask' | 'remove' | 'hash'
    replacement: '[REDACTED]', // used by 'mask'
  },
});

await audit.log('user.signup', { email: 'ana@example.com', password: 'hunter2' });
// saved as { email: '[REDACTED]', password: '[REDACTED]' }
```

| Strategy | Result |
|---|---|
| `mask` | value replaced with `replacement` |
| `remove` | key removed |
| `hash` | value replaced with a deterministic hash, so entries can still be matched |

The default keys cover password, token, secret, apiKey, card, ssn and similar,
plus email and card number patterns. You can set your own:

```typescript
redaction: {
  keys: ['password', 'cardNumber', 'authToken'],
  patterns: [/\b\d{3}-\d{2}-\d{4}\b/g],
  strategy: 'hash',
}
```

## API

### `new AuditLog(options?)`

| Option | Type | Default | Description |
|---|---|---|---|
| `dbName` | `string` | `'audit-log-db'` | IndexedDB database name |
| `storeName` | `string` | `'logs'` | IndexedDB object store name |
| `maxDays` | `number` | `30` | Deletes older entries on startup and once a day |
| `maxEntries` | `number` | `undefined` | Entry limit; above it the oldest already sent entries are deleted, unsent ones are kept |
| `minLevel` | `LogLevel` | `'debug'` | Entries below this level are ignored |
| `redaction` | `RedactionOptions` | `undefined` | See [PII redaction](#pii-redaction) |
| `transport` | `RemoteTransport` | `undefined` | Backend connection, e.g. `SignalRTransport` |
| `shipper` | `ShipperOptions` | see below | Batching and retry settings |
| `getContext` | `() => object` | `undefined` | Added to every entry's `context` (userId, app version, ...) |
| `onLog` | `(entry) => void \| Promise` | `undefined` | Called for each entry; ignored when `transport` is set |

`ShipperOptions`: `batchSize` (50), `flushIntervalMs` (5000), `retryBaseMs` (2000), `retryMaxMs` (60000).

### Methods

```typescript
await audit.log(action, payload?, level?, context?); // level: 'debug' | 'info' | 'warn' | 'error'
await audit.flush();          // send queued entries now
await audit.getLogs();        // all stored entries, oldest first
await audit.downloadLogs('json' | 'excel' | 'both');
await audit.clearLogs();
audit.getSessionId();         // session id added to every entry
audit.destroy();              // stops timers and closes the transport
```

### Events

`audit.on(event, handler)` returns a function that removes the handler.

| Event | Payload | When |
|---|---|---|
| `command` | `AuditCommand` | the backend sends a command |
| `log` | `AuditLogEntry` | an entry is saved locally |
| `shipped` | `AuditLogEntry[]` | a batch is sent |
| `shipError` | `Error` | sending failed (it will be retried) |
| `state` | `TransportState` | connection state changes |

```typescript
const off = audit.on('shipped', (batch) => console.log('sent', batch.length));
off();
```

### `setupGlobalLogging(audit, options?)`

Logs `console.log/warn/error` calls and `window` errors. Returns a function that
turns it off.

```typescript
const stop = setupGlobalLogging(audit, { console: true, errors: true });
stop();
```

## Custom transports

To use something other than SignalR (SSE, WebSocket, fetch), implement
`RemoteTransport`:

```typescript
interface RemoteTransport {
  start(): Promise<void>;
  stop(): Promise<void>;
  send(entries: AuditLogEntry[]): Promise<void>; // must throw on failure so the batch is retried
  onCommand(handler: (cmd: AuditCommand) => void): void;
  onStateChange?(handler: (state: TransportState) => void): void;
}
```

## Types

```typescript
type LogLevel = 'debug' | 'info' | 'warn' | 'error';

interface AuditLogEntry {
  id?: number;
  action: string;
  payload?: unknown;
  timestamp: number;
  level: LogLevel;
  context?: Record<string, unknown>;
  sessionId?: string;
  synced?: 0 | 1;
}

interface AuditCommand {
  type: 'flush' | 'pull' | 'clear' | 'pause' | 'resume' | 'setLevel' | (string & {});
  payload?: unknown;
  id?: string;
}
```

## Upgrading from v1

`^1` installs are not upgraded automatically. To upgrade, run
`npm install audit-log-lib@2`. Changes:

- **IndexedDB is migrated on first run.** Existing entries get an `id` and are
  marked as sent, so they are not uploaded again.
- **`onStorageFull` is removed.** v1 deleted all entries when `maxEntries` was
  reached. v2 deletes only the oldest entries that were already sent.
- **`onLog` is ignored when a `transport` is set.** Without a transport it works
  as before, and the entry now includes `timestamp`.
- **`timestamp` and `level` are required in `AuditLogEntry`.** This matters
  only if you create entries yourself in TypeScript.

`log()`, `getLogs()`, `downloadLogs()`, `clearLogs()`, `destroy()` and
`setupGlobalLogging()` work the same as in v1.

## Browser support

Any browser with IndexedDB: Chrome, Firefox, Edge, Safari.

## Support

If you find this library useful, you can support it via
[PayPal](https://paypal.me/darex97).

## License

Apache 2.0, see [LICENSE](./LICENSE).

Dependencies: `file-saver` (MIT) and `jszip` (MIT option). The optional peer
dependencies `@microsoft/signalr` and `exceljs` are both MIT.
