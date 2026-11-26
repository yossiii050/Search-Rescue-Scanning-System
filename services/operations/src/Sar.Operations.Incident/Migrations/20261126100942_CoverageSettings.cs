using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Sar.Operations.Incident.Migrations
{
    /// <inheritdoc />
    public partial class CoverageSettings : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "changed_at",
                schema: "incident",
                table: "incidents",
                type: "timestamp with time zone",
                nullable: false,
                defaultValue: new DateTimeOffset(new DateTime(1, 1, 1, 0, 0, 0, 0, DateTimeKind.Unspecified), new TimeSpan(0, 0, 0, 0, 0)));

            migrationBuilder.AddColumn<string>(
                name: "changed_by",
                schema: "incident",
                table: "incidents",
                type: "character varying(200)",
                maxLength: 200,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "coverage_settings_history",
                schema: "incident",
                table: "incidents",
                type: "jsonb",
                nullable: false,
                defaultValueSql: "'[]'::jsonb");

            // Incidents stored before this migration: the latest change is the opening; the empty history reads as the deployment defaults at opened_at.
            migrationBuilder.Sql("UPDATE incident.incidents SET changed_at = opened_at WHERE changed_at = TIMESTAMPTZ '0001-01-01 00:00:00+00';");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "changed_at",
                schema: "incident",
                table: "incidents");

            migrationBuilder.DropColumn(
                name: "changed_by",
                schema: "incident",
                table: "incidents");

            migrationBuilder.DropColumn(
                name: "coverage_settings_history",
                schema: "incident",
                table: "incidents");
        }
    }
}
