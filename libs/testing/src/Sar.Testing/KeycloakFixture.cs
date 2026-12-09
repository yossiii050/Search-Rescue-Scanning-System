using System.Net.Http.Json;
using System.Text.Json;
using DotNet.Testcontainers.Builders;
using DotNet.Testcontainers.Configurations;
using DotNet.Testcontainers.Containers;
using DotNet.Testcontainers.Networks;
using Testcontainers.PostgreSql;
using Xunit;

namespace Sar.Testing;

/// <summary>
/// A real Keycloak with the realm <c>sar</c> imported from <c>deploy/keycloak/realm-sar.json</c> (the realm as code, ADR-0007), for
/// integration tests that need real tokens and the real admin API (S4-05). The image is the one of Compose
/// (<c>quay.io/keycloak/keycloak:26.4.0</c>); Keycloak is served under <c>/auth</c> like in Compose. Set <c>SAR_TEST_KEYCLOAK_URL</c>
/// (base URL including <c>/auth</c>) to use a Keycloak that is already running with the development secrets.
/// </summary>
public sealed class KeycloakFixture : IAsyncLifetime
{
    public const string Realm = "sar";
    public const string IdentityAdminSecret = "identity_admin_test_secret";
    public const string SimulatorSecret = "simulator_test_secret";
    private const string Image = "quay.io/keycloak/keycloak:26.4.0";
    private const string AdminUser = "admin";
    private const string AdminPassword = "admin_test_password";

    private IContainer? _container;
    private PostgreSqlContainer? _database;
    private INetwork? _network;
    private string _identityAdminSecret = IdentityAdminSecret;
    private string _simulatorSecret = SimulatorSecret;

    /// <summary>Base URL of Keycloak including <c>/auth</c>, for example <c>http://localhost:32768/auth</c>.</summary>
    public string BaseUrl { get; private set; } = string.Empty;

    /// <summary>The issuer of the tokens: <c>&lt;BaseUrl&gt;/realms/sar</c>.</summary>
    public string Issuer => $"{BaseUrl}/realms/{Realm}";

    /// <summary>Client secret of <c>identity-admin</c>, the service account of the <c>identity</c> service.</summary>
    public string IdentityAdminClientSecret => _identityAdminSecret;

    public string SimulatorClientSecret => _simulatorSecret;

    public async Task InitializeAsync()
    {
        var external = Environment.GetEnvironmentVariable("SAR_TEST_KEYCLOAK_URL");
        if (!string.IsNullOrWhiteSpace(external))
        {
            BaseUrl = external.TrimEnd('/');
            _identityAdminSecret = Environment.GetEnvironmentVariable("IDENTITY_ADMIN_CLIENT_SECRET") ?? "identity_admin_dev_secret";
            _simulatorSecret = Environment.GetEnvironmentVariable("SIMULATOR_CLIENT_SECRET") ?? "simulator_dev_secret";
            return;
        }

        var root = ContractSchemas.RepositoryRoot();
        _network = new NetworkBuilder().Build();
        await _network.CreateAsync();
        _database = new PostgreSqlBuilder("postgres:17-alpine")
            .WithNetwork(_network)
            .WithNetworkAliases("keycloak-db")
            .WithDatabase("keycloak")
            .WithUsername("keycloak")
            .WithPassword("keycloak_test_password")
            .Build();
        await _database.StartAsync();

        _container = new ContainerBuilder(Image)
            .WithNetwork(_network)
            .WithCommand("start-dev", "--import-realm")
            .WithEnvironment("KC_DB", "postgres")
            .WithEnvironment("KC_DB_URL", "jdbc:postgresql://keycloak-db:5432/keycloak")
            .WithEnvironment("KC_DB_USERNAME", "keycloak")
            .WithEnvironment("KC_DB_PASSWORD", "keycloak_test_password")
            .WithEnvironment("KC_BOOTSTRAP_ADMIN_USERNAME", AdminUser)
            .WithEnvironment("KC_BOOTSTRAP_ADMIN_PASSWORD", AdminPassword)
            .WithEnvironment("KC_HEALTH_ENABLED", "true")
            .WithEnvironment("KC_HTTP_RELATIVE_PATH", "/auth")
            .WithEnvironment("KC_HTTP_MANAGEMENT_RELATIVE_PATH", "/")
            .WithEnvironment("KC_HOSTNAME_STRICT", "false")
            .WithEnvironment("C2_PUBLIC_ORIGIN", Environment.GetEnvironmentVariable("C2_PUBLIC_ORIGIN") ?? "http://localhost:5173")
            .WithEnvironment("EDGE_PUBLIC_ORIGIN", Environment.GetEnvironmentVariable("EDGE_PUBLIC_ORIGIN") ?? "http://localhost:5000")
            .WithEnvironment("FIELD_PUBLIC_ORIGIN", Environment.GetEnvironmentVariable("FIELD_PUBLIC_ORIGIN") ?? "http://localhost:5174")
            .WithEnvironment("SIMULATOR_CLIENT_SECRET", SimulatorSecret)
            .WithEnvironment("IDENTITY_ADMIN_CLIENT_SECRET", IdentityAdminSecret)
            .WithBindMount(Path.Combine(root, "deploy", "keycloak", "realm-sar.json"), "/opt/keycloak/data/import/realm-sar.json", AccessMode.ReadOnly)
            .WithPortBinding(8080, true)
            .WithPortBinding(9000, true)
            .WithWaitStrategy(Wait.ForUnixContainer().UntilHttpRequestIsSucceeded(r => r.ForPort(9000).ForPath("/health/ready"), o => o.WithTimeout(TimeSpan.FromMinutes(4))))
            .Build();
        await _container.StartAsync();
        BaseUrl = $"http://{_container.Hostname}:{_container.GetMappedPublicPort(8080)}/auth";
    }

