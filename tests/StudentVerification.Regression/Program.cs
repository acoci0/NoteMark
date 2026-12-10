using System.Globalization;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using NotMarket.Api.Contracts;
using NotMarket.Api.Controllers;
using NotMarket.Api.Data;
using NotMarket.Api.Domain;
using NotMarket.Api.Services;

var passed = 0;

async Task Run(
    string name,
    DateTimeOffset now,
    Func<Fixture, Task> test)
{
    await using var fixture = await Fixture.Create(now);

    await test(fixture);

    passed++;

    Console.WriteLine($"PASS {passed:D2}: {name}");
}

var before = DateTimeOffset.Parse(
    "2026-12-09T20:59:59Z");

var after = DateTimeOffset.Parse(
    "2026-12-09T21:00:00Z");

foreach (var instant in new[] { before, after })
{
    var expectedToday = instant == before
        ? new DateOnly(2026, 12, 9)
        : new DateOnly(2026, 12, 10);

    foreach (var age in new[] { 0, 30, 31, -1 })
    {
        await Run(
            $"UTC={instant:O}; Istanbul={expectedToday}; age={age}",
            instant,
            async f =>
            {
                Check.That(
                    f.Clock.Today == expectedToday,
                    "Incorrect Istanbul date");

                var accepted = age is >= 0 and <= 30;
                var issued = expectedToday.AddDays(-age);

                await f.Expect(
                    issued.ToString(
                        "yyyy-MM-dd",
                        CultureInfo.InvariantCulture),
                    f.Pdf("date-boundary"),
                    accepted ? 201 : 400,
                    accepted ? null : "INVALID_DOCUMENT_DATE");
            });
    }
}

await Run("Malformed issue date", after, async f =>
{
    await f.Expect(
        "10.12.2026", f.Pdf("invalid-date"),
        400, "INVALID_DOCUMENT_DATE");
});

await Run("Missing issue date", after, async f =>
{
    await f.Expect(
        null, f.Pdf("missing-date"),
        400, "INVALID_DOCUMENT_DATE");
});

await Run("Missing PDF", after, async f =>
{
    await f.Expect(
        f.Today, null,
        400, "INVALID_DOCUMENT");
});

await Run("Empty PDF", after, async f =>
{
    await f.Expect(
        f.Today, Array.Empty<byte>(),
        400, "INVALID_DOCUMENT");
});

await Run("Invalid PDF content", after, async f =>
{
    await f.Expect(
        f.Today, Encoding.ASCII.GetBytes("Not a PDF"),
        400, "INVALID_DOCUMENT");
});

await Run("Invalid PDF extension", after, async f =>
{
    await f.Expect(
        f.Today, f.Pdf("wrong-extension"),
        400, "INVALID_DOCUMENT",
        fileName: "synthetic.txt");
});

await Run("Oversized PDF", after, async f =>
{
    await f.Expect(
        f.Today, new byte[10 * 1024 * 1024 + 1],
        400, "INVALID_DOCUMENT");
});

await Run("Duplicate PDF", after, async f =>
{
    var pdf = f.Pdf("duplicate");

    await f.Expect(f.Today, pdf, 201);

    await f.Expect(
        f.Today, pdf,
        409, "DUPLICATE_DOCUMENT");
});

await Run("Duplicate PDF across programs", after, async f =>
{
    var pdf = f.Pdf("duplicate-cross-program");

    await f.Expect(f.Today, pdf, 201);

    await f.Expect(
        f.Today, pdf,
        409, "DUPLICATE_DOCUMENT",
        programId: f.OtherProgram.Id);
});

await Run("Pending application with different PDF", after, async f =>
{
    await f.Expect(
        f.Today, f.Pdf("original-pending"), 201);

    await f.Expect(
        f.Today, f.Pdf("different-pending"),
        409, "PENDING_VERIFICATION");
});

await Run("Active approval with different PDF", after, async f =>
{
    await f.Seed(
        VerificationStatus.Approved,
        after.AddDays(10));

    await f.Expect(
        f.Today, f.Pdf("different-active"),
        409, "ACTIVE_VERIFICATION");
});

await Run("Expired approval with different PDF", after, async f =>
{
    await f.Seed(
        VerificationStatus.Approved,
        after.AddSeconds(-1));

    await f.Expect(
        f.Today, f.Pdf("different-expired"), 201);
});

await Run("Approval expiry exactly now", after, async f =>
{
    await f.Seed(
        VerificationStatus.Approved, after);

    await f.Expect(
        f.Today, f.Pdf("expiry-equality"), 201);
});

await Run("Legacy approval without expiry", after, async f =>
{
    await f.Seed(
        VerificationStatus.Approved, null);

    await f.Expect(
        f.Today, f.Pdf("legacy-active"),
        409, "ACTIVE_VERIFICATION");
});

