using System.Collections.Generic;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Sar.Operations.Participation.Migrations
{
    /// <inheritdoc />
    public partial class Appointments : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<List<string>>(
                name: "appointments",
                schema: "participation",
                table: "participations",
                type: "text[]",
                nullable: false,
                defaultValueSql: "'{}'");

            migrationBuilder.CreateIndex(
                name: "ux_participations_incident_commander",
                schema: "participation",
                table: "participations",
                column: "incident_id",
                unique: true,
                filter: "'incident-commander' = ANY(appointments) AND state NOT IN ('checked-out','rejected','removed')");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ux_participations_incident_commander",
                schema: "participation",
                table: "participations");

            migrationBuilder.DropColumn(
                name: "appointments",
                schema: "participation",
                table: "participations");
        }
    }
}
