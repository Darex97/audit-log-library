using AuditLogLib.AspNetCore;

namespace AuditLogLib.Sample
{
    /// <summary>Sample sink: puts batches into <see cref="InMemoryAuditStore"/> instead of a database.</summary>
    public class InMemoryAuditSink(
        InMemoryAuditStore store,
        ILogger<InMemoryAuditSink> logger) : IAuditLogSink
    {
        public Task WriteAsync(AuditLogBatch batch, CancellationToken cancelToken = default)
        {
            store.Add(batch);
            logger.LogInformation("Received {Count} entries over {Transport}", batch.Entries.Count, batch.Transport);
            return Task.CompletedTask;
        }
    }
}
