namespace NotMarket.Api.Domain;

public enum NoteRequestPriority
{
    Normal = 0,
    Urgent = 1,
    Priority = 2
}

public static class NoteRequestPriorityPolicy
{
    public const int SpotlightDays = 2;

    public static bool TryParse(string? value, out NoteRequestPriority priority)
    {
        priority = value switch
        {
            "Urgent" => NoteRequestPriority.Urgent,
            "Priority" => NoteRequestPriority.Priority,
            _ => NoteRequestPriority.Normal
        };
        return value is null or "Normal" or "Urgent" or "Priority";
    }

    public static (int Days, decimal Multiplier) For(NoteRequestPriority priority) => priority switch
    {
        NoteRequestPriority.Normal => (14, 1.00m),
        NoteRequestPriority.Urgent => (7, 1.25m),
        NoteRequestPriority.Priority => (3, 1.50m),
        _ => throw new ArgumentOutOfRangeException(nameof(priority))
    };
}
