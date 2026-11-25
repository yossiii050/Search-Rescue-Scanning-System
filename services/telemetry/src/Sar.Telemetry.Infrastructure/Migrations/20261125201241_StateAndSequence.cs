using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Sar.Telemetry.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class StateAndSequence : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "participant_state",
                columns: table => new
                {
                    participation_id = table.Column<Guid>(type: "uuid", nullable: false),
                    incident_id = table.Column<Guid>(type: "uuid", nullable: false),
                    last_data_received_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    comm_status = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    clock_skew_active = table.Column<bool>(type: "boolean", nullable: false),
                    clock_skew_seconds = table.Column<double>(type: "double precision", nullable: true),
                    clock_skew_source_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    position_source_type = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    position_device_time = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    position_received_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    position_lat = table.Column<double>(type: "double precision", nullable: true),
                    position_lon = table.Column<double>(type: "double precision", nullable: true),
                    position_accuracy_m = table.Column<double>(type: "double precision", nullable: true),
                    position_altitude_m = table.Column<double>(type: "double precision", nullable: true),
                    position_altitude_reference = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    position_speed_mps = table.Column<double>(type: "double precision", nullable: true),
                    position_heading_deg = table.Column<double>(type: "double precision", nullable: true),
                    position_battery_pct = table.Column<double>(type: "double precision", nullable: true),
                    position_low_accuracy = table.Column<bool>(type: "boolean", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_participant_state", x => x.participation_id);
                });

            migrationBuilder.CreateTable(
                name: "telemetry_seq",
                columns: table => new
                {
                    incident_id = table.Column<Guid>(type: "uuid", nullable: false),
                    last_seq = table.Column<long>(type: "bigint", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_telemetry_seq", x => x.incident_id);
                });

            migrationBuilder.CreateIndex(
                name: "IX_participant_state_incident_id",
                table: "participant_state",
                column: "incident_id");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "participant_state");

            migrationBuilder.DropTable(
                name: "telemetry_seq");
        }
    }
}
