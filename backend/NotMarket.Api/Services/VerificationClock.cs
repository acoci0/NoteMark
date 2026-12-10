namespace NotMarket.Api.Services;

public sealed class VerificationClock(TimeProvider timeProvider)
{
    private static readonly TimeZoneInfo IstanbulTimeZone =
        TimeZoneInfo.FindSystemTimeZoneById("Europe/Istanbul");

    public DateTimeOffset UtcNow =>
        timeProvider.GetUtcNow();

    public DateOnly GetIstanbulDate(DateTimeOffset instant)
    {
        var local = TimeZoneInfo.ConvertTime(
            instant,
            IstanbulTimeZone);

        return DateOnly.FromDateTime(local.DateTime);
    }

    public DateOnly Today =>
        GetIstanbulDate(UtcNow);
}
