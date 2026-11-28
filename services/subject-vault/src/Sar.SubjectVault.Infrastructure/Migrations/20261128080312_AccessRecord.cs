using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace Sar.SubjectVault.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AccessRecord : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "sensitive_access",
                columns: table => new
                {
                    seq = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    record_id = table.Column<Guid>(type: "uuid", nullable: false),
                    subject_id = table.Column<Guid>(type: "uuid", nullable: false),
                    incident_id = table.Column<Guid>(type: "uuid", nullable: false),
                    actor = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    time = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_sensitive_access", x => x.seq);
                });

            migrationBuilder.CreateIndex(
                name: "ix_sensitive_access_subject",
                table: "sensitive_access",
                columns: new[] { "subject_id", "seq" });

            migrationBuilder.CreateIndex(
                name: "ux_sensitive_access_record",
                table: "sensitive_access",
                column: "record_id",
                unique: true);

            // FR-1007 AC 2: the access record is append-only. Triggers refuse UPDATE, DELETE, and TRUNCATE for every role (second line);
            // the runtime role also lacks the privileges (ADR-0023).
            migrationBuilder.Sql(
                """
                CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN
                    RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = '42501';
                END $$;
                CREATE TRIGGER sensitive_access_append_only BEFORE UPDATE OR DELETE ON sensitive_access FOR EACH ROW EXECUTE FUNCTION forbid_change();
                CREATE TRIGGER sensitive_access_no_truncate BEFORE TRUNCATE ON sensitive_access FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP TRIGGER sensitive_access_no_truncate ON sensitive_access; DROP TRIGGER sensitive_access_append_only ON sensitive_access; DROP FUNCTION forbid_change();");

            migrationBuilder.DropTable(
                name: "sensitive_access");
        }
    }
}
