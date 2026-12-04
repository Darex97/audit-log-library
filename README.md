# audit-log-library

Audit logging from the browser to your backend. The browser library records what users do, keeps it
in IndexedDB while the network is down and sends it to your server in batches, with sensitive fields
redacted. The ASP.NET Core package receives and stores the entries and can send commands back to
connected browsers.

**[Live demo](https://audit-log-lib-demo.pages.dev)**: runs in your browser with a simulated backend.

## Packages

| Package | For | |
|---|---|---|
| [`audit-log-lib`](packages/audit-log-lib) | browser, TypeScript, any framework | [![npm](https://img.shields.io/npm/v/audit-log-lib.svg)](https://www.npmjs.com/package/audit-log-lib) |
| [`AuditLogLib.AspNetCore`](dotnet/src/AuditLogLib.AspNetCore) | ASP.NET Core (.NET 10) | [![NuGet](https://img.shields.io/nuget/v/AuditLogLib.AspNetCore.svg)](https://www.nuget.org/packages/AuditLogLib.AspNetCore) |

Both packages have the same version and follow the same [contract](docs/contract.md). For another
backend stack, implement the contract: one SignalR hub method or one HTTP endpoint.

## How it works

1. Your app calls `audit.log()`; the entry is redacted and saved in IndexedDB.
2. Entries go to the server in batches over SignalR or HTTP; failed batches are retried with backoff.
3. The server stores each batch, deduplicating by `EntryId`.
4. Over SignalR the server can send commands back: send now, clear, pause, change the log level.

## Repository

| Folder | Contents |
|---|---|
| `packages/audit-log-lib` | the npm package |
| `dotnet/src` | the NuGet package |
| `dotnet/samples` | a small ASP.NET Core API that uses the NuGet package |
| `demo` | the React demo, with a simulated backend or against the sample API |
| `docs` | the client–server contract and project notes |

Run the demo locally:

```bash
npm install
npm run dev --prefix demo
```

To run it against the real ASP.NET Core sample, see [demo/README.md](demo/README.md).

## License

Apache-2.0, see [LICENSE](LICENSE).