await Run("Active approval in another program", after, async f =>
{
    await f.Seed(
        VerificationStatus.Approved,
        after.AddDays(10),
        f.OtherProgram.Id);

    await f.Expect(
        f.Today, f.Pdf("different-program"), 201);
});

Console.WriteLine();
Console.WriteLine($"EG-01 REGRESSION: {passed}/{passed} PASSED");

sealed class FixedClock(DateTimeOffset instant) : TimeProvider
{
    public override DateTimeOffset GetUtcNow() => instant;
}

static class Check
{
    public static void That(bool condition, string message)
    {
        if (!condition)
            throw new InvalidOperationException(message);
    }
}

sealed class MemoryStorage : IVerificationDocumentStorage
{
    public int SaveCount { get; private set; }

    public Task<string> SaveAsync(
        Guid userId,
        IFormFile file,
        CancellationToken cancellationToken)
    {
        SaveCount++;

        return Task.FromResult(
            $"synthetic/{Guid.NewGuid():N}.pdf");
    }

    public Task<Stream?> OpenReadAsync(
        string relativePath,
        CancellationToken cancellationToken)
        => Task.FromResult<Stream?>(null);

    public Task DeleteAsync(
        string relativePath,
        CancellationToken cancellationToken)
        => Task.CompletedTask;
}

sealed class Fixture : IAsyncDisposable
{
    private readonly AppDbContext db;
    private readonly MemoryStorage storage = new();

    private readonly ApplicationUser user = new()
    {
        Email = "synthetic@example.invalid",
        DisplayName = "Synthetic QA",
        PasswordHash = "not-a-production-password"
    };

    private readonly AcademicUniversity university = new()
    {
        Name = "Synthetic University",
        NormalizedName = "SYNTHETIC UNIVERSITY"
    };

    private readonly AcademicUnit unit;

    private readonly AcademicProgram program;

    public AcademicProgram OtherProgram { get; }

    public VerificationClock Clock { get; }

    public string Today =>
        Clock.Today.ToString(
            "yyyy-MM-dd",
            CultureInfo.InvariantCulture);

    private Fixture(DateTimeOffset now)
    {
        var builder =
            new DbContextOptionsBuilder<AppDbContext>();

        var connection =
            Environment.GetEnvironmentVariable(
                "NOTMARK_EG01_POSTGRES");

        if (string.IsNullOrWhiteSpace(connection))
        {
            builder.UseInMemoryDatabase(
                Guid.NewGuid().ToString());
        }
        else
        {
            var settings =
                new Npgsql.NpgsqlConnectionStringBuilder(
                    connection);

            if (settings.Host != "127.0.0.1")
                throw new InvalidOperationException(
                    "Only isolated local PostgreSQL is allowed.");

            settings.Database =
                $"notmark_eg01_{Guid.NewGuid():N}";

            settings.Pooling = false;

            builder.UseNpgsql(
                settings.ConnectionString);
        }

        db = new AppDbContext(builder.Options);

        Clock = new VerificationClock(new FixedClock(now));

        unit = new AcademicUnit
        {
            UniversityId = university.Id,
            Name = "Synthetic Faculty",
            NormalizedName = "SYNTHETIC FACULTY"
        };

        program = new AcademicProgram
        {
            AcademicUnitId = unit.Id,
            Name = "Synthetic Program",
            NormalizedName = "SYNTHETIC PROGRAM"
        };

        OtherProgram = new AcademicProgram
        {
            AcademicUnitId = unit.Id,
            Name = "Other Program",
            NormalizedName = "OTHER PROGRAM"
        };
    }

    public static async Task<Fixture> Create(
        DateTimeOffset now)
    {
        var f = new Fixture(now);

        if (f.db.Database.IsRelational())
            await f.db.Database.EnsureCreatedAsync();

        f.db.AddRange(
            f.user, f.university, f.unit,
            f.program, f.OtherProgram);

        await f.db.SaveChangesAsync();

        return f;
    }

    public async Task Seed(
        VerificationStatus status,
        DateTimeOffset? expiresAt,
        Guid? programId = null)
    {
        var id = programId ?? program.Id;

        var selected = id == program.Id
            ? program : OtherProgram;

        var hash = Convert.ToHexString(
            SHA256.HashData(Pdf("existing-document")))
            .ToLowerInvariant();

        db.StudentVerifications.Add(new StudentVerification
        {
            UserId = user.Id,
            UniversityId = university.Id,
            AcademicUnitId = unit.Id,
            AcademicProgramId = id,
            UniversityName = university.Name,
            FacultyName = unit.Name,
            DepartmentName = selected.Name,
            DocumentBlobPath = "synthetic/existing.pdf",
            DocumentHash = hash,
            DocumentIssueDate = Clock.Today,
            Status = status,
            ExpiresAt = expiresAt
        });

        await db.SaveChangesAsync();
    }

