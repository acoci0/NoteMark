using Microsoft.EntityFrameworkCore;
using NotMarket.Api.Data;
using NotMarket.Api.Domain;

namespace NotMarket.Api.Services;

public sealed class StudentEligibilityService(
    AppDbContext db,
    VerificationClock clock)
    : IStudentEligibilityService
{
    public DateTimeOffset UtcNow => clock.UtcNow;

    public IQueryable<StudentVerification> ActiveFor(
        Guid userId,
        DateTimeOffset now)
    {
        return db.StudentVerifications
            .AsNoTracking()
            .Where(x =>
                x.UserId == userId &&
                x.Status == VerificationStatus.Approved &&
                (x.ExpiresAt == null || x.ExpiresAt > now));
    }

    public IQueryable<StudentVerification> ActiveCanonicalFor(
        Guid userId,
        DateTimeOffset now)
    {
        return ActiveFor(userId, now)
            .Where(v =>
                userId != Guid.Empty &&
                v.UniversityId != null &&
                v.AcademicUnitId != null &&
                v.AcademicProgramId != null &&
                v.UniversityId != Guid.Empty &&
                v.AcademicUnitId != Guid.Empty &&
                v.AcademicProgramId != Guid.Empty &&
                db.AcademicPrograms.Any(p =>
                    p.Id == v.AcademicProgramId &&
                    p.AcademicUnitId == v.AcademicUnitId &&
                    p.AcademicUnit.UniversityId ==
                        v.UniversityId));
    }

    public async Task<StudentEligibilityDecision> DecideCanonicalAsync(
        Guid userId,
        AcademicEligibilityScope scope,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();

        if (userId == Guid.Empty)
            return new(StudentEligibilityReason.InvalidSubject);

        if (!scope.IsComplete)
            return new(StudentEligibilityReason.InvalidAcademicScope);

        var allowed = await HasCanonicalMatchAsync(
            userId, scope, now, cancellationToken);

        return new(allowed
            ? StudentEligibilityReason.Allowed
            : StudentEligibilityReason.NoActiveMatchingVerification);
    }

    public async Task<StudentEligibilityDecision> DecideMatchingAsync(
        Guid userId,
        string universityName,
        string departmentName,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();

        if (userId == Guid.Empty)
            return new(StudentEligibilityReason.InvalidSubject);

        var allowed = await HasMatchingAsync(
            userId,
            universityName,
            departmentName,
            now,
            cancellationToken);

        return new(allowed
            ? StudentEligibilityReason.Allowed
            : StudentEligibilityReason.NoActiveMatchingVerification);
    }

    public Task<bool> HasCanonicalMatchAsync(
        Guid userId,
        AcademicEligibilityScope scope,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();

        if (userId == Guid.Empty || !scope.IsComplete)
            return Task.FromResult(false);

        return ActiveCanonicalFor(userId, now).AnyAsync(
            verification =>
                verification.UniversityId ==
                    scope.UniversityId &&
                verification.AcademicUnitId ==
                    scope.AcademicUnitId &&
                verification.AcademicProgramId ==
                    scope.AcademicProgramId,
            cancellationToken);
    }

    public Task<bool> HasMatchingAsync(
        Guid userId,
        string universityName,
        string departmentName,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        return ActiveFor(userId, now)
            .AnyAsync(x =>
                x.UniversityName == universityName &&
                x.DepartmentName == departmentName,
                cancellationToken);
    }

    public Task<StudentVerification?> FindOwnedActiveAsync(
        Guid userId,
        Guid verificationId,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        return ActiveFor(userId, now)
            .SingleOrDefaultAsync(
                x => x.Id == verificationId,
                cancellationToken);
    }
}
