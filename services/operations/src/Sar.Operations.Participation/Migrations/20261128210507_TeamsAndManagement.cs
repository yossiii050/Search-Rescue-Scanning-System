using System;
using System.Collections.Generic;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Sar.Operations.Participation.Migrations
{
    /// <inheritdoc />
    public partial class TeamsAndManagement : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "accounted_for_at",
                schema: "participation",
                table: "participations",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "accounted_for_by",
                schema: "participation",
                table: "participations",
                type: "character varying(200)",
                maxLength: 200,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "accounted_for_note",
                schema: "participation",
                table: "participations",
                type: "character varying(1000)",
                maxLength: 1000,
                nullable: true);

            migrationBuilder.AddColumn<List<string>>(
                name: "qualifications",
                schema: "participation",
                table: "participations",
                type: "text[]",
                nullable: false,
                defaultValueSql: "'{}'");

            migrationBuilder.AddColumn<Guid>(
                name: "task_id",
                schema: "participation",
                table: "participations",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "team_id",
                schema: "participation",
                table: "participations",
                type: "uuid",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "accounted_for_at",
                schema: "participation",
                table: "participations");

            migrationBuilder.DropColumn(
                name: "accounted_for_by",
                schema: "participation",
                table: "participations");

            migrationBuilder.DropColumn(
                name: "accounted_for_note",
                schema: "participation",
                table: "participations");

            migrationBuilder.DropColumn(
                name: "qualifications",
                schema: "participation",
                table: "participations");

            migrationBuilder.DropColumn(
                name: "task_id",
                schema: "participation",
                table: "participations");

            migrationBuilder.DropColumn(
                name: "team_id",
                schema: "participation",
                table: "participations");
        }
    }
}
