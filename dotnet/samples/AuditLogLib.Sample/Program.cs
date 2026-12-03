using AuditLogLib.AspNetCore;
using AuditLogLib.Sample;

// Sample backend for the demo app (demo/, http://localhost:5173). No authentication, so commands go to
// every connected browser. In a real app: RequireAuthorization() on both maps, and commands per user.
var builder = WebApplication.CreateBuilder(args);

builder.Services.AddAuditLog();
builder.Services.AddSingleton<InMemoryAuditStore>();
builder.Services.AddScoped<IAuditLogSink, InMemoryAuditSink>();
builder.Services.AddSingleton<IAuditCommandAckHandler, InMemoryAckHandler>();

// SignalR from another origin needs credentials allowed, so the origin must be explicit.
builder.Services.AddCors(o => o.AddDefaultPolicy(p => p
    .WithOrigins("http://localhost:5173")
    .AllowAnyHeader()
    .AllowAnyMethod()
    .AllowCredentials()));

var app = builder.Build();

app.UseCors();

app.MapAuditLogHub();
app.MapAuditLogEndpoint();

// What arrived, newest first, plus the acks.
app.MapGet("/audit-logs", (InMemoryAuditStore store) =>
{
    var snapshot = store.Snapshot();
    return snapshot;
});

// e.g. POST /commands/pull, POST /commands/setLevel?payload=warn
app.MapPost("/commands/{type}", async (string type, string? payload, IAuditCommandSender commands) =>
{
    var command = new AuditCommand { Type = type, Payload = payload };
    var commandId = await commands.SendToAllAsync(command);
    return Results.Ok(new { commandId });
});

app.Run();
