using System.Text.Json;
using Microsoft.Extensions.Logging.Abstractions;
using Sar.Authorization.Identity;
using Sar.Messaging;

namespace Sar.Authorization.Tests;

public sealed class IdentityReadModelTests
{
    private static readonly Guid User = new("3f1c2b4a-5d6e-4f70-8a91-b2c3d4e5f601");

    [Theory]
    [InlineData(new string[0], "casual")] // FR-111 AC 1
    [InlineData(new[] { "firearm-licence" }, "casual")]
    [InlineData(new[] { "trained" }, "trained")] // AC 2
    [InlineData(new[] { "tl-qualified" }, "tl-qualified")] // AC 3: even without the Trained tag
    [InlineData(new[] { "trained", "tl-qualified" }, "tl-qualified")]
    public void Trust_level_is_derived_from_the_qualifications(string[] codes, string expected)
    {
        Assert.Equal(expected, TrustLevels.Derive(codes));
        Assert.Equal(expected, new UserAuthState(User, 1, "active", [], codes, "Dana").TrustLevel);
    }

    [Fact]
    public void A_tl_qualified_user_holds_the_trained_bundle()
    {
        Assert.Equal("trained", TrustLevels.BundleOf(TrustLevels.TlQualified));
        Assert.Equal("casual", TrustLevels.BundleOf(TrustLevels.Casual));
    }

    private static EventEnvelope Event(string type, long version, string status = "active", string[]? roles = null, string[]? qualifications = null, Guid? id = null, Guid? user = null) =>
        new()
        {
            Id = id ?? Guid.NewGuid(),
            Type = type,
            Source = "identity",
            Time = DateTimeOffset.UtcNow,
            IncidentId = Guid.Empty,
            Data = JsonSerializer.SerializeToElement(new
            {
                userId = user ?? User,
                version,
                status,
                globalRoles = roles ?? [],
                qualificationCodes = qualifications ?? [],
                trustLevel = "casual",
                displayName = "Dana Levi",
            }),
        };

    private static (IdentityEventApplier Handler, InMemoryIdentityStore Store) Create()
    {
        var store = new InMemoryIdentityStore();
        return (new IdentityEventApplier(store, NullLogger<IdentityEventApplier>.Instance), store);
    }

    [Fact]
    public async Task The_highest_version_wins_whatever_the_arrival_order()
    {
        var (handler, store) = Create();

        await handler.HandleAsync(Event("sar.identity.user-roles-changed.v1", 3, roles: ["c2-operator"]), default);
        await handler.HandleAsync(Event("sar.identity.user-provisioned.v1", 1), default);
        await handler.HandleAsync(Event("sar.identity.user-blocked.v1", 2, status: "blocked"), default);

        var state = await store.GetAsync(User, default);
        Assert.Equal(3, state!.Version);
        Assert.Equal(["c2-operator"], state.GlobalRoles);
        Assert.False(state.IsBlocked);
    }

    [Fact]
    public async Task A_duplicate_event_changes_nothing()
    {
        var (handler, store) = Create();
        var evt = Event("sar.identity.user-roles-changed.v1", 2, roles: ["c2-operator"]);

        await handler.HandleAsync(evt, default);
        await handler.HandleAsync(evt, default);

        Assert.Equal(2, (await store.GetAsync(User, default))!.Version);
    }

    [Fact]
    public async Task Replaying_the_stream_from_the_start_rebuilds_the_same_read_model()
    {
        var other = Guid.NewGuid();
        var stream = new List<EventEnvelope>
        {
            Event("sar.identity.user-provisioned.v1", 1),
            Event("sar.identity.user-roles-changed.v1", 2, roles: ["incident-commander"]),
            Event("sar.identity.user-qualifications-changed.v1", 3, roles: ["incident-commander"], qualifications: ["trained"]),
            Event("sar.identity.user-blocked.v1", 4, status: "blocked", roles: ["incident-commander"], qualifications: ["trained"]),
            Event("sar.identity.user-provisioned.v1", 1, user: other),
            Event("sar.identity.qualification-catalog-changed.v1", 1),
        };
        var (liveHandler, live) = Create();
        foreach (var evt in stream)
        {
            await liveHandler.HandleAsync(evt, default);
        }

        // A new service instance with an empty database replays everything, here also with a redelivered tail.
        var (replayHandler, replayed) = Create();
        foreach (var evt in stream.Concat(stream.TakeLast(3)))
        {
            await replayHandler.HandleAsync(evt, default);
        }

        foreach (var id in new[] { User, other })
        {
            var a = (await live.GetAsync(id, default))!;
            var b = (await replayed.GetAsync(id, default))!;
            Assert.Equal((a.Version, a.Status, a.DisplayName), (b.Version, b.Status, b.DisplayName));
            Assert.Equal(a.GlobalRoles, b.GlobalRoles);
            Assert.Equal(a.QualificationCodes, b.QualificationCodes);
        }

        var state = await replayed.GetAsync(User, default);
        Assert.True(state!.IsBlocked);
        Assert.Equal("trained", state.TrustLevel);
    }

    [Theory]
    [InlineData("Blocked")]
    [InlineData("suspended")]
    [InlineData("")]
    public async Task An_unknown_status_is_rejected_and_changes_nothing(string status)
    {
        var (handler, store) = Create();

        await Assert.ThrowsAsync<JsonException>(async () => await handler.HandleAsync(Event("sar.identity.user-roles-changed.v1", 1, status: status), default));
        Assert.Null(await store.GetAsync(User, default));
    }

    [Fact]
    public void A_state_that_is_not_active_counts_as_blocked()
    {
        Assert.True(new UserAuthState(User, 1, "suspended", [], [], "Dana").IsBlocked);
        Assert.False(new UserAuthState(User, 1, "active", [], [], "Dana").IsBlocked);
    }

    [Fact]
    public async Task A_malformed_event_throws_and_changes_nothing()
    {
        var (handler, store) = Create();
        var broken = Event("sar.identity.user-roles-changed.v1", 0);

        await Assert.ThrowsAsync<JsonException>(async () => await handler.HandleAsync(broken, default));
        Assert.Null(await store.GetAsync(User, default));
    }
}
