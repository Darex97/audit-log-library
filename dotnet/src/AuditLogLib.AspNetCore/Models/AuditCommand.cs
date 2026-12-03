using System.Text.Json.Serialization;

namespace AuditLogLib.AspNetCore
{
    /// <summary>
    /// A command for connected browsers (docs/contract.md §4). Built-in types are in <see cref="AuditCommandTypes"/>;
    /// any other type reaches the app's <c>audit.on('command')</c> handlers.
    /// </summary>
    public class AuditCommand
    {
        /// <summary>Command type, e.g. <c>pull</c>.</summary>
        [JsonPropertyName("type")]
        public string Type { get; set; } = string.Empty;

        /// <summary>Command data, e.g. the level for <c>setLevel</c>.</summary>
        [JsonPropertyName("payload")]
        public object? Payload { get; set; }

        /// <summary>Correlates acks; <see cref="IAuditCommandSender"/> fills it in when null.</summary>
        [JsonPropertyName("id")]
        public string? Id { get; set; }
    }
}