    public async Task DisposeAsync()
    {
        if (_container is not null)
        {
            await _container.DisposeAsync();
        }

        if (_database is not null)
        {
            await _database.DisposeAsync();
        }

        if (_network is not null)
        {
            await _network.DeleteAsync();
        }
    }

    /// <summary>A realm user created through the admin API, as the hosted registration page would (with display name and phone).</summary>
    public sealed record TestUser(Guid Id, string Username, string Password);

    /// <summary>Creates an enabled realm user with a permanent password and the required profile attributes.</summary>
    public async Task<TestUser> CreateUserAsync(string? username = null, string displayName = "Test User", string phone = "+972501234567")
    {
        username ??= "u" + Guid.NewGuid().ToString("N")[..12];
        const string password = "Correct-Horse-1";
        using var http = new HttpClient();
        var token = await AdminTokenAsync(http);
        using var request = new HttpRequestMessage(HttpMethod.Post, $"{BaseUrl}/admin/realms/{Realm}/users")
        {
            Content = JsonContent.Create(new
            {
                username,
                enabled = true,
                attributes = new { displayName = new[] { displayName }, phone = new[] { phone } },
                credentials = new[] { new { type = "password", value = password, temporary = false } },
            }),
        };
        request.Headers.Authorization = new("Bearer", token);
        using var response = await http.SendAsync(request);
        response.EnsureSuccessStatusCode();
        var id = Guid.Parse(response.Headers.Location!.Segments[^1]);
        return new TestUser(id, username, password);
    }

    /// <summary>An access token of a realm user, through the <c>field-test</c> client (password grant; tests only).</summary>
    public async Task<string> UserTokenAsync(TestUser user)
    {
        ArgumentNullException.ThrowIfNull(user);
        return await TokenAsync(new Dictionary<string, string>
        {
            ["grant_type"] = "password",
            ["client_id"] = "field-test",
            ["username"] = user.Username,
            ["password"] = user.Password,
        });
    }

    /// <summary>An access token of the <c>simulator</c> service client (client credentials).</summary>
    public Task<string> SimulatorTokenAsync() => TokenAsync(new Dictionary<string, string>
    {
        ["grant_type"] = "client_credentials",
        ["client_id"] = "simulator",
        ["client_secret"] = SimulatorClientSecret,
    });

