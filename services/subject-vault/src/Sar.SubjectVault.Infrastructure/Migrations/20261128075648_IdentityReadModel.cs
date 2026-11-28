using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Sar.SubjectVault.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class IdentityReadModel : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // The identity read model of this service (ICD-005 section 3): fed by the IDENTITY stream.
            migrationBuilder.Sql(Sar.Authorization.Identity.IdentityReadModelSchema.CreateSql);

        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP TABLE IF EXISTS identity_users;");

        }
    }
}
