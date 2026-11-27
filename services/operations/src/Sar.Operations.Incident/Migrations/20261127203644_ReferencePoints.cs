using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Sar.Operations.Incident.Migrations
{
    /// <inheritdoc />
    public partial class ReferencePoints : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "reference_points",
                schema: "incident",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    incident_id = table.Column<Guid>(type: "uuid", nullable: false),
                    request_id = table.Column<Guid>(type: "uuid", nullable: true),
                    type = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    lat = table.Column<double>(type: "double precision", nullable: false),
                    lon = table.Column<double>(type: "double precision", nullable: false),
                    time = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    source = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    confidence = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    is_primary = table.Column<bool>(type: "boolean", nullable: false),
                    changed_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    changed_by = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    version = table.Column<long>(type: "bigint", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_reference_points", x => x.id);
                });

            migrationBuilder.CreateIndex(
                name: "ux_reference_points_primary",
                schema: "incident",
                table: "reference_points",
                column: "incident_id",
                unique: true,
                filter: "is_primary");

            migrationBuilder.CreateIndex(
                name: "ux_reference_points_request",
                schema: "incident",
                table: "reference_points",
                columns: new[] { "incident_id", "request_id" },
                unique: true,
                filter: "request_id IS NOT NULL");

            // FR-205: every incident has one primary reference point. Incidents stored before this table existed get theirs from the incident's own center.
            migrationBuilder.Sql(
                """
                INSERT INTO incident.reference_points (id, incident_id, request_id, type, lat, lon, is_primary, changed_at, version)
                SELECT gen_random_uuid(), i.id, NULL, 'ipp', i.reference_lat, i.reference_lon, TRUE, i.opened_at, 1
                FROM incident.incidents i;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "reference_points",
                schema: "incident");
        }
    }
}
