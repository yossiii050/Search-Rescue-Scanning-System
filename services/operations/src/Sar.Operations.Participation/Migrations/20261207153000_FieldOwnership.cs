using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.EntityFrameworkCore.Infrastructure;

#nullable disable

namespace Sar.Operations.Participation.Migrations;

[DbContext(typeof(ParticipationDbContext))]
[Migration("20261207153000_FieldOwnership")]
public sealed class FieldOwnership : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<Guid>(
            name: "user_id",
            schema: "participation",
            table: "participations",
            type: "uuid",
            nullable: true);

        migrationBuilder.AddColumn<DateTimeOffset>(
            name: "data_notice_accepted_at",
            schema: "participation",
            table: "participations",
            type: "timestamp with time zone",
            nullable: true);

        migrationBuilder.CreateIndex(
            name: "ux_participations_user_request",
            schema: "participation",
            table: "participations",
            columns: new[] { "user_id", "request_id" },
            unique: true,
            filter: "user_id IS NOT NULL");
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropIndex(
            name: "ux_participations_user_request",
            schema: "participation",
            table: "participations");

        migrationBuilder.DropColumn(name: "user_id", schema: "participation", table: "participations");
        migrationBuilder.DropColumn(name: "data_notice_accepted_at", schema: "participation", table: "participations");
    }
}
