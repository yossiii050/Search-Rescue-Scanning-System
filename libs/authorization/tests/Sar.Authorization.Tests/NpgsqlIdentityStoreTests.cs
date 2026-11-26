using Npgsql;
using Sar.Authorization.Identity;
using Sar.Testing;

namespace Sar.Authorization.Tests;

[CollectionDefinition("infrastructure")]
public sealed class InfrastructureTestGroup : ICollectionFixture<InfrastructureFixture>;

/// <summary>The PostgreSQL identity read model of a service, in its own database (ADR-0002, S4-04 AC 5).</summary>
[Collection("infrastructure")]
public sealed class NpgsqlIdentityStoreTests(InfrastructureFixture infra)
{
    private static readonly Guid User = new("3f1c2b4a-5d6e-4f70-8a91-b2c3d4e5f601");

    private async Task<NpgsqlIdentityStore> CreateAsync()
    {
        var dataSource = NpgsqlDataSource.Create(await infra.CreateDatabaseAsync());
        await using var command = dataSource.CreateCommand(IdentityReadModelSchema.CreateSql);
        await command.ExecuteNonQueryAsync();
        return new NpgsqlIdentityStore(dataSource);
    }

    [Fact]
    public async Task Stores_reads_and_keeps_only_the_newest_version()
    {
        var store = await CreateAsync();
        Assert.Null(await store.GetAsync(User, default));

        Assert.True(await store.ApplyAsync(new UserAuthState(User, 2, "active", ["c2-operator"], ["trained"], "Dana"), default));
        Assert.False(await store.ApplyAsync(new UserAuthState(User, 1, "blocked", [], [], "Old"), default));
        Assert.False(await store.ApplyAsync(new UserAuthState(User, 2, "blocked", [], [], "Same"), default));
        Assert.True(await store.ApplyAsync(new UserAuthState(User, 3, "blocked", ["c2-operator"], ["trained", "tl-qualified"], "Dana"), default));

        var state = await store.GetAsync(User, default);
        Assert.Equal(3, state!.Version);
        Assert.True(state.IsBlocked);
        Assert.Equal(["c2-operator"], state.GlobalRoles);
        Assert.Equal("tl-qualified", state.TrustLevel);
    }

    [Fact]
    public async Task The_schema_can_be_applied_twice()
    {
        var dataSource = NpgsqlDataSource.Create(await infra.CreateDatabaseAsync());
        for (var i = 0; i < 2; i++)
        {
            await using var command = dataSource.CreateCommand(IdentityReadModelSchema.CreateSql);
            await command.ExecuteNonQueryAsync();
        }
    }
}
