using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Sar.Operations.Alerts.Migrations
{
    /// <inheritdoc />
    public partial class AlertAddedTexts : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "added_texts",
                schema: "alerts",
                table: "report_texts",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "added_texts",
                schema: "alerts",
                table: "alerts",
                type: "text",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "pending_texts",
                schema: "alerts",
                columns: table => new
                {
                    event_id = table.Column<Guid>(type: "uuid", nullable: false),
                    incident_id = table.Column<Guid>(type: "uuid", nullable: false),
                    participation_id = table.Column<Guid>(type: "uuid", nullable: false),
                    source_event_id = table.Column<Guid>(type: "uuid", nullable: false),
                    text = table.Column<string>(type: "character varying(2000)", maxLength: 2000, nullable: false),
                    at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_pending_texts", x => x.event_id);
                });

            migrationBuilder.CreateIndex(
                name: "IX_pending_texts_source_event_id",
                schema: "alerts",
                table: "pending_texts",
                column: "source_event_id");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "pending_texts",
                schema: "alerts");

            migrationBuilder.DropColumn(
                name: "added_texts",
                schema: "alerts",
                table: "report_texts");

            migrationBuilder.DropColumn(
                name: "added_texts",
                schema: "alerts",
                table: "alerts");
        }
    }
}
