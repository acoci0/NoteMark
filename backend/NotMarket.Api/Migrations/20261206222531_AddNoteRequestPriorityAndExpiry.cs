using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace NotMarket.Api.Migrations
{
    /// <inheritdoc />
    public partial class AddNoteRequestPriorityAndExpiry : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "ExpiredAt",
                table: "NoteRequests",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "ExpiresAt",
                table: "NoteRequests",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "Priority",
                table: "NoteRequests",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.CreateIndex(
                name: "IX_NoteRequests_ExpiresAt",
                table: "NoteRequests",
                column: "ExpiresAt",
                filter: " \"ExpiresAt\" IS NOT NULL AND \"LifecycleStatus\" IN ('Active', 'Paused') ");

            migrationBuilder.AddCheckConstraint(
                name: "CK_NoteRequests_Expiry",
                table: "NoteRequests",
                sql: "(\"ExpiresAt\" IS NULL OR \"ExpiresAt\" > \"CreatedAt\") AND\n(\"ExpiredAt\" IS NULL OR (\"ExpiresAt\" IS NOT NULL AND \"ExpiredAt\" = \"ExpiresAt\" AND \"LifecycleStatus\" IN ('Closed', 'Deleted')))");

            migrationBuilder.AddCheckConstraint(
                name: "CK_NoteRequests_Priority",
                table: "NoteRequests",
                sql: " \"Priority\" IN (0, 1, 2) ");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_NoteRequests_ExpiresAt",
                table: "NoteRequests");

            migrationBuilder.DropCheckConstraint(
                name: "CK_NoteRequests_Expiry",
                table: "NoteRequests");

            migrationBuilder.DropCheckConstraint(
                name: "CK_NoteRequests_Priority",
                table: "NoteRequests");

            migrationBuilder.DropColumn(
                name: "ExpiredAt",
                table: "NoteRequests");

            migrationBuilder.DropColumn(
                name: "ExpiresAt",
                table: "NoteRequests");

            migrationBuilder.DropColumn(
                name: "Priority",
                table: "NoteRequests");
        }
    }
}
