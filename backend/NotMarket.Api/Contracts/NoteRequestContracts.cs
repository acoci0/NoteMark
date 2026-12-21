namespace NotMarket.Api.Contracts;

public sealed record CreateNoteRequestRequest(
    Guid VerificationId,
    int ClassLevel,
    string CourseName,
    string? Topic,
    string ContentType,
    int? QuestionCount,
    string? AdditionalNotes,
    DateOnly? LessonDateFrom = null,
    DateOnly? LessonDateTo = null,
    string? Priority = null);

public sealed record NoteRequestResponse(
    Guid Id,
    string UniversityName,
    string DepartmentName,
    string CourseName,
    int ClassLevel,
    string Topic,
    string ContentType,
    int? QuestionCount,
    string? AdditionalNotes,
    decimal SuggestedMinPrice,
    decimal SuggestedMaxPrice,
    DateTimeOffset CreatedAt,
    string LifecycleStatus,
    DateOnly? LessonDateFrom,
    DateOnly? LessonDateTo,
    string Priority,
    DateTimeOffset? ExpiresAt,
    DateTimeOffset? ExpiredAt,
    DateTimeOffset? SpotlightUntil);

public sealed record MarketplaceNoteRequestResponse(
    Guid Id,
    string UniversityName,
    string DepartmentName,
    string CourseName,
    int ClassLevel,
    string Topic,
    string ContentType,
    int? QuestionCount,
    string? AdditionalNotes,
    decimal SuggestedMinPrice,
    decimal SuggestedMaxPrice,
    bool HasActiveSubmission,
    DateTimeOffset CreatedAt,
    string LifecycleStatus,
    DateOnly? LessonDateFrom,
    DateOnly? LessonDateTo,
    string Priority,
    DateTimeOffset? ExpiresAt,
    DateTimeOffset? ExpiredAt,
    DateTimeOffset? SpotlightUntil)
{
    public DateTimeOffset? ClosesAt { get; init; }
}

public sealed record ChangeNoteRequestLifecycleRequest(string Status);