    private async Task<Dictionary<Guid, string>> Snapshot()
    {
        var rows = await db.StudentVerifications
            .AsNoTracking()
            .ToListAsync();

        return rows.ToDictionary(
            x => x.Id,
            x => $"{x.Status}|{x.ExpiresAt:O}|" +
                 $"{x.DocumentHash}|{x.DocumentBlobPath}|" +
                 $"{x.DocumentIssueDate:yyyy-MM-dd}|" +
                 $"{x.UserId}|{x.AcademicProgramId}");
    }

    public async Task Expect(
        string? date,
        byte[]? data,
        int expectedStatus,
        string? expectedCode = null,
        Guid? programId = null,
        string fileName = "synthetic.pdf")
    {
        var before = await Snapshot();

        var savesBefore = storage.SaveCount;

        using var stream = data is null
            ? null : new MemoryStream(data);

        IFormFile? file = stream is null
            ? null
            : new FormFile(
                stream, 0, stream.Length,
                "Document", fileName);

        var controller = new StudentVerificationsController(
            db,
            storage,
            NullLogger<StudentVerificationsController>.Instance,
            Clock);

        controller.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(
                    new ClaimsIdentity(
                        new[]
                        {
                            new Claim(
                                ClaimTypes.NameIdentifier,
                                user.Id.ToString())
                        },
                        "SyntheticQA"))
            }
        };

        var result = await controller.Upload(
            new StudentVerificationUploadRequest
            {
                UniversityId = university.Id,
                AcademicUnitId = unit.Id,
                AcademicProgramId = programId ?? program.Id,
                DocumentIssueDate = date,
                Document = file
            },
            CancellationToken.None);

        var response = result.Result as ObjectResult;

        Check.That(
            response?.StatusCode == expectedStatus,
            $"Expected HTTP {expectedStatus}, " +
            $"received {response?.StatusCode}");

        if (expectedCode is not null)
        {
            var payload = response!.Value!;

            var code = payload.GetType()
                .GetProperty("code")?
                .GetValue(payload)?.ToString();

            Check.That(
                code == expectedCode,
                $"Expected {expectedCode}, received {code}");

            var message = payload.GetType()
                .GetProperty("message")?
                .GetValue(payload)?.ToString();

            Check.That(
                !string.IsNullOrWhiteSpace(message),
                "Missing error message");

            var fields = payload.GetType().GetProperties()
                .Select(x => x.Name)
                .OrderBy(x => x)
                .ToArray();

            Check.That(
                fields.SequenceEqual(new[] { "code", "message" }),
                "Unexpected error response fields");
        }

        db.ChangeTracker.Clear();

        var after = await Snapshot();

        var expectedNewRows =
            expectedStatus == 201 ? 1 : 0;

        Check.That(
            after.Count == before.Count + expectedNewRows,
            "Unexpected database row count");

        Check.That(
            storage.SaveCount == savesBefore + expectedNewRows,
            "Unexpected storage write count");

        foreach (var previous in before)
        {
            Check.That(
                after.TryGetValue(previous.Key, out var value)
                && value == previous.Value,
                "Existing verification was modified");
        }

        if (expectedStatus == 201)
        {
            var created = await db.StudentVerifications
                .AsNoTracking()
                .SingleAsync(x => !before.Keys.Contains(x.Id));

            Check.That(
                created.Status == VerificationStatus.Pending,
                "New verification must be Pending");

            Check.That(
                created.DocumentIssueDate ==
                DateOnly.ParseExact(
                    date!, "yyyy-MM-dd",
                    CultureInfo.InvariantCulture),
                "Incorrect persisted issue date");
        }
    }

    public byte[] Pdf(string label)
    {
        var content =
            $"BT /F1 18 Tf 72 720 Td (Synthetic QA {label}) Tj ET";

        var objects = new[]
        {
            "<< /Type /Catalog /Pages 2 0 R >>",
            "<< /Type /Pages /Kids [4 0 R] /Count 1 >>",
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
            "<< /Type /Page /Parent 2 0 R " +
            "/MediaBox [0 0 612 792] " +
            "/Resources << /Font << /F1 3 0 R >> >> " +
            "/Contents 5 0 R >>",
            $"<< /Length {Encoding.ASCII.GetByteCount(content)} >>\n" +
            $"stream\n{content}\nendstream"
        };

        var pdf = new StringBuilder("%PDF-1.4\n");

        var offsets = new List<int>();

        for (var i = 0; i < objects.Length; i++)
        {
            offsets.Add(pdf.Length);

            pdf.Append(
                $"{i + 1} 0 obj\n{objects[i]}\nendobj\n");
        }

        var xref = pdf.Length;

        pdf.Append(
            $"xref\n0 {objects.Length + 1}\n0000000000 65535 f \n");

        foreach (var offset in offsets)
            pdf.Append($"{offset:D10} 00000 n \n");

        pdf.Append(
            $"trailer\n<< /Size {objects.Length + 1} " +
            $"/Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n");

        return Encoding.ASCII.GetBytes(pdf.ToString());
    }

    public ValueTask DisposeAsync() => db.DisposeAsync();
}
