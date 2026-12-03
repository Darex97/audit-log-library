using System.Text.Json;
using System.Text.Json.Serialization;

namespace AuditLogLib.AspNetCore
{
    /// <summary>
    /// One entry as the browser library sends it (docs/contract.md §1). Property names are pinned
    /// with <see cref="JsonPropertyNameAttribute"/> so the app's own JSON settings can't break the contract.
    /// Everything here comes from the browser and is untrusted; server facts are on <see cref="AuditLogBatch"/>.
    /// The client's local <c>id</c> and <c>synced</c> are left unmapped on purpose (the contract says to ignore them).
    /// </summary>
    public class AuditLogEntry
    {
        /// <summary>Client-generated UUID, the dedup key. Null for entries queued by library 2.0.</summary>
        [JsonPropertyName("entryId")]
        public string? EntryId { get; set; }

        /// <summary>What happened, e.g. <c>user.login</c>.</summary>
        [JsonPropertyName("action")]
        public string? Action { get; set; }

        /// <summary>
        /// <c>debug</c>, <c>info</c>, <c>warn</c> or <c>error</c>. Kept as a string, not an enum, so an
        /// unexpected value doesn't fail the whole batch (the contract says accept, don't reject).
        /// </summary>
        [JsonPropertyName("level")]
        public string? Level { get; set; }

        /// <summary>Unix epoch milliseconds from the client clock.</summary>
        [JsonPropertyName("timestamp")]
        public long Timestamp { get; set; }

        /// <summary>Action data, already redacted on the client. Any JSON.</summary>
        [JsonPropertyName("payload")]
        public JsonElement? Payload { get; set; }

        /// <summary>Extra client fields (url, app version…). Never use for identity or authorization.</summary>
        [JsonPropertyName("context")]
        public JsonElement? Context { get; set; }

        /// <summary>Id of one page load, for grouping.</summary>
        [JsonPropertyName("sessionId")]
        public string? SessionId { get; set; }

        /// <summary>Shape version; null means before version 1.</summary>
        [JsonPropertyName("schemaVersion")]
        public int? SchemaVersion { get; set; }

        /// <summary><see cref="Timestamp"/> as a date (client clock).</summary>
        [JsonIgnore]
        public DateTimeOffset CreatedAt
        {
            get
            {
                var createdAt = DateTimeOffset.FromUnixTimeMilliseconds(Timestamp);
                return createdAt;
            }
        }
    }
}
