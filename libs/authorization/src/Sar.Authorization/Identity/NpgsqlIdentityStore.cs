using Npgsql;
using NpgsqlTypes;

namespace Sar.Authorization.Identity;

/// <summary>The schema of the identity read model. Each service applies it with its own migration (ADR-0002: one database per service).</summary>
public static class IdentityReadModelSchema
{
    public const string CreateSql = """
        CREATE TABLE IF NOT EXISTS identity_users (
            user_id uuid PRIMARY KEY,
            version bigint NOT NULL,
            status text NOT NULL,
            global_roles text[] NOT NULL,
            qualification_codes text[] NOT NULL,
            display_name text NOT NULL,
            updated_at timestamptz NOT NULL DEFAULT now()
        );
        """;
}

/// <summary>PostgreSQL identity read model in the service's own database (table <c>identity_users</c>, <see cref="IdentityReadModelSchema"/>).</summary>
public sealed class NpgsqlIdentityStore(NpgsqlDataSource dataSource) : IIdentityStore
{
    public async ValueTask<UserAuthState?> GetAsync(Guid userId, CancellationToken cancellationToken)
    {
        await using var command = dataSource.CreateCommand(
            "SELECT version, status, global_roles, qualification_codes, display_name FROM identity_users WHERE user_id = $1");
        command.Parameters.AddWithValue(userId);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
        if (!await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
        {
            return null;
        }

        return new UserAuthState(
            userId,
            reader.GetInt64(0),
            reader.GetString(1),
            reader.GetFieldValue<string[]>(2),
            reader.GetFieldValue<string[]>(3),
            reader.GetString(4));
    }

    public async ValueTask<bool> ApplyAsync(UserAuthState state, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(state);
        await using var command = dataSource.CreateCommand(
            """
            INSERT INTO identity_users (user_id, version, status, global_roles, qualification_codes, display_name, updated_at)
            VALUES ($1, $2, $3, $4, $5, $6, now())
            ON CONFLICT (user_id) DO UPDATE SET
                version = EXCLUDED.version, status = EXCLUDED.status, global_roles = EXCLUDED.global_roles,
                qualification_codes = EXCLUDED.qualification_codes, display_name = EXCLUDED.display_name, updated_at = now()
            WHERE identity_users.version < EXCLUDED.version
            """);
        command.Parameters.AddWithValue(state.UserId);
        command.Parameters.AddWithValue(state.Version);
        command.Parameters.AddWithValue(state.Status);
        command.Parameters.Add(new NpgsqlParameter { Value = state.GlobalRoles.ToArray(), NpgsqlDbType = NpgsqlDbType.Array | NpgsqlDbType.Text });
        command.Parameters.Add(new NpgsqlParameter { Value = state.QualificationCodes.ToArray(), NpgsqlDbType = NpgsqlDbType.Array | NpgsqlDbType.Text });
        command.Parameters.AddWithValue(state.DisplayName);
        return await command.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false) > 0;
    }
}
