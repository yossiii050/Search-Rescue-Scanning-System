using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Time.Testing;
using Sar.Identity.Application;

namespace Sar.Identity.Application.Tests;

public sealed class SecurityEventTests
{
    private sealed class MemoryStore : ISecurityEventStore
    {
        public Dictionary<string, SecurityEventRecord> Records { get; } = [];

        public DateTimeOffset? PulledUntil { get; set; }

        public Task<int> AddNewAsync(IReadOnlyList<SecurityEventRecord> records, CancellationToken cancellationToken)
        {
            var added = 0;
            foreach (var record in records.Where(r => Records.TryAdd(r.ExternalId!, r)))
            {
                added++;
                Assert.NotNull(record);
            }

            return Task.FromResult(added);
        }

        public Task<DateTimeOffset?> GetPulledUntilAsync(CancellationToken cancellationToken) => Task.FromResult(PulledUntil);

        public Task SetPulledUntilAsync(DateTimeOffset value, CancellationToken cancellationToken)
        {
            PulledUntil = value;
            return Task.CompletedTask;
        }
    }

    private readonly FakeKeycloak _keycloak = new();
    private readonly MemoryStore _store = new();
    private readonly FakeTimeProvider _time = new(new DateTimeOffset(2026, 11, 26, 12, 0, 0, TimeSpan.Zero));

    private SecurityEventPuller Puller() => new(_keycloak, _store, Options.Create(new SecurityEventOptions()), _time, NullLogger<SecurityEventPuller>.Instance);

    private KeycloakEvent Event(string type, string? error = null, string? id = null, TimeSpan? ago = null) =>
        new(id, _time.GetUtcNow() - (ago ?? TimeSpan.FromSeconds(5)), type, Guid.NewGuid(), "field-test", "10.0.0.7", error);

    [Theory]
    [InlineData("LOGIN", "login-succeeded", null)]
    [InlineData("CLIENT_LOGIN", "login-succeeded", null)]
    [InlineData("LOGIN_ERROR", "login-failed", "login.invalid-credentials")]
    [InlineData("CLIENT_LOGIN_ERROR", "login-failed", null)]
    [InlineData("USER_DISABLED_BY_TEMPORARY_LOCKOUT", "login-locked", "login.user-locked")]
    [InlineData("USER_DISABLED_BY_PERMANENT_LOCKOUT", "login-locked", "login.user-locked")]
    [InlineData("REFRESH_TOKEN_ERROR", "token-refresh-failed", "token.refresh-rejected")]
    public void Keycloak_event_types_map_to_the_kinds_of_the_log(string type, string kind, string? reason)
    {
        var record = SecurityEventMapper.Map(Event(type, error: type == "LOGIN_ERROR" ? "invalid_user_credentials" : null));

        Assert.NotNull(record);
        Assert.Equal(kind, record.Kind);
        Assert.Equal(reason, record.ReasonCode);
        Assert.Equal("10.0.0.7", record.SourceAddress);
        Assert.Equal("field-test", record.ClientId);
    }

    [Theory]
    [InlineData("LOGOUT")]
    [InlineData("REGISTER")]
    [InlineData("UPDATE_PASSWORD")]
    public void Other_event_types_are_ignored(string type) => Assert.Null(SecurityEventMapper.Map(Event(type)));

    [Fact]
    public void A_wrong_password_and_an_unknown_user_have_the_same_reason_code()
    {
        var wrong = SecurityEventMapper.Map(Event("LOGIN_ERROR", "invalid_user_credentials"));
        var unknown = SecurityEventMapper.Map(Event("LOGIN_ERROR", "user_not_found"));

        Assert.Equal(wrong!.ReasonCode, unknown!.ReasonCode);
    }

    [Fact]
    public void An_event_without_a_Keycloak_id_gets_a_stable_key_and_one_with_an_id_keeps_it()
    {
        var one = Event("LOGIN");

        Assert.Equal(SecurityEventMapper.Map(one)!.ExternalId, SecurityEventMapper.Map(one)!.ExternalId);
        Assert.StartsWith("h-", SecurityEventMapper.Map(one)!.ExternalId, StringComparison.Ordinal);
        Assert.NotEqual(SecurityEventMapper.Map(one)!.ExternalId, SecurityEventMapper.Map(one with { Type = "LOGIN_ERROR" })!.ExternalId);
        Assert.Equal("kc-1", SecurityEventMapper.Map(Event("LOGIN", id: "kc-1"))!.ExternalId);
    }

