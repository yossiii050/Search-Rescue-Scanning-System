using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Sar.Operations.Participation.Migrations;

/// <summary>The newest battery and accuracy facts behind the roster's overlay statuses (ADR-0028 rule 1, FR-316).</summary>
[DbContext(typeof(ParticipationDbContext))]
[Migration("20261226200000_MemberHeardOverlays")]
public sealed class MemberHeardOverlays : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder) => migrationBuilder.Sql(
        """
        ALTER TABLE participation.member_heard
            ADD COLUMN low_accuracy boolean NOT NULL DEFAULT false,
            ADD COLUMN battery_pct double precision,
            ADD COLUMN is_charging boolean;
        """);

    protected override void Down(MigrationBuilder migrationBuilder) => migrationBuilder.Sql(
        "ALTER TABLE participation.member_heard DROP COLUMN low_accuracy, DROP COLUMN battery_pct, DROP COLUMN is_charging;");
}
