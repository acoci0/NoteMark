namespace NotMarket.Api.Services;

public enum StudentEligibilityReason
{
    NoActiveMatchingVerification = 0,
    Allowed = 1,
    InvalidSubject = 2,
    InvalidAcademicScope = 3
}

public readonly record struct StudentEligibilityDecision(
    StudentEligibilityReason Reason)
{
    public bool IsAllowed =>
        Reason == StudentEligibilityReason.Allowed;

    public string Code => Reason switch
    {
        StudentEligibilityReason.Allowed =>
            "ALLOWED",

        StudentEligibilityReason.InvalidSubject =>
            "INVALID_SUBJECT",

        StudentEligibilityReason.InvalidAcademicScope =>
            "INVALID_ACADEMIC_SCOPE",

        _ => "NO_ACTIVE_MATCHING_VERIFICATION"
    };
}