    /// <summary>
    /// Sets a permanent password and clears the pending required actions, as the user does at the first login after a temporary password
    /// (a test cannot click through the hosted page).
    /// </summary>
    public async Task CompleteFirstLoginAsync(Guid userId, string password)
    {
        using var http = new HttpClient();
        var token = await AdminTokenAsync(http);
        var users = $"{BaseUrl}/admin/realms/{Realm}/users/{userId:D}";
        using var read = new HttpRequestMessage(HttpMethod.Get, users);
        read.Headers.Authorization = new("Bearer", token);
        using var current = await http.SendAsync(read);
        current.EnsureSuccessStatusCode();
        var representation = System.Text.Json.Nodes.JsonNode.Parse(await current.Content.ReadAsStringAsync())!.AsObject();
        representation["requiredActions"] = new System.Text.Json.Nodes.JsonArray();
        using var update = new HttpRequestMessage(HttpMethod.Put, users) { Content = JsonContent.Create(representation) };
        update.Headers.Authorization = new("Bearer", token);
        (await http.SendAsync(update)).EnsureSuccessStatusCode();
        using var reset = new HttpRequestMessage(HttpMethod.Put, $"{users}/reset-password")
        {
            Content = JsonContent.Create(new { type = "password", value = password, temporary = false }),
        };
        reset.Headers.Authorization = new("Bearer", token);
        (await http.SendAsync(reset)).EnsureSuccessStatusCode();
    }

    /// <summary>The id of the realm account with exactly this username, or null.</summary>
    public async Task<Guid?> FindUserIdAsync(string username)
    {
        using var http = new HttpClient();
        var token = await AdminTokenAsync(http);
        using var request = new HttpRequestMessage(HttpMethod.Get, $"{BaseUrl}/admin/realms/{Realm}/users?username={Uri.EscapeDataString(username)}&exact=true");
        request.Headers.Authorization = new("Bearer", token);
        using var response = await http.SendAsync(request);
        response.EnsureSuccessStatusCode();
        using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var users = document.RootElement.EnumerateArray().ToList();
        return users.Count == 0 ? null : users.Single().GetProperty("id").GetGuid();
    }

    /// <summary>An access token for a username and password of the realm, through the <c>field-test</c> client (password grant; tests only).</summary>
    public Task<string> PasswordTokenAsync(string username, string password) => TokenAsync(new Dictionary<string, string>
    {
        ["grant_type"] = "password",
        ["client_id"] = "field-test",
        ["username"] = username,
        ["password"] = password,
    });

    /// <summary>A token request answered as is: the status (for example 400 <c>invalid_grant</c> for a revoked refresh token) and the JSON body. Tests only.</summary>
    public async Task<(System.Net.HttpStatusCode Status, JsonElement Body)> RawTokenAsync(Dictionary<string, string> form)
    {
        ArgumentNullException.ThrowIfNull(form);
        using var http = new HttpClient();
        using var response = await http.PostAsync($"{Issuer}/protocol/openid-connect/token", new FormUrlEncodedContent(form));
        using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        return (response.StatusCode, document.RootElement.Clone());
    }

    /// <summary>Password grant through <c>field-test</c>, answered as is.</summary>
    public Task<(System.Net.HttpStatusCode Status, JsonElement Body)> PasswordGrantAsync(string username, string password) => RawTokenAsync(new()
    {
        ["grant_type"] = "password",
        ["client_id"] = "field-test",
        ["username"] = username,
        ["password"] = password,
    });

    /// <summary>Refresh-token grant through <c>field-test</c>, answered as is.</summary>
    public Task<(System.Net.HttpStatusCode Status, JsonElement Body)> RefreshAsync(string refreshToken) => RawTokenAsync(new()
    {
        ["grant_type"] = "refresh_token",
        ["client_id"] = "field-test",
        ["refresh_token"] = refreshToken,
    });

    private async Task<string> TokenAsync(Dictionary<string, string> form)
    {
        using var http = new HttpClient();
        using var response = await http.PostAsync($"{Issuer}/protocol/openid-connect/token", new FormUrlEncodedContent(form));
        response.EnsureSuccessStatusCode();
        using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        return document.RootElement.GetProperty("access_token").GetString()!;
    }

    private async Task<string> AdminTokenAsync(HttpClient http)
    {
        using var response = await http.PostAsync($"{BaseUrl}/realms/master/protocol/openid-connect/token", new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["grant_type"] = "password",
            ["client_id"] = "admin-cli",
            ["username"] = Environment.GetEnvironmentVariable("KEYCLOAK_ADMIN") ?? AdminUser,
            ["password"] = Environment.GetEnvironmentVariable("KEYCLOAK_ADMIN_PASSWORD") ?? (_container is null ? "admin_dev_password" : AdminPassword),
        }));
        response.EnsureSuccessStatusCode();
        using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        return document.RootElement.GetProperty("access_token").GetString()!;
    }
}
