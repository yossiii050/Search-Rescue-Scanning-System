using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Sar.Telemetry.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class IdentityReadModel : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // The identity read model of this service (ICD-005 section 3): users, global roles, qualifications, and the blocked flag, fed by the IDENTITY stream.
            migrationBuilder.Sql(Sar.Authorization.Identity.IdentityReadModelSchema.CreateSql);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP TABLE IF EXISTS identity_users;");
        }
    }
}
