using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace AuditLogLib.AspNetCore
{
    /// <summary>
    /// SignalR hub the browser's <c>SignalRTransport</c> talks to (docs/contract.md §2). Map it with
    /// <c>MapAuditLogHub</c>; add <c>RequireAuthorization()</c> there, not here, so anonymous apps work too.
    /// </summary>
    public class AuditHub(
        IAuditLogSink sink,
        IOptions<AuditLogOptions> options,
        IEnumerable<IAuditCommandAckHandler> ackHandlers,
        ILogger<AuditHub> logger) : Hub
    {
        /// <summary>Server → client method that carries commands.</summary>
        public const string CommandMethod = "AuditCommand";

        /// <summary>
        /// Receives one batch. Returning marks it delivered on the client; throwing makes the client retry it
        /// with half the size.
        /// </summary>
        public async Task UploadLogs(List<AuditLogEntry> entries)
        {
            // null comes only from another client; treated like an empty batch instead of a NullReferenceException.
            if (entries is null || entries.Count == 0)
            {
                return;
            }

            var maxBatchSize = options.Value.MaxBatchSize;
            if (entries.Count > maxBatchSize)
            {
                throw new HubException($"Batch of {entries.Count} entries is over the limit of {maxBatchSize}.");
            }

            var user = Context.User;
            var batch = new AuditLogBatch
            {
                Entries = entries,
                UserId = Context.UserIdentifier ?? AuditLogBatch.UserIdOf(user),
                User = user,
                ConnectionId = Context.ConnectionId,
                RemoteIp = Context.GetHttpContext()?.Connection.RemoteIpAddress?.ToString(),
                ReceivedAt = DateTimeOffset.UtcNow,
                Transport = "signalr",
            };

            await sink.WriteAsync(batch, Context.ConnectionAborted);
        }

        /// <summary>The client's reply to a command that had an id.</summary>
        public async Task AckCommand(string id, bool ok, string? error)
        {
            var ack = new AuditCommandAck
            {
                CommandId = id,
                Ok = ok,
                Error = error,
                UserId = Context.UserIdentifier ?? AuditLogBatch.UserIdOf(Context.User),
                ConnectionId = Context.ConnectionId,
            };

            logger.LogDebug("Audit command {CommandId} acked by {ConnectionId}: ok={Ok} {Error}", id, ack.ConnectionId, ok, error);

            foreach (var handler in ackHandlers)
            {
                await handler.OnAckAsync(ack, Context.ConnectionAborted);
            }
        }
    }
}
