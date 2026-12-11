using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace NotMarket.Api.Migrations
{
    /// <inheritdoc />
    public partial class AddCanonicalNoteRequestScope : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "AcademicProgramId",
                table: "NoteRequests",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "AcademicUnitId",
                table: "NoteRequests",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "UniversityId",
                table: "NoteRequests",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddUniqueConstraint(
                name: "AK_AcademicUnits_UniversityId_Id",
                table: "AcademicUnits",
                columns: new[] { "UniversityId", "Id" });

            migrationBuilder.AddUniqueConstraint(
                name: "AK_AcademicPrograms_AcademicUnitId_Id",
                table: "AcademicPrograms",
                columns: new[] { "AcademicUnitId", "Id" });

            migrationBuilder.CreateIndex(
                name: "IX_NoteRequests_AcademicUnitId_AcademicProgramId",
                table: "NoteRequests",
                columns: new[] { "AcademicUnitId", "AcademicProgramId" });

            migrationBuilder.CreateIndex(
                name: "IX_NoteRequests_CanonicalScope_Lifecycle",
                table: "NoteRequests",
                columns: new[] { "UniversityId", "AcademicUnitId", "AcademicProgramId", "LifecycleStatus" });

            migrationBuilder.AddCheckConstraint(
                name: "CK_NoteRequests_CanonicalScope",
                table: "NoteRequests",
                sql: "(\n    \"UniversityId\" IS NULL AND\n    \"AcademicUnitId\" IS NULL AND\n    \"AcademicProgramId\" IS NULL\n)\nOR\n(\n    \"UniversityId\" IS NOT NULL AND\n    \"AcademicUnitId\" IS NOT NULL AND\n    \"AcademicProgramId\" IS NOT NULL\n)");

            migrationBuilder.AddForeignKey(
                name: "FK_NoteRequests_CanonicalProgram",
                table: "NoteRequests",
                columns: new[] { "AcademicUnitId", "AcademicProgramId" },
                principalTable: "AcademicPrograms",
                principalColumns: new[] { "AcademicUnitId", "Id" },
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.AddForeignKey(
                name: "FK_NoteRequests_CanonicalUnit",
                table: "NoteRequests",
                columns: new[] { "UniversityId", "AcademicUnitId" },
                principalTable: "AcademicUnits",
                principalColumns: new[] { "UniversityId", "Id" },
                onDelete: ReferentialAction.Restrict);

            // SV03_CANONICAL_BACKFILL
            // Preserve unresolved legacy records.
            migrationBuilder.Sql("""
                WITH legacy_requests AS
                (
                    SELECT
                        r."Id",
                        r."BuyerId",
                        r."UniversityName",
                        r."DepartmentName",
                        r."CreatedAt"
                    FROM "NoteRequests" r
                    WHERE r."UniversityId" IS NULL
                      AND r."AcademicUnitId" IS NULL
                      AND r."AcademicProgramId" IS NULL
                ),
                catalog_candidates AS
                (
                    SELECT
                        r."Id" AS request_id,
                        u."Id" AS university_id,
                        a."Id" AS unit_id,
                        p."Id" AS program_id,
                        a."Name" AS unit_name,
                        u."CountryCode" AS country_code,
                        COUNT(*) OVER (
                            PARTITION BY r."Id"
                        ) AS candidate_count
                    FROM legacy_requests r
                    JOIN "AcademicUniversities" u
                        ON u."Name" = r."UniversityName"
                    JOIN "AcademicUnits" a
                        ON a."UniversityId" = u."Id"
                    JOIN "AcademicPrograms" p
                        ON p."AcademicUnitId" = a."Id"
                       AND p."Name" = r."DepartmentName"
                ),
                safe_candidates AS
                (
                    SELECT
                        c.request_id,
                        c.university_id,
                        c.unit_id,
                        c.program_id
                    FROM catalog_candidates c
                    JOIN legacy_requests r
                        ON r."Id" = c.request_id
                    WHERE c.candidate_count = 1
                      AND c.country_code = 'TR'
                      AND EXISTS
                      (
                          SELECT 1
                          FROM "StudentVerifications" v
                          WHERE v."UserId" = r."BuyerId"
                            AND v."UniversityId" = c.university_id
                            AND v."AcademicUnitId" = c.unit_id
                            AND v."AcademicProgramId" = c.program_id
                            AND v."UniversityName" = r."UniversityName"
                            AND v."FacultyName" = c.unit_name
                            AND v."DepartmentName" = r."DepartmentName"
                            AND v."Status" IN ('Approved', 'Expired')
                            AND v."CreatedAt" <= r."CreatedAt"
                            AND v."ReviewedAt" IS NOT NULL
                            AND v."ReviewedAt" <= r."CreatedAt"
                            AND v."ExpiresAt" > r."CreatedAt"
                      )
                      AND NOT EXISTS
                      (
                          SELECT 1
                          FROM "StudentVerifications" v
                          WHERE v."UserId" = r."BuyerId"
                            AND v."UniversityName" = r."UniversityName"
                            AND v."DepartmentName" = r."DepartmentName"
                            AND v."CreatedAt" <= r."CreatedAt"
                            AND
                            (
                                v."UniversityId"
                                    IS DISTINCT FROM c.university_id
                                OR v."AcademicUnitId"
                                    IS DISTINCT FROM c.unit_id
                                OR v."AcademicProgramId"
                                    IS DISTINCT FROM c.program_id
                            )
                      )
                )

                UPDATE "NoteRequests" r
                SET
                    "UniversityId" = c.university_id,
                    "AcademicUnitId" = c.unit_id,
                    "AcademicProgramId" = c.program_id
                FROM safe_candidates c
                WHERE r."Id" = c.request_id
                  AND r."UniversityId" IS NULL
                  AND r."AcademicUnitId" IS NULL
                  AND r."AcademicProgramId" IS NULL;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_NoteRequests_CanonicalProgram",
                table: "NoteRequests");

            migrationBuilder.DropForeignKey(
                name: "FK_NoteRequests_CanonicalUnit",
                table: "NoteRequests");

            migrationBuilder.DropIndex(
                name: "IX_NoteRequests_AcademicUnitId_AcademicProgramId",
                table: "NoteRequests");

            migrationBuilder.DropIndex(
                name: "IX_NoteRequests_CanonicalScope_Lifecycle",
                table: "NoteRequests");

            migrationBuilder.DropCheckConstraint(
                name: "CK_NoteRequests_CanonicalScope",
                table: "NoteRequests");

            migrationBuilder.DropUniqueConstraint(
                name: "AK_AcademicUnits_UniversityId_Id",
                table: "AcademicUnits");

            migrationBuilder.DropUniqueConstraint(
                name: "AK_AcademicPrograms_AcademicUnitId_Id",
                table: "AcademicPrograms");

            migrationBuilder.DropColumn(
                name: "AcademicProgramId",
                table: "NoteRequests");

            migrationBuilder.DropColumn(
                name: "AcademicUnitId",
                table: "NoteRequests");

            migrationBuilder.DropColumn(
                name: "UniversityId",
                table: "NoteRequests");
        }
    }
}
