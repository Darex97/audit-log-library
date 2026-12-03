namespace AuditLogLib.AspNetCore.Tests
{
    /// <summary>Lazni sink: pamti svaki batch koji server preda, umesto upisa u bazu.</summary>
    public class RecordingAuditLogSink : IAuditLogSink
    {
        private readonly Lock sync = new();
        private readonly List<AuditLogBatch> batches = [];

        /// <summary>Kopija primljenih batch-eva, redom kako su stigli.</summary>
        public List<AuditLogBatch> Batches
        {
            get
            {
                lock (sync)
                {
                    var copy = batches.ToList();
                    return copy;
                }
            }
        }

        public Task WriteAsync(AuditLogBatch batch, CancellationToken cancelToken = default)
        {
            lock (sync)
            {
                batches.Add(batch);
            }

            return Task.CompletedTask;
        }
    }
}
