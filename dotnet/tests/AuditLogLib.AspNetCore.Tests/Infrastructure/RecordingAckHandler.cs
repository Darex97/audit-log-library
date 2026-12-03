namespace AuditLogLib.AspNetCore.Tests
{
    /// <summary>Lazni ack handler: pamti ack-ove koje hub preda.</summary>
    public class RecordingAckHandler : IAuditCommandAckHandler
    {
        private readonly Lock sync = new();
        private readonly List<AuditCommandAck> acks = [];

        /// <summary>Kopija primljenih ack-ova, redom kako su stigli.</summary>
        public List<AuditCommandAck> Acks
        {
            get
            {
                lock (sync)
                {
                    var copy = acks.ToList();
                    return copy;
                }
            }
        }

        public Task OnAckAsync(AuditCommandAck ack, CancellationToken cancelToken = default)
        {
            lock (sync)
            {
                acks.Add(ack);
            }

            return Task.CompletedTask;
        }
    }
}
