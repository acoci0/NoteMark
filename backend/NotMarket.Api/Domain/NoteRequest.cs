using System.ComponentModel.DataAnnotations;

namespace NotMarket.Api.Domain;

public sealed class NoteRequest
{
    public Guid Id { get; set; } = Guid.NewGuid();

    public Guid BuyerId { get; set; }

    // Nullable during the controlled legacy-data transition.
    // A complete canonical scope is required by the new
    // authorization flow after migration and integration.

    public Guid? UniversityId { get; set; }

    public Guid? AcademicUnitId { get; set; }

    public Guid? AcademicProgramId { get; set; }

    [MaxLength(180)]
    public required string UniversityName { get; set; }

    [MaxLength(180)]
    public required string DepartmentName { get; set; }

    [MaxLength(180)]
    public required string CourseName { get; set; }

    public int ClassLevel { get; set; }

    /*
     * Talebin ders içerisindeki konusu.
     *
     * Legacy kayıtlarla uyumluluk amacıyla
     * nullable bırakılmıştır. Yeni oluşturulan
     * taleplerde zorunludur.
     */
    [MaxLength(180)]
    public string? Topic { get; set; }

    public DateOnly? LessonDateFrom { get; set; }

    // Inclusive end; null means a one-day request.
    public DateOnly? LessonDateTo { get; set; }

    public static string DescribeScope(string? topic, DateOnly? from, DateOnly? to) =>
        from is null ? topic ?? "Belirtilmemiş"
        : to is null ? $"{from:dd.MM.yyyy} tarihli ders"
        : $"{from:dd.MM.yyyy} – {to:dd.MM.yyyy} arası tüm ders notları";

    /*
     * Kullanıcının istediği içerik biçimi:
     *
     * - NoteOnly
     * - DetailedSummary
     * - StudyQuestions
     */
    public NoteRequestContentType?
        ContentType { get; set; }

    /*
     * Yalnızca StudyQuestions seçildiğinde
     * 10, 15, 20, 25 veya 30 olabilir.
     */
    public int? QuestionCount { get; set; }

    /*
     * Kullanıcının talebe eklediği
     * isteğe bağlı açıklama.
     */
    [MaxLength(600)]
    public string? AdditionalNotes { get; set; }

    [MaxLength(1400)]
    public required string CriteriaJson { get; set; }

    public decimal SuggestedMinPrice { get; set; }
    public decimal SuggestedMaxPrice { get; set; }

    // Existing requests and new records are Active by default.
    [MaxLength(16)]
    public string LifecycleStatus { get; set; } = NoteRequestLifecycle.Active;

    public NoteRequestPriority Priority { get; set; } = NoteRequestPriority.Normal;

    // No expiry is assigned retroactively to requests created before this feature.
    public DateTimeOffset? ExpiresAt { get; set; }
    public DateTimeOffset? ExpiredAt { get; set; }

    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;

    public ICollection<NoteSubmission> Submissions { get; set; } = [];
}

public static class NoteRequestLifecycle
{
    public const string Active = "Active";
    public const string Paused = "Paused";
    public const string Closed = "Closed";
    public const string Deleted = "Deleted";
}
