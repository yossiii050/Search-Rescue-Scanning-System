using Sar.Identity.Application;
using Sar.Identity.Domain;

namespace Sar.Identity.Application.Tests;

public sealed class IdentityEventsTests
{
    private static readonly DateTimeOffset Now = new(2026, 11, 26, 12, 0, 0, TimeSpan.Zero);

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void The_qualifications_event_carries_the_state_and_the_warning_flag(bool flag)
    {
        var profile = UserProfile.Provision(Guid.NewGuid(), "Dana", "+972501234567", Now) with { QualificationCodes = ["trained"] };

        var envelope = IdentityEvents.UserQualificationsChanged(profile, Now, flag);

        Assert.Equal("sar.identity.user-qualifications-changed.v1", envelope.Type);
        Assert.Equal(flag, envelope.Data.GetProperty("tlQualifiedRevokedWhileAppointed").GetBoolean());
        Assert.Equal("trained", envelope.Data.GetProperty("trustLevel").GetString());
        Assert.Equal(profile.UserId, envelope.Data.GetProperty("userId").GetGuid());
    }
}
