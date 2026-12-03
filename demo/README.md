# audit-log-lib demo

React app that shows the library working: local storage, batching, redaction, offline retry and
commands pushed from the backend.

```bash
npm install
npm run dev --prefix demo   # from the repo root
```

## Two modes

**Simulated backend (default).** `src/mockTransport.ts` plays the server inside the browser, so the
demo runs as a static site with no server. This is the mode to publish.

**Real backend.** Runs against the ASP.NET Core sample, which uses the `AuditLogLib.AspNetCore`
NuGet package:

1. Start the sample: `dotnet run --project dotnet/samples/AuditLogLib.Sample --launch-profile http`
   (listens on `http://localhost:5295`, allows CORS from `http://localhost:5173`).
2. Copy `demo/.env.example` to `demo/.env.local`.
3. Restart `npm run dev`. The header shows `Live: http://localhost:5295`.

In this mode the command buttons ask the sample API to push the command over SignalR
(`POST /commands/{type}`), and the right panel shows what the server stored (`GET /audit-logs`).
Stop the sample to see entries queue up locally and retry with backoff.
