using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Sar.Coverage.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class FieldOwnCoverage : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "user_id",
                table: "participations",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "disconnected_at",
                table: "incidents",
                type: "timestamp with time zone",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "user_id",
                table: "participations");

            migrationBuilder.DropColumn(
                name: "disconnected_at",
                table: "incidents");
        }
    }
}
