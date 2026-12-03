namespace AuditLogLib.AspNetCore
{
    /// <summary>
    /// Optional: register one to learn when browsers ack commands. No ack means unknown (the tab may have
    /// closed first), not failure.
    /// </summary>
    public interface IAuditCommandAckHandler
    {
        /// <summary>Called once per acking tab.</summary>
        Task OnAckAsync(AuditCommandAck ack, CancellationToken cancelToken = default);
    }
}
