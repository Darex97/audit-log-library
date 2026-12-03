using AuditLogLib.AspNetCore;

namespace AuditLogLib.Sample
{
    /// <summary>Keeps received entries and acks in memory; dedups on EntryId the way a unique index would.</summary>
    public class InMemoryAuditStore
    {
        private readonly Lock sync = new();
        private readonly List<string> seenEntryIds = [];
        private readonly List<object> entries = [];
        private readonly List<AuditCommandAck> acks = [];

        public void Add(AuditLogBatch batch)
        {
            lock (sync)
            {
                foreach (var entry in batch.Entries)
                {
                    // Entries without an id (library 2.0) can't be deduplicated, so they are always kept.
                    if (entry.EntryId is not null)
                    {
                        if (seenEntryIds.Contains(entry.EntryId))
                        {
                            continue;
                        }

                        seenEntryIds.Add(entry.EntryId);
                    }

                    entries.Add(new { entry, batch.UserId, batch.ConnectionId, batch.RemoteIp, batch.ReceivedAt, batch.Transport });
                }
            }
        }

        public void AddAck(AuditCommandAck ack)
        {
            lock (sync)
            {
                acks.Add(ack);
            }
        }

        /// <summary>Copies for the response, newest first.</summary>
        public object Snapshot()
        {
            lock (sync)
            {
                var newestEntries = Enumerable.Reverse(entries).ToList();
                var newestAcks = Enumerable.Reverse(acks).ToList();
                var snapshot = new { entries = newestEntries, acks = newestAcks };
                return snapshot;
            }
        }
    }
}
