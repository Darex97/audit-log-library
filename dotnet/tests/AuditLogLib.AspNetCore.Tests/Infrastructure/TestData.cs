namespace AuditLogLib.AspNetCore.Tests
{
    /// <summary>Zajednicki helperi za podatke; pune se kako testovi traze.</summary>
    public static class TestData
    {
        /// <summary>Fiksno vreme unosa (2025-12-03 14:00 UTC), da test ne zavisi od sata.</summary>
        public const long Timestamp = 1764770400000;

        /// <summary>Unos kakav salje browser; popunjeno samo ono sto ugovor trazi.</summary>
        public static AuditLogEntry Entry(string action, string? entryId = null)
        {
            var entry = new AuditLogEntry
            {
                EntryId = entryId,
                Action = action,
                Level = "info",
                Timestamp = Timestamp,
                SchemaVersion = 1,
            };
            return entry;
        }

        /// <summary>Batch od count unosa (action e0, e1, …, entryId id-0, id-1, …), za testove limita.</summary>
        public static List<AuditLogEntry> Entries(int count)
        {
            var entries = new List<AuditLogEntry>();
            foreach (var index in Enumerable.Range(0, count))
            {
                entries.Add(Entry($"e{index}", $"id-{index}"));
            }

            return entries;
        }
    }
}
