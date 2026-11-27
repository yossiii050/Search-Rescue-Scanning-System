using System.Security.Claims;
using Microsoft.Extensions.Options;

namespace Sar.Authorization.Tests;

public sealed class EvaluatorTests
{
    private static CapabilityEvaluator Evaluator(Action<AuthorizationOptions>? configure = null)
    {
        var options = new AuthorizationOptions
        {
            Bundles =
            {
                ["everything"] = [new() { Capability = "incidents.create" }, new() { Capability = "c2.view" }],
                ["exercise-only"] = [new() { Capability = "incidents.create", Scope = CapabilityScope.Exercise }, new() { Capability = "simulation.manage", Scope = CapabilityScope.Exercise }],
                ["viewer"] = [new() { Capability = "c2.view" }],
            },
        };
        configure?.Invoke(options);
        return new CapabilityEvaluator(Options.Create(options));
    }

    private static ClaimsPrincipal User(params string[] bundles) =>
        new(new ClaimsIdentity(bundles.Select(b => new Claim(SarClaimTypes.Bundle, b)).Append(new Claim(ClaimTypes.Name, "u")), "test"));

    [Fact]
    public void Granted_when_a_bundle_holds_the_capability()
    {
        var decision = Evaluator().Evaluate(User("viewer"), Capabilities.C2View, IncidentScope.None);

        Assert.True(decision.Granted);
        Assert.Null(decision.Reason);
    }

    [Fact]
    public void Denied_when_no_bundle_holds_the_capability()
    {
        var decision = Evaluator().Evaluate(User("viewer"), Capabilities.IncidentsCreate, IncidentScope.None);

        Assert.False(decision.Granted);
        Assert.Equal(DenyReasons.CapabilityMissing, decision.Reason);
    }

    [Fact]
    public void Denied_for_a_principal_without_bundles_or_with_unknown_bundles()
    {
        Assert.Equal(DenyReasons.CapabilityMissing, Evaluator().Evaluate(User(), Capabilities.C2View, IncidentScope.None).Reason);
        Assert.Equal(DenyReasons.CapabilityMissing, Evaluator().Evaluate(User("no-such-bundle"), Capabilities.C2View, IncidentScope.None).Reason);
    }

    [Fact]
    public void Denied_when_not_authenticated()
    {
        var decision = Evaluator().Evaluate(new ClaimsPrincipal(new ClaimsIdentity()), Capabilities.C2View, IncidentScope.None);

        Assert.False(decision.Granted);
        Assert.Equal(DenyReasons.Unauthenticated, decision.Reason);
    }

    [Fact]
    public void Exercise_only_grant_applies_in_an_exercise_incident()
    {
        Assert.True(Evaluator().Evaluate(User("exercise-only"), Capabilities.IncidentsCreate, IncidentScope.Of("exercise")).Granted);
    }

    [Theory]
    [InlineData("real")]
    [InlineData("")]
    [InlineData(null)]
    public void Exercise_only_grant_is_denied_in_a_real_or_unknown_incident(string? mode)
    {
        var decision = Evaluator().Evaluate(User("exercise-only"), Capabilities.SimulationManage, IncidentScope.Of(mode));

        Assert.False(decision.Granted);
        Assert.Equal(DenyReasons.CapabilityMissing, decision.Reason);
        Assert.Equal(DenyReasons.ExerciseScope, decision.RequiredScope);
    }

    [Fact]
    public void Unrestricted_grant_of_another_bundle_wins_over_an_exercise_only_one()
    {
        var decision = Evaluator().Evaluate(User("exercise-only", "everything"), Capabilities.IncidentsCreate, IncidentScope.Of("real"));

        Assert.True(decision.Granted);
    }

    [Fact]
    public void Effective_capabilities_are_the_union_of_all_bundles()
    {
        var evaluator = Evaluator();
        var user = User("viewer", "exercise-only");

        Assert.True(evaluator.Evaluate(user, Capabilities.C2View, IncidentScope.None).Granted);
        Assert.True(evaluator.Evaluate(user, Capabilities.SimulationManage, IncidentScope.Of("exercise")).Granted);
    }

    [Fact]
    public void Capability_names_are_matched_exactly()
    {
        Assert.False(Evaluator().Evaluate(User("viewer"), "c2.view.extra", IncidentScope.None).Granted);
        Assert.False(Evaluator().Evaluate(User("viewer"), "C2.VIEW", IncidentScope.None).Granted);
    }
}