    [Fact]
    public async Task A_run_stores_each_event_once_and_records_the_checkpoint()
    {
        _keycloak.Events.AddRange([Event("LOGIN", id: "1"), Event("LOGIN_ERROR", "invalid_user_credentials", id: "2"), Event("LOGOUT", id: "3")]);

        var first = await Puller().RunAsync(CancellationToken.None);
        var second = await Puller().RunAsync(CancellationToken.None);

        Assert.Equal(2, first);
        Assert.Equal(0, second);
        Assert.Equal(2, _store.Records.Count);
        Assert.Equal(_time.GetUtcNow(), _store.PulledUntil);
    }

    [Fact]
    public async Task When_Keycloak_is_down_the_checkpoint_stays_and_the_next_run_loses_nothing()
    {
        var before = _time.GetUtcNow().AddMinutes(-1);
        _store.PulledUntil = before;
        _keycloak.Events.Add(Event("LOGIN", id: "1"));
        _keycloak.Down = true;

        await Assert.ThrowsAsync<KeycloakUnavailableException>(() => Puller().RunAsync(CancellationToken.None));

        Assert.Equal(before, _store.PulledUntil);
        Assert.Empty(_store.Records);
        _time.Advance(TimeSpan.FromMinutes(30));
        _keycloak.Events.Add(Event("LOGIN_ERROR", "invalid_user_credentials", id: "2", ago: TimeSpan.FromMinutes(20)));
        _keycloak.Down = false;
        Assert.Equal(2, await Puller().RunAsync(CancellationToken.None));
    }

    [Fact]
    public async Task An_event_exactly_at_the_edge_of_the_overlap_is_read_and_one_that_shows_up_late_inside_it_is_not_lost()
    {
        var pulledUntil = _time.GetUtcNow();
        _store.PulledUntil = pulledUntil;
        var overlap = new SecurityEventOptions().Overlap;
        _keycloak.Events.Add(new KeycloakEvent("edge", pulledUntil - overlap, "LOGIN", Guid.NewGuid(), "c", "1.1.1.1", null));
        _keycloak.Events.Add(new KeycloakEvent("outside", pulledUntil - overlap - TimeSpan.FromMilliseconds(1), "LOGIN", Guid.NewGuid(), "c", "1.1.1.1", null));
        _time.Advance(TimeSpan.FromSeconds(10));
        await Puller().RunAsync(CancellationToken.None);
        Assert.Equal(["edge"], _store.Records.Keys);

        // An event stamped before the last run that Keycloak only exposes afterwards is picked up by the overlap of the next run.
        _keycloak.Events.Add(new KeycloakEvent("late", pulledUntil + TimeSpan.FromSeconds(2), "LOGIN", Guid.NewGuid(), "c", "1.1.1.1", null));
        _time.Advance(TimeSpan.FromSeconds(10));
        await Puller().RunAsync(CancellationToken.None);

        Assert.Contains("late", _store.Records.Keys);
        Assert.Equal(2, _store.Records.Count);
    }

    [Fact]
    public async Task More_events_than_one_batch_are_all_stored()
    {
        for (var i = 0; i < 450; i++)
        {
            _keycloak.Events.Add(Event("LOGIN", id: $"e{i}", ago: TimeSpan.FromSeconds(i + 1)));
        }

        Assert.Equal(450, await Puller().RunAsync(CancellationToken.None));
        Assert.Equal(450, _store.Records.Count);
    }

    [Fact]
    public async Task Events_older_than_the_checkpoint_and_the_overlap_are_not_read_again()
    {
        _store.PulledUntil = _time.GetUtcNow();
        _keycloak.Events.Add(Event("LOGIN", id: "old", ago: TimeSpan.FromMinutes(10)));
        _keycloak.Events.Add(Event("LOGIN", id: "recent", ago: TimeSpan.FromSeconds(30)));

        await Puller().RunAsync(CancellationToken.None);

        Assert.Equal(["recent"], _store.Records.Keys);
    }
}
