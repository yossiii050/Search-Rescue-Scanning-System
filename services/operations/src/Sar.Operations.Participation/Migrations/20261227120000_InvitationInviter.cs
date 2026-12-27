using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Sar.Operations.Participation.Migrations;

/// <summary>The Team Leader behind an invitation, who is told of a decline (FR-310 AC 3, ICD-004 section 1.20).</summary>
[DbContext(typeof(ParticipationDbContext))]
[Migration("20261227120000_InvitationInviter")]
public sealed class InvitationInviter : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder) => migrationBuilder.Sql(
        "ALTER TABLE participation.team_invitations ADD COLUMN invited_by_participation_id uuid;");

    protected override void Down(MigrationBuilder migrationBuilder) => migrationBuilder.Sql(
        "ALTER TABLE participation.team_invitations DROP COLUMN invited_by_participation_id;");
}
