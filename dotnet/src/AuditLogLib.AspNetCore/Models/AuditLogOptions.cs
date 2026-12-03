namespace AuditLogLib.AspNetCore
{
    /// <summary>Server settings, set through <c>AddAuditLog(o => ...)</c>.</summary>
    public class AuditLogOptions
    {
        /// <summary>
        /// Largest batch accepted, in entries (client default is 50). A larger batch is rejected and the
        /// client retries with half the size.
        /// </summary>
        public int MaxBatchSize { get; set; } = 200;

        /// <summary>
        /// SignalR message limit for the audit hub only, in bytes. SignalR's own default (32 KB) is too small
        /// for batches.
        /// </summary>
        public long MaxReceiveMessageSize { get; set; } = 1_048_576;
    }
}
