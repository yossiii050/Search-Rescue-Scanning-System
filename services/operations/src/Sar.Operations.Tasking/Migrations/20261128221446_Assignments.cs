using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Sar.Operations.Tasking.Migrations
{
    /// <inheritdoc />
    public partial class Assignments : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "in_progress",
                schema: "tasking",
                table: "tasks",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.CreateTable(
                name: "assignments",
                schema: "tasking",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    task_id = table.Column<Guid>(type: "uuid", nullable: false),
                    incident_id = table.Column<Guid>(type: "uuid", nullable: false),
                    assignee_kind = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    assignee_id = table.Column<Guid>(type: "uuid", nullable: false),
                    state = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    assigned_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    assigned_by = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    responded_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    reject_reason = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    outcome_code = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    outcome_reason = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: true),
                    outcome_covered_pct = table.Column<double>(type: "double precision", nullable: true),
                    outcome_reported_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    ended_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    end_reason = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_assignments", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "task_coverage",
                schema: "tasking",
                columns: table => new
                {
                    task_id = table.Column<Guid>(type: "uuid", nullable: false),
                    incident_id = table.Column<Guid>(type: "uuid", nullable: false),
                    covered_pct = table.Column<double>(type: "double precision", nullable: false),
                    seq = table.Column<long>(type: "bigint", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_task_coverage", x => x.task_id);
                });

            migrationBuilder.CreateIndex(
                name: "IX_assignments_assignee_kind_assignee_id_state",
                schema: "tasking",
                table: "assignments",
                columns: new[] { "assignee_kind", "assignee_id", "state" });

            migrationBuilder.CreateIndex(
                name: "IX_assignments_incident_id",
                schema: "tasking",
                table: "assignments",
                column: "incident_id");

            migrationBuilder.CreateIndex(
                name: "IX_assignments_task_id",
                schema: "tasking",
                table: "assignments",
                column: "task_id");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "assignments",
                schema: "tasking");

            migrationBuilder.DropTable(
                name: "task_coverage",
                schema: "tasking");

            migrationBuilder.DropColumn(
                name: "in_progress",
                schema: "tasking",
                table: "tasks");
        }
    }
}
