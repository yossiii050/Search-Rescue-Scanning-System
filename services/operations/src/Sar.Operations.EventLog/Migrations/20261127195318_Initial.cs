using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace Sar.Operations.EventLog.Migrations
{
    /// <inheritdoc />
    public partial class Initial : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.EnsureSchema(
                name: "eventlog");

            migrationBuilder.CreateTable(
                name: "counters",
                schema: "eventlog",
                columns: table => new
                {
                    incident_id = table.Column<Guid>(type: "uuid", nullable: false),
                    last_seq = table.Column<long>(type: "bigint", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_counters", x => x.incident_id);
                });

            migrationBuilder.CreateTable(
                name: "entries",
                schema: "eventlog",
                columns: table => new
                {
                    entry_id = table.Column<Guid>(type: "uuid", nullable: false),
                    incident_id = table.Column<Guid>(type: "uuid", nullable: false),
                    log_seq = table.Column<long>(type: "bigint", nullable: false),
                    server_time = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    actor = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    type = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    refs = table.Column<string>(type: "jsonb", nullable: false),
                    data = table.Column<string>(type: "jsonb", nullable: false),
                    text = table.Column<string>(type: "character varying(4000)", maxLength: 4000, nullable: true),
                    location_lat = table.Column<double>(type: "double precision", nullable: true),
                    location_lon = table.Column<double>(type: "double precision", nullable: true),
                    corrects_entry_id = table.Column<Guid>(type: "uuid", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_entries", x => x.entry_id);
                });

            migrationBuilder.CreateTable(
                name: "outbox",
                schema: "eventlog",
                columns: table => new
                {
                    seq = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    aggregate_key = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    payload = table.Column<string>(type: "text", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    sent_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    attempts = table.Column<int>(type: "integer", nullable: false),
                    last_error = table.Column<string>(type: "text", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_outbox", x => x.seq);
                });

            migrationBuilder.CreateTable(
                name: "requests",
                schema: "eventlog",
                columns: table => new
                {
                    request_id = table.Column<Guid>(type: "uuid", nullable: false),
                    entry_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_requests", x => x.request_id);
                });

            migrationBuilder.CreateIndex(
                name: "ix_entries_incident_type",
                schema: "eventlog",
                table: "entries",
                columns: new[] { "incident_id", "type", "log_seq" });

            migrationBuilder.CreateIndex(
                name: "ux_entries_incident_seq",
                schema: "eventlog",
                table: "entries",
                columns: new[] { "incident_id", "log_seq" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_outbox_id",
                schema: "eventlog",
                table: "outbox",
                column: "id",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_outbox_unsent",
                schema: "eventlog",
                table: "outbox",
                column: "seq",
                filter: "sent_at IS NULL");

            // ADR-0021 rule 6, FR-904 AC 1: the log is append-only. Triggers refuse UPDATE, DELETE, and TRUNCATE for every role (second line);
            // the runtime role also lacks the privileges (ADR-0023).
            migrationBuilder.Sql(
                """
                CREATE FUNCTION eventlog.forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN
                    RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = '42501';
                END $$;
                CREATE TRIGGER entries_append_only BEFORE UPDATE OR DELETE ON eventlog.entries FOR EACH ROW EXECUTE FUNCTION eventlog.forbid_change();
                CREATE TRIGGER entries_no_truncate BEFORE TRUNCATE ON eventlog.entries FOR EACH STATEMENT EXECUTE FUNCTION eventlog.forbid_change();
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP TRIGGER entries_no_truncate ON eventlog.entries; DROP TRIGGER entries_append_only ON eventlog.entries; DROP FUNCTION eventlog.forbid_change();");

            migrationBuilder.DropTable(
                name: "counters",
                schema: "eventlog");

            migrationBuilder.DropTable(
                name: "entries",
                schema: "eventlog");

            migrationBuilder.DropTable(
                name: "outbox",
                schema: "eventlog");

            migrationBuilder.DropTable(
                name: "requests",
                schema: "eventlog");
        }
    }
}
