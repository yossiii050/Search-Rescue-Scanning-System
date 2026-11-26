using System.Globalization;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Sar.Identity.Application;
using Sar.Identity.Domain;

namespace Sar.Identity.Infrastructure;

/// <summary>Read-only projections of the administration view and the audit trail (docs/conventions/dotnet.md section 5 rule 9).</summary>
internal sealed class AdministrationQueries(IdentityDbContext db) : IAdministrationQueries
{
    public async Task<Page<UserProfile>> SearchUsersAsync(string? query, string? status, string? cursor, int limit, CancellationToken cancellationToken)
    {
        var users = db.Users.AsNoTracking().AsQueryable();
        if (!string.IsNullOrWhiteSpace(query))
        {
            var pattern = "%" + Escape(query.Trim()) + "%";
            users = users.Where(u => EF.Functions.ILike(u.DisplayName, pattern, "\\") || EF.Functions.ILike(u.Phone, pattern, "\\"));
        }

        if (!string.IsNullOrEmpty(status))
        {
            users = users.Where(u => u.Status == status);
        }

        if (TryDecode(cursor, out var after, out var afterId))
        {
            users = users.Where(u => u.CreatedAt > after || (u.CreatedAt == after && u.UserId.CompareTo(afterId) > 0));
        }

        var rows = await users.OrderBy(u => u.CreatedAt).ThenBy(u => u.UserId).Take(limit + 1).ToListAsync(cancellationToken).ConfigureAwait(false);
        var page = rows.Take(limit).ToList();
        return new Page<UserProfile>([.. page.Select(ProfileStore.ToProfile)], rows.Count > limit ? Encode(page[^1].CreatedAt, page[^1].UserId) : null);
    }

    public async Task<Page<AuditRecord>> ListAuditAsync(AuditFilter filter, string? cursor, int limit, CancellationToken cancellationToken)
    {
        var entries = db.AuditEntries.AsNoTracking().AsQueryable();
        if (!string.IsNullOrEmpty(filter.ActorId))
        {
            entries = entries.Where(e => e.Actor == filter.ActorId);
        }

        if (filter.TargetId is { } target)
        {
            entries = entries.Where(e => e.TargetUserId == target);
        }

        if (filter.From is { } from)
        {
            entries = entries.Where(e => e.Time >= from);
        }

        if (filter.To is { } to)
        {
            entries = entries.Where(e => e.Time < to);
        }

        if (TryDecode(cursor, out var before, out var beforeId))
        {
            entries = entries.Where(e => e.Time < before || (e.Time == before && e.EntryId.CompareTo(beforeId) < 0));
        }

        var rows = await entries.OrderByDescending(e => e.Time).ThenByDescending(e => e.EntryId).Take(limit + 1).ToListAsync(cancellationToken).ConfigureAwait(false);
        var page = rows.Take(limit).ToList();
        return new Page<AuditRecord>(
            [.. page.Select(e => new AuditRecord(e.EntryId, e.Time, e.Actor, e.Action, e.TargetUserId, e.OldValue, e.NewValue))],
            rows.Count > limit ? Encode(page[^1].Time, page[^1].EntryId) : null);
    }

    /// <summary>An opaque cursor: the sort time and the id of the last row of the page.</summary>
    private static string Encode(DateTimeOffset time, Guid id) =>
        Convert.ToBase64String(Encoding.UTF8.GetBytes($"{time.UtcTicks.ToString(CultureInfo.InvariantCulture)}|{id:D}")).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    internal static bool TryDecode(string? cursor, out DateTimeOffset time, out Guid id)
    {
        time = default;
        id = default;
        if (string.IsNullOrEmpty(cursor))
        {
            return false;
        }

        try
        {
            var padded = cursor.Replace('-', '+').Replace('_', '/');
            padded = padded.PadRight(padded.Length + ((4 - (padded.Length % 4)) % 4), '=');
            var parts = Encoding.UTF8.GetString(Convert.FromBase64String(padded)).Split('|');
            if (parts.Length == 2 && long.TryParse(parts[0], CultureInfo.InvariantCulture, out var ticks) && Guid.TryParse(parts[1], out id))
            {
                time = new DateTimeOffset(ticks, TimeSpan.Zero);
                return true;
            }
        }
        catch (Exception error) when (error is FormatException or ArgumentOutOfRangeException)
        {
            // A cursor we did not issue is treated as the first page.
        }

        return false;
    }

    private static string Escape(string text) => text.Replace("\\", "\\\\", StringComparison.Ordinal).Replace("%", "\\%", StringComparison.Ordinal).Replace("_", "\\_", StringComparison.Ordinal);
}
