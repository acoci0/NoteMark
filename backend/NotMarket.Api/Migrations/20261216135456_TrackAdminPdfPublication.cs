using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace NotMarket.Api.Migrations
{
    /// <inheritdoc />
    public partial class TrackAdminPdfPublication : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "ApprovalPayloadHash",
                table: "NotePdfGenerationAttempts",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "ConflictingAttemptId",
                table: "NotePdfGenerationAttempts",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "NotePdfPublications",
                columns: table => new
                {
                    AttemptId = table.Column<Guid>(type: "uuid", nullable: false),
                    Bytes = table.Column<byte[]>(type: "bytea", nullable: false),
                    ModelName = table.Column<string>(type: "text", nullable: false),
                    PromptVersion = table.Column<string>(type: "text", nullable: false),
                    TemplateVersion = table.Column<string>(type: "text", nullable: false),
                    CompilerName = table.Column<string>(type: "text", nullable: false),
                    CompiledAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_NotePdfPublications", x => x.AttemptId);
                    table.ForeignKey(
                        name: "FK_NotePdfPublications_NotePdfGenerationAttempts_AttemptId",
                        column: x => x.AttemptId,
                        principalTable: "NotePdfGenerationAttempts",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            // Supabase may grant API roles privileges on new public tables by
            // default. These are backend-only tables, including staged PDF bytes.
            migrationBuilder.Sql("""
                ALTER TABLE public."NotePdfGenerationAttempts" ENABLE ROW LEVEL SECURITY;
                ALTER TABLE public."NotePdfPublications" ENABLE ROW LEVEL SECURITY;
                REVOKE ALL PRIVILEGES ON TABLE
                    public."NotePdfGenerationAttempts", public."NotePdfPublications" FROM PUBLIC;
                DO $client_roles$
                DECLARE client_role text;
                BEGIN
                    FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role']
                    LOOP
                        IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = client_role) THEN
                            EXECUTE format(
                                'REVOKE ALL PRIVILEGES ON TABLE public."NotePdfGenerationAttempts", public."NotePdfPublications" FROM %I',
                                client_role);
                        END IF;
                    END LOOP;
                END
                $client_roles$;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "NotePdfPublications");

            migrationBuilder.DropColumn(
                name: "ApprovalPayloadHash",
                table: "NotePdfGenerationAttempts");

            migrationBuilder.DropColumn(
                name: "ConflictingAttemptId",
                table: "NotePdfGenerationAttempts");
        }
    }
}
