using System.Text.Json;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Sar.Messaging;

namespace Sar.Testing;

/// <summary>Publishes <c>sar.identity.*</c> events to the <c>IDENTITY</c> stream the way <c>identity</c> does, for tests of the services that consume them (ICD-005 section 2).</summary>
public static class IdentityEventPublisher
{
    /// <summary>Publishes the full state of a user as <c>user-roles-changed</c> (or <c>user-blocked</c> and <c>user-unblocked</c> by status), creating the stream first.</summary>
    public static async Task PublishUserAsync(string natsUrl, Guid userId, long version, string status = "active", string[]? roles = null, string[]? qualifications = null, string? type = null)
    {
        await using var bus = new NatsEventBus(Options.Create(new MessagingOptions { Url = natsUrl }), NullLogger<NatsEventBus>.Instance);
        await bus.EnsureStreamsAsync([StreamDefinition.Identity]);
        var state = new
        {
            userId,
            version,
            status,
            globalRoles = roles ?? [],
            qualificationCodes = qualifications ?? [],
            trustLevel = "casual",
            displayName = "Test User",
        };
        await bus.PublishAsync(new EventEnvelope
        {
            Id = Guid.NewGuid(),
            Type = type ?? (status == "blocked" ? "sar.identity.user-blocked.v1" : "sar.identity.user-roles-changed.v1"),
            Source = "identity",
            Time = DateTimeOffset.UtcNow,
            Data = JsonSerializer.SerializeToElement(state, EventEnvelope.Json),
        });
    }
}
