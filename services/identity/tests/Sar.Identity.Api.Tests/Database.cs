using Npgsql;

namespace Sar.Identity.Api.Tests;

/// <summary>Direct access to the identity database of a test, for what the API cannot do yet (block, count).</summary>
internal sealed class Database : IAsyncDisposable
{
    private readonly NpgsqlConnection _connection;

    private Database(NpgsqlConnection connection) => _connection = connection;

    public static async Task<Database> OpenAsync(string connectionString)
    {
        var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync();
        return new Database(connection);
    }

    public async Task<long> CountUsersAsync()
    {
        await using var command = new NpgsqlCommand("SELECT count(*) FROM users", _connection);
        return (long)(await command.ExecuteScalarAsync())!;
    }

    public async Task<long> ScalarAsync(string sql)
    {
        await using var command = new NpgsqlCommand(sql, _connection);
        return Convert.ToInt64(await command.ExecuteScalarAsync(), System.Globalization.CultureInfo.InvariantCulture);
    }

    public async Task<string?> ScalarTextAsync(string sql)
    {
        await using var command = new NpgsqlCommand(sql, _connection);
        return (string?)await command.ExecuteScalarAsync();
    }

    public async Task SetRolesAsync(Guid userId, params string[] roles)
    {
        await using var command = new NpgsqlCommand("UPDATE users SET global_roles = @r, version = version + 1 WHERE user_id = @id", _connection);
        command.Parameters.AddWithValue("r", roles);
        command.Parameters.AddWithValue("id", userId);
        await command.ExecuteNonQueryAsync();
    }

    public async Task SetStatusAsync(Guid userId, string status)
    {
        await using var command = new NpgsqlCommand("UPDATE users SET status = @s, version = version + 1 WHERE user_id = @id", _connection);
        command.Parameters.AddWithValue("s", status);
        command.Parameters.AddWithValue("id", userId);
        await command.ExecuteNonQueryAsync();
    }

    public ValueTask DisposeAsync() => _connection.DisposeAsync();
}
