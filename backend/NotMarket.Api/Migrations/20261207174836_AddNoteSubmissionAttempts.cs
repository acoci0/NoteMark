using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace NotMarket.Api.Migrations
{
    /// <inheritdoc />
    public partial class AddNoteSubmissionAttempts : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "NoteSubmissionAttempts",
                columns: table => new
                {
                    SellerId = table.Column<Guid>(type: "uuid", nullable: false),
                    RequestId = table.Column<Guid>(type: "uuid", nullable: false),
                    Key = table.Column<Guid>(type: "uuid", nullable: false),
                    SubmissionId = table.Column<Guid>(type: "uuid", nullable: true),
                    CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_NoteSubmissionAttempts", x => new { x.SellerId, x.RequestId, x.Key });
                    table.ForeignKey(
                        name: "FK_NoteSubmissionAttempts_NoteRequests_RequestId",
                        column: x => x.RequestId,
                        principalTable: "NoteRequests",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_NoteSubmissionAttempts_NoteSubmissions_SubmissionId",
                        column: x => x.SubmissionId,
                        principalTable: "NoteSubmissions",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "FK_NoteSubmissionAttempts_Users_SellerId",
                        column: x => x.SellerId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "UX_NoteSubmissions_ActiveSellerRequest",
                table: "NoteSubmissions",
                columns: new[] { "SellerId", "RequestId" },
                unique: true,
                filter: "\"Status\" IN ('Uploaded','AiReview','ManualReview','Approved','PdfGeneration','PdfGenerating','PdfGenerationFailed')");

            migrationBuilder.CreateIndex(
                name: "IX_NoteSubmissionAttempts_RequestId",
                table: "NoteSubmissionAttempts",
                column: "RequestId");

            migrationBuilder.CreateIndex(
                name: "IX_NoteSubmissionAttempts_SubmissionId",
                table: "NoteSubmissionAttempts",
                column: "SubmissionId",
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "NoteSubmissionAttempts");

            migrationBuilder.DropIndex(
                name: "UX_NoteSubmissions_ActiveSellerRequest",
                table: "NoteSubmissions");

        }
    }
}
