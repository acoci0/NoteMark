using NotMarket.Api.Domain;

namespace NotMarket.Api.Services;

/// <summary>
/// Central source of active student verification queries.
/// Resource ownership and operation-specific rules remain
/// the responsibility of the relevant application flow.
/// </summary>
public interface IStudentEligibilityService
{
    DateTimeOffset UtcNow { get; }

    IQueryable<StudentVerification> ActiveFor(
        Guid userId,
        DateTimeOffset now);

    IQueryable<StudentVerification> ActiveCanonicalFor(
        Guid userId,
        DateTimeOffset now);

    Task<StudentEligibilityDecision> DecideCanonicalAsync(
        Guid userId,
        AcademicEligibilityScope scope,
        DateTimeOffset now,
        CancellationToken cancellationToken);

    Task<StudentEligibilityDecision> DecideMatchingAsync(
        Guid userId,
        string universityName,
        string departmentName,
        DateTimeOffset now,
        CancellationToken cancellationToken);

    Task<bool> HasCanonicalMatchAsync(
        Guid userId,
        AcademicEligibilityScope scope,
        DateTimeOffset now,
        CancellationToken cancellationToken);

    Task<bool> HasMatchingAsync(
        Guid userId,
        string universityName,
        string departmentName,
        DateTimeOffset now,
        CancellationToken cancellationToken);

    Task<StudentVerification?> FindOwnedActiveAsync(
        Guid userId,
        Guid verificationId,
        DateTimeOffset now,
        CancellationToken cancellationToken);
}
