namespace AuditLogLib.AspNetCore
{
    /// <summary>
    /// Stores received batches; the one interface an app implements. Registered as scoped, so a DbContext
    /// can be injected. Throw only for real failures (database down): the client then keeps the batch and
    /// retries. Entries you don't want, drop silently. Use a unique index on <see cref="AuditLogEntry.EntryId"/>,
    /// because a retry after a lost acknowledgement sends the same entries again.
    /// </summary>
    public interface IAuditLogSink
    {
        /// <summary>Stores one batch.</summary>
        Task WriteAsync(AuditLogBatch batch, CancellationToken cancelToken = default);
    }
}
