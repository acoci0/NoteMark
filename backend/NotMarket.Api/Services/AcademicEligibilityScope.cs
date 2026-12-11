namespace NotMarket.Api.Services;

public readonly record struct AcademicEligibilityScope(
    Guid UniversityId,
    Guid AcademicUnitId,
    Guid AcademicProgramId)
{
    public bool IsComplete =>
        UniversityId != Guid.Empty &&
        AcademicUnitId != Guid.Empty &&
        AcademicProgramId != Guid.Empty;
}
