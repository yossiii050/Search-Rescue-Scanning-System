using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Sar.Operations.Participation.Migrations
{
    /// <inheritdoc />
    public partial class Teams : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "team_invitations",
                schema: "participation",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    team_id = table.Column<Guid>(type: "uuid", nullable: false),
                    incident_id = table.Column<Guid>(type: "uuid", nullable: false),
                    participation_id = table.Column<Guid>(type: "uuid", nullable: false),
                    invited_by = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    invited_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_team_invitations", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "teams",
                schema: "participation",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    incident_id = table.Column<Guid>(type: "uuid", nullable: false),
                    request_id = table.Column<Guid>(type: "uuid", nullable: false),
                    name = table.Column<string>(type: "character varying(60)", maxLength: 60, nullable: false),
                    name_key = table.Column<string>(type: "character varying(240)", maxLength: 240, nullable: false),
                    leader_participation_id = table.Column<Guid>(type: "uuid", nullable: true),
                    supervision_mode = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    leader_missing_since = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    changed_by = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    changed_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    version = table.Column<long>(type: "bigint", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_teams", x => x.id);
                });

            migrationBuilder.CreateIndex(
                name: "IX_team_invitations_participation_id",
                schema: "participation",
                table: "team_invitations",
                column: "participation_id");

            migrationBuilder.CreateIndex(
                name: "IX_team_invitations_team_id_participation_id",
                schema: "participation",
                table: "team_invitations",
                columns: new[] { "team_id", "participation_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_teams_incident_id_name_key",
                schema: "participation",
                table: "teams",
                columns: new[] { "incident_id", "name_key" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_teams_incident_id_request_id",
                schema: "participation",
                table: "teams",
                columns: new[] { "incident_id", "request_id" },
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "team_invitations",
                schema: "participation");

            migrationBuilder.DropTable(
                name: "teams",
                schema: "participation");
        }
    }
}
