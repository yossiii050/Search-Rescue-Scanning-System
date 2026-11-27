using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Sar.Operations.Incident.Migrations
{
    /// <inheritdoc />
    public partial class TypeAndSensitivity : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "sensitivity",
                schema: "incident",
                table: "incidents",
                type: "character varying(64)",
                maxLength: 64,
                nullable: false,
                defaultValue: "standard");

            migrationBuilder.AddColumn<string>(
                name: "type",
                schema: "incident",
                table: "incidents",
                type: "character varying(64)",
                maxLength: 64,
                nullable: false,
                defaultValue: "other");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "sensitivity",
                schema: "incident",
                table: "incidents");

            migrationBuilder.DropColumn(
                name: "type",
                schema: "incident",
                table: "incidents");
        }
    }
}
