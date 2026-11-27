using System.Text.RegularExpressions;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace Sar.Hosting;

/// <summary>
/// Runtime database roles (ADR-0023). Migrations run as the owner role (<c>--migrate</c>); the service runs as a runtime role that holds
/// <c>SELECT, INSERT, UPDATE, DELETE</c> on ordinary tables and only <c>SELECT, INSERT</c> on append-only tables. The grants are applied
/// after the migrations, with the owner connection, and are idempotent. The role itself is created by the deployment (Compose
/// <c>db-init</c>); when it does not exist (tests, a development database without roles) nothing is granted.
/// </summary>
public static partial class RuntimeRoleGrants
{
    /// <summary>
    /// With <c>--migrate</c>, makes <paramref name="connectionStringKey"/> point at <paramref name="migrationKey"/> (the owner connection) when the
    /// latter is configured, so every context the migration uses connects as the owner.
    /// </summary>
    public static void UseOwnerConnectionForMigration(this IConfigurationManager configuration, string connectionStringKey, string migrationKey)
    {
        ArgumentNullException.ThrowIfNull(configuration);
        var owner = configuration[migrationKey];
        if (!string.IsNullOrWhiteSpace(owner))
        {
            configuration[connectionStringKey] = owner;
        }
    }

    /// <summary>
    /// Grants the runtime role its rights on <paramref name="schemas"/> and removes <c>UPDATE</c>, <c>DELETE</c>, and <c>TRUNCATE</c> on
    /// <paramref name="appendOnlyTables"/> (schema-qualified, for example <c>public.audit_entries</c>). Returns false when the role does not exist.
    /// </summary>
    public static async Task<bool> ApplyAsync(
        string ownerConnectionString,
        string? runtimeRole,
        IEnumerable<string> schemas,
        IEnumerable<string> appendOnlyTables,
        CancellationToken cancellationToken)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(ownerConnectionString);
        ArgumentNullException.ThrowIfNull(schemas);
        ArgumentNullException.ThrowIfNull(appendOnlyTables);
        if (string.IsNullOrWhiteSpace(runtimeRole))
        {
            return false;
        }

        var role = Quote(runtimeRole);
        await using var connection = new NpgsqlConnection(ownerConnectionString);
        await connection.OpenAsync(cancellationToken).ConfigureAwait(false);

        await using (var exists = new NpgsqlCommand("SELECT 1 FROM pg_roles WHERE rolname = $1", connection))
        {
            exists.Parameters.AddWithValue(runtimeRole);
            if (await exists.ExecuteScalarAsync(cancellationToken).ConfigureAwait(false) is null)
            {
                return false;
            }
        }

        var statements = new List<string>();
        foreach (var schema in schemas.Select(Quote))
        {
            statements.Add($"GRANT USAGE ON SCHEMA {schema} TO {role}");
            statements.Add($"GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA {schema} TO {role}");
            statements.Add($"GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA {schema} TO {role}");
            // Tables and sequences the owner creates later follow the same rule (ADR-0023 rule 3).
            statements.Add($"ALTER DEFAULT PRIVILEGES IN SCHEMA {schema} GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO {role}");
            statements.Add($"ALTER DEFAULT PRIVILEGES IN SCHEMA {schema} GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO {role}");
        }

        foreach (var table in appendOnlyTables)
        {
            var parts = table.Split('.', 2);
            if (parts.Length != 2)
            {
                throw new ArgumentException($"Append-only table '{table}' must be schema-qualified.", nameof(appendOnlyTables));
            }

            statements.Add($"REVOKE UPDATE, DELETE, TRUNCATE ON TABLE {Quote(parts[0])}.{Quote(parts[1])} FROM {role}");
        }

        await using var transaction = await connection.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        foreach (var statement in statements)
        {
            await using var command = new NpgsqlCommand(statement, connection, transaction);
            await command.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
        }

        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        return true;
    }

    /// <summary>Quotes an identifier after checking that it is a plain lower-case name (role, schema, and table names come from code and configuration, never from requests).</summary>
    private static string Quote(string identifier)
    {
        if (!PlainIdentifier().IsMatch(identifier))
        {
            throw new ArgumentException($"'{identifier}' is not a plain lower-case identifier.", nameof(identifier));
        }

        return "\"" + identifier + "\"";
    }

    [GeneratedRegex("^[a-z_][a-z0-9_]{0,62}$")]
    private static partial Regex PlainIdentifier();
}
