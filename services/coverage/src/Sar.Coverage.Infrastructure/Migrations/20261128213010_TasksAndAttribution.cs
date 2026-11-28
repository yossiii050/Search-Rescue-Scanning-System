using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Sar.Coverage.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class TasksAndAttribution : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "attribution_history",
                table: "participations",
                type: "jsonb",
                nullable: false,
                defaultValueSql: "'[]'::jsonb");

            migrationBuilder.AddColumn<string>(
                name: "task_stats",
                table: "aggregates",
                type: "text",
                nullable: false,
                defaultValue: "[]");

            migrationBuilder.CreateTable(
                name: "tasks",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    incident_id = table.Column<Guid>(type: "uuid", nullable: false),
                    geometry = table.Column<string>(type: "text", nullable: true),
                    sweep_width_history = table.Column<string>(type: "jsonb", nullable: false),
                    version = table.Column<long>(type: "bigint", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_tasks", x => x.id);
                });

            migrationBuilder.CreateIndex(
                name: "IX_tasks_incident_id",
                table: "tasks",
                column: "incident_id");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "tasks");

            migrationBuilder.DropColumn(
                name: "attribution_history",
                table: "participations");

            migrationBuilder.DropColumn(
                name: "task_stats",
                table: "aggregates");
        }
    }
}
