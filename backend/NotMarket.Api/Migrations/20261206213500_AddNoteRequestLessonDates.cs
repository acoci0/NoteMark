using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using NotMarket.Api.Data;

#nullable disable

namespace NotMarket.Api.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261206213500_AddNoteRequestLessonDates")]
public sealed class AddNoteRequestLessonDates : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<DateOnly>(name: "LessonDateFrom", table: "NoteRequests", type: "date", nullable: true);
        migrationBuilder.AddColumn<DateOnly>(name: "LessonDateTo", table: "NoteRequests", type: "date", nullable: true);
        migrationBuilder.AddCheckConstraint(name: "CK_NoteRequests_LessonDateScope", table: "NoteRequests",
            sql: """("LessonDateFrom" IS NULL AND "LessonDateTo" IS NULL) OR ("LessonDateFrom" IS NOT NULL AND "Topic" IS NULL AND ("LessonDateTo" IS NULL OR "LessonDateTo" > "LessonDateFrom"))""");
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropCheckConstraint(name: "CK_NoteRequests_LessonDateScope", table: "NoteRequests");
        migrationBuilder.DropColumn(name: "LessonDateFrom", table: "NoteRequests");
        migrationBuilder.DropColumn(name: "LessonDateTo", table: "NoteRequests");
    }
}
