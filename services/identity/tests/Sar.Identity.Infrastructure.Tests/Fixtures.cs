using Sar.Testing;

namespace Sar.Identity.Infrastructure.Tests;

[CollectionDefinition("infrastructure")]
public sealed class InfrastructureTestGroup : ICollectionFixture<InfrastructureFixture>, ICollectionFixture<KeycloakFixture>;
