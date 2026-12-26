using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Sar.Operations.Tasking.Migrations;

/// <summary>The members a Team Leader left off the team's task (ADR-0029). No row means every member works on it.</summary>
[DbContext(typeof(TaskingDbContext))]
[Migration("20261226180000_AssignmentExclusions")]
public sealed class AssignmentExclusions : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder) => migrationBuilder.Sql(
        """
        CREATE TABLE tasking.assignment_exclusion (
            assignment_id uuid NOT NULL,
            participation_id uuid NOT NULL,
            PRIMARY KEY (assignment_id, participation_id)
        );
        """);

    protected override void Down(MigrationBuilder migrationBuilder) => migrationBuilder.Sql("DROP TABLE tasking.assignment_exclusion;");
}
