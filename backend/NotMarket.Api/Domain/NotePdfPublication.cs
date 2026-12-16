namespace NotMarket.Api.Domain;

// Durable, bounded staging of immutable bytes for exactly one generation.
public sealed class NotePdfPublication
{
    public Guid AttemptId { get; set; }
    public NotePdfGenerationAttempt Attempt { get; set; } = null!;
    public byte[] Bytes { get; set; } = [];
    public string ModelName { get; set; } = null!;
    public string PromptVersion { get; set; } = null!;
    public string TemplateVersion { get; set; } = null!;
    public string CompilerName { get; set; } = null!;
    public DateTimeOffset CompiledAt { get; set; }
}
