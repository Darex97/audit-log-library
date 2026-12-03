using Microsoft.AspNetCore.SignalR;

namespace AuditLogLib.AspNetCore
{
    /// <summary>Default <see cref="IAuditCommandSender"/> over the hub context.</summary>
    internal class AuditCommandSender(IHubContext<AuditHub> hub) : IAuditCommandSender
    {
        public async Task<string> SendToUserAsync(string userId, AuditCommand command, CancellationToken cancelToken = default)
        {
            var withId = WithId(command);
            await hub.Clients.User(userId).SendAsync(AuditHub.CommandMethod, withId, cancelToken);
            return withId.Id!;
        }

        public async Task<string> SendToConnectionAsync(string connectionId, AuditCommand command, CancellationToken cancelToken = default)
        {
            var withId = WithId(command);
            await hub.Clients.Client(connectionId).SendAsync(AuditHub.CommandMethod, withId, cancelToken);
            return withId.Id!;
        }

        public async Task<string> SendToAllAsync(AuditCommand command, CancellationToken cancelToken = default)
        {
            var withId = WithId(command);
            await hub.Clients.All.SendAsync(AuditHub.CommandMethod, withId, cancelToken);
            return withId.Id!;
        }

        // The client acks only commands that have an id, so every command gets one. A copy, so the
        // caller's object isn't changed.
        private static AuditCommand WithId(AuditCommand command)
        {
            var withId = new AuditCommand
            {
                Type = command.Type,
                Payload = command.Payload,
                Id = command.Id ?? Guid.NewGuid().ToString(),
            };
            return withId;
        }
    }
}
