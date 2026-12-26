using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Sar.Operations.Participation.Migrations;

/// <summary>The read model behind the Team Leader's roster (ADR-0028): one row per participation, newest values only.</summary>
[DbContext(typeof(ParticipationDbContext))]
[Migration("20261226150000_MemberHeard")]
public sealed class MemberHeard : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder) => migrationBuilder.Sql(
        """
        CREATE TABLE participation.member_heard (
            participation_id uuid PRIMARY KEY,
            lat double precision,
            lon double precision,
            accuracy_m double precision,
            device_time timestamp with time zone,
            comm_status text,
            comm_seq bigint NOT NULL DEFAULT 0
        );
        """);

    protected override void Down(MigrationBuilder migrationBuilder) => migrationBuilder.Sql("DROP TABLE participation.member_heard;");
}
