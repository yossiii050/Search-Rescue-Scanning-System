using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Sar.Telemetry.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class PriorityAndDownlink : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "battery_critical_active",
                table: "participant_state",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.CreateTable(
                name: "downlink_acks",
                columns: table => new
                {
                    participation_id = table.Column<Guid>(type: "uuid", nullable: false),
                    through_seq = table.Column<long>(type: "bigint", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_downlink_acks", x => x.participation_id);
                });

            migrationBuilder.CreateTable(
                name: "downlink_messages",
                columns: table => new
                {
                    participation_id = table.Column<Guid>(type: "uuid", nullable: false),
                    recipient_seq = table.Column<long>(type: "bigint", nullable: false),
                    incident_id = table.Column<Guid>(type: "uuid", nullable: false),
                    message_id = table.Column<Guid>(type: "uuid", nullable: false),
                    message = table.Column<string>(type: "jsonb", nullable: false),
                    stored_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_downlink_messages", x => new { x.participation_id, x.recipient_seq });
                });

            migrationBuilder.CreateTable(
                name: "priority_events",
                columns: table => new
                {
                    event_id = table.Column<Guid>(type: "uuid", nullable: false),
                    participation_id = table.Column<Guid>(type: "uuid", nullable: false),
                    incident_id = table.Column<Guid>(type: "uuid", nullable: false),
                    type = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    device_time = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    received_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    body = table.Column<string>(type: "jsonb", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_priority_events", x => x.event_id);
                });

            migrationBuilder.CreateIndex(
                name: "IX_priority_events_participation_id_received_at",
                table: "priority_events",
                columns: new[] { "participation_id", "received_at" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "downlink_acks");

            migrationBuilder.DropTable(
                name: "downlink_messages");

            migrationBuilder.DropTable(
                name: "priority_events");

            migrationBuilder.DropColumn(
                name: "battery_critical_active",
                table: "participant_state");
        }
    }
}
