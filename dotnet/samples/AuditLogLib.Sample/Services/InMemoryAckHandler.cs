using AuditLogLib.AspNetCore;

namespace AuditLogLib.Sample
{
    /// <summary>Sample ack handler: keeps acks so GET /audit-logs can show them.</summary>
    public class InMemoryAckHandler(InMemoryAuditStore store) : IAuditCommandAckHandler
    {
        public Task OnAckAsync(AuditCommandAck ack, CancellationToken cancelToken = default)
        {
            store.AddAck(ack);
            return Task.CompletedTask;
        }
    }
}
