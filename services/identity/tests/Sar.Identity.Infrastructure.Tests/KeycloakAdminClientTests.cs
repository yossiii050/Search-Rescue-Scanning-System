using System.Net;
using Microsoft.Extensions.Options;
using Sar.Identity.Application;
using Sar.Testing;

namespace Sar.Identity.Infrastructure.Tests;

/// <summary>The typed Keycloak admin client against a real Keycloak with the realm <c>sar</c> imported (S4-05 AC 5).</summary>
[Collection("infrastructure")]
[Trait("Category", "Integration")]
public sealed class KeycloakAdminClientTests(KeycloakFixture keycloak)
{
    private KeycloakAdminClient Client(string? secret = null, string? baseUrl = null, TimeSpan? timeout = null) => new(
        new HttpClient(),
        Options.Create(new KeycloakOptions { BaseUrl = baseUrl ?? keycloak.BaseUrl, ClientSecret = secret ?? keycloak.IdentityAdminClientSecret, Timeout = timeout ?? TimeSpan.FromSeconds(10) }),
        TimeProvider.System,
        new KeycloakTokenCache());

    [Fact]
    public async Task Reads_the_registration_data_of_an_account()
    {
        var user = await keycloak.CreateUserAsync(displayName: "דנה כהן", phone: "+972521112233");

        var account = await Client().GetUserAsync(user.Id, CancellationToken.None);

        Assert.NotNull(account);
        Assert.Equal(user.Id, account.Id);
        Assert.Equal(user.Username, account.Username);
        Assert.True(account.Enabled);
        Assert.Equal("דנה כהן", account.DisplayName);
        Assert.Equal("+972521112233", account.Phone);
        Assert.True(account.CreatedAt > DateTimeOffset.UtcNow.AddMinutes(-30));
    }

    [Fact]
    public async Task An_unknown_account_is_null()
    {
        Assert.Null(await Client().GetUserAsync(Guid.NewGuid(), CancellationToken.None));
        Assert.Null(await Client().FindByUsernameAsync("nobody-" + Guid.NewGuid().ToString("N"), CancellationToken.None));
    }

    [Fact]
    public async Task Finds_an_account_by_the_exact_username()
    {
        var user = await keycloak.CreateUserAsync();

        var account = await Client().FindByUsernameAsync(user.Username, CancellationToken.None);

        Assert.Equal(user.Id, account?.Id);
        Assert.Null(await Client().FindByUsernameAsync(user.Username[..^2], CancellationToken.None));
    }

    [Fact]
    public async Task Creates_an_account_whose_first_login_requires_a_new_password()
    {
        var username = "adm" + Guid.NewGuid().ToString("N")[..8];

        var created = await Client().CreateUserAsync(new NewKeycloakUser(username, "Admin", "+972500000009", "Temp-Password-1"), CancellationToken.None);

        Assert.Equal(username, created.Username);
        Assert.Equal("Admin", created.DisplayName);
        using var http = new HttpClient();
        using var login = await http.PostAsync($"{keycloak.Issuer}/protocol/openid-connect/token", new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["grant_type"] = "password",
            ["client_id"] = "field-test",
            ["username"] = username,
            ["password"] = "Temp-Password-1",
        }));
        // Keycloak refuses a password grant while a required action (update password) is pending: the user must change it first.
        Assert.Equal(HttpStatusCode.BadRequest, login.StatusCode);
        var body = await login.Content.ReadAsStringAsync();
        Assert.Contains("invalid_grant", body, StringComparison.Ordinal);
        Assert.Contains("not fully set up", body, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Creating_an_account_that_exists_returns_the_existing_one()
    {
        var user = await keycloak.CreateUserAsync();

        var again = await Client().CreateUserAsync(new NewKeycloakUser(user.Username, "Other", "+972500000010", "Temp-Password-1"), CancellationToken.None);

        Assert.Equal(user.Id, again.Id);
    }

    [Fact]
    public async Task Lists_every_account_across_pages()
    {
        var created = new List<Guid>();
        for (var i = 0; i < 3; i++)
        {
            created.Add((await keycloak.CreateUserAsync()).Id);
        }

        var all = new List<KeycloakUser>();
        await foreach (var account in Client().ListUsersAsync(CancellationToken.None))
        {
            all.Add(account);
        }

        Assert.All(created, id => Assert.Contains(all, a => a.Id == id));
        Assert.Equal(all.Count, all.Select(a => a.Id).Distinct().Count());
    }

    [Fact]
    public async Task A_wrong_client_secret_is_reported_as_unavailable_without_leaking_the_secret()
    {
        var error = await Assert.ThrowsAsync<KeycloakUnavailableException>(() => Client(secret: "wrong-secret-value").GetUserAsync(Guid.NewGuid(), CancellationToken.None));

        Assert.DoesNotContain("wrong-secret-value", error.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task An_unreachable_Keycloak_is_reported_as_unavailable()
    {
        var client = Client(baseUrl: "http://127.0.0.1:1/auth", timeout: TimeSpan.FromSeconds(3));

        await Assert.ThrowsAsync<KeycloakUnavailableException>(() => client.GetUserAsync(Guid.NewGuid(), CancellationToken.None));
    }

    [Fact]
    public async Task The_access_token_is_reused_between_calls()
    {
        var cache = new KeycloakTokenCache();
        var client = new KeycloakAdminClient(new HttpClient(), Options.Create(new KeycloakOptions { BaseUrl = keycloak.BaseUrl, ClientSecret = keycloak.IdentityAdminClientSecret }), TimeProvider.System, cache);

        await client.GetUserAsync(Guid.NewGuid(), CancellationToken.None);
        var first = cache.Token;
        await client.GetUserAsync(Guid.NewGuid(), CancellationToken.None);

        Assert.NotNull(first);
        Assert.Same(first, cache.Token);
    }
}
