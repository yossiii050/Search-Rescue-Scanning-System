using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Sar.Telemetry.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class BatteryCriticalDeviceTime : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "battery_critical_device_time",
                table: "participant_state",
                type: "timestamp with time zone",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "battery_critical_device_time",
                table: "participant_state");
        }
    }
}
