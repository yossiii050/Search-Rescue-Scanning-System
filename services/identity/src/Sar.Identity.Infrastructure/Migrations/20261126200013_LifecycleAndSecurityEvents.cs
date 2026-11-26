using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Sar.Identity.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class LifecycleAndSecurityEvents : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "security_events",
                columns: table => new
                {
                    event_id = table.Column<Guid>(type: "uuid", nullable: false),
                    time = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    kind = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    user_id = table.Column<Guid>(type: "uuid", nullable: true),
                    client_id = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    source_address = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    reason_code = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    external_id = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_security_events", x => x.event_id);
                });

            migrationBuilder.CreateIndex(
                name: "ix_security_events_time",
                table: "security_events",
                column: "time");

            migrationBuilder.CreateIndex(
                name: "ix_security_events_user",
                table: "security_events",
                column: "user_id");

            migrationBuilder.CreateIndex(
                name: "ux_security_events_external_id",
                table: "security_events",
                column: "external_id",
                unique: true);

            // FR-115 AC 2: the audit trail and the security event log are append-only. The triggers refuse UPDATE, DELETE, and TRUNCATE for every
            // role, the owner included; the privileges are revoked as well, so a deployment role has no way to change a row.
            migrationBuilder.Sql(
                """
                CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN
                    RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = '42501';
                END $$;
                CREATE TRIGGER audit_entries_append_only BEFORE UPDATE OR DELETE ON audit_entries FOR EACH ROW EXECUTE FUNCTION forbid_change();
                CREATE TRIGGER audit_entries_no_truncate BEFORE TRUNCATE ON audit_entries FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();
                CREATE TRIGGER security_events_append_only BEFORE UPDATE OR DELETE ON security_events FOR EACH ROW EXECUTE FUNCTION forbid_change();
                CREATE TRIGGER security_events_no_truncate BEFORE TRUNCATE ON security_events FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();
                REVOKE UPDATE, DELETE, TRUNCATE ON audit_entries, security_events FROM PUBLIC;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(
                """
                DROP TRIGGER security_events_no_truncate ON security_events;
                DROP TRIGGER security_events_append_only ON security_events;
                DROP TRIGGER audit_entries_no_truncate ON audit_entries;
                DROP TRIGGER audit_entries_append_only ON audit_entries;
                DROP FUNCTION forbid_change();
                """);

            migrationBuilder.DropTable(
                name: "security_events");
        }
    }
}
