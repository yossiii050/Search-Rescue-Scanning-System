using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Npgsql;
using Sar.Contracts;
using Sar.Testing;
using SkiaSharp;

namespace Sar.Operations.Api.Tests;

/// <summary>S5-07 (#179): subjects (non-sensitive fields), photo, resolution, visibility tiers (FR-208 to FR-210, FR-1001, ADR-0022).</summary>
[Collection("infrastructure")]
public sealed class SubjectTests(InfrastructureFixture infra)
{
    private static readonly JsonSerializerOptions Json = ContractJson.Options;

    private static StringContent Body(string json) => new(json, Encoding.UTF8, "application/json");

    private static async Task<Guid> OpenAsync(HttpClient client)
    {
        using var response = await client.PostAsync(new Uri("/v1/incidents", UriKind.Relative),
            Body("""{"name":"Subject test","primaryReferencePoint":{"lat":31.01,"lon":34.95},"mode":"exercise"}"""));
        return (await response.Content.ReadFromJsonAsync<IncidentSummary>(Json))!.IncidentId;
    }

    private static Task<HttpResponseMessage> AddAsync(HttpClient client, Guid incident, string json) =>
        client.PostAsync(new Uri($"/v1/incidents/{incident}/subjects", UriKind.Relative), Body(json));

    private static string New(string label = "Unknown", string? extra = null) =>
        $$"""{"displayLabel":"{{label}}","requestId":"{{Guid.NewGuid()}}"{{extra}}}""";

    private static async Task<Sar.Contracts.Subject> AddOkAsync(HttpClient client, Guid incident, string json)
    {
        using var response = await AddAsync(client, incident, json);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<Sar.Contracts.Subject>(Json))!;
    }

    private static Task<HttpResponseMessage> PatchAsync(HttpClient client, Guid id, string json) =>
        client.SendAsync(new HttpRequestMessage(HttpMethod.Patch, new Uri($"/v1/subjects/{id}", UriKind.Relative)) { Content = Body(json) });

    private static Task<HttpResponseMessage> ResolveAsync(HttpClient client, Guid id, string json) =>
        client.PostAsync(new Uri($"/v1/subjects/{id}/resolve", UriKind.Relative), Body(json));

    private static async Task<SubjectList> ListAsync(HttpClient client, Guid incident) =>
        (await client.GetFromJsonAsync<SubjectList>(new Uri($"/v1/incidents/{incident}/subjects", UriKind.Relative), Json))!;

    private static async Task<string?> ReasonOf(HttpResponseMessage response) =>
        JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.GetProperty("reasonCode").GetString();

    private static async Task<LogPage> LogAsync(HttpClient client, Guid id) =>
        (await client.GetFromJsonAsync<LogPage>(new Uri($"/v1/incidents/{id}/log", UriKind.Relative), Json))!;

    private static byte[] Image(SKEncodedImageFormat format, int width, int height)
    {
        using var bitmap = new SKBitmap(width, height);
        using (var canvas = new SKCanvas(bitmap))
        {
            canvas.Clear(SKColors.CornflowerBlue);
            using var paint = new SKPaint { Color = SKColors.OrangeRed };
            canvas.DrawCircle(width / 2f, height / 2f, Math.Min(width, height) / 4f, paint);
        }

        using var image = SKImage.FromBitmap(bitmap);
        return image.Encode(format, 90).ToArray();
    }

    /// <summary>Inserts an EXIF block with a GPS marker string after the JPEG start of image marker, as a phone camera does.</summary>
    private static byte[] WithExif(byte[] jpeg)
    {
        var payload = Encoding.ASCII.GetBytes("Exif\0\0GPSLatitude=31.0123;GPSLongitude=34.9456;MakeXYZ");
        var length = payload.Length + 2;
        return [.. jpeg[..2], 0xFF, 0xE1, (byte)(length >> 8), (byte)(length & 0xFF), .. payload, .. jpeg[2..]];
    }

    private static Task<HttpResponseMessage> PutPhotoAsync(HttpClient client, Guid subject, byte[] bytes, string contentType)
    {
        var content = new ByteArrayContent(bytes);
        content.Headers.ContentType = new MediaTypeHeaderValue(contentType);
        return client.PutAsync(new Uri($"/v1/subjects/{subject}/photo", UriKind.Relative), content);
    }

    // FR-208 AC 2, 3.
    [Fact]
    public async Task A_subject_can_be_added_with_an_unknown_label_and_five_subjects_fit()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);

        var first = await AddOkAsync(client, incident, New("Unknown"));
        for (var i = 1; i < 5; i++)
        {
            await AddOkAsync(client, incident, New($"Subject {i}", ""","firstName":"Dana","age":7,"description":"Red jacket" """.TrimEnd()));
        }

        Assert.Equal(("Unknown", false, 1L), (first.DisplayLabel, first.HasPhoto, first.Version));
        var list = await ListAsync(client, incident);
        Assert.Equal(5, list.Items.Count);
        Assert.False(list.AllSubjectsResolved);
        Assert.Equal(5, (await LogAsync(client, incident)).Items.Count(e => e.Type == "subject-added"));
    }

    [Fact]
    public async Task A_repeated_request_id_returns_the_original_subject_and_the_limit_is_enforced()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra, extra: new() { ["Sar:Operations:Subject:MaxSubjectsPerIncident"] = "5" });
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);
        var body = New("Once");

        var first = await AddOkAsync(client, incident, body);
        var again = await AddOkAsync(client, incident, body);
        for (var i = 0; i < 4; i++)
        {
            await AddOkAsync(client, incident, New($"S{i}"));
        }

        using var sixth = await AddAsync(client, incident, New("Sixth"));

        Assert.Equal(first.SubjectId, again.SubjectId);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, sixth.StatusCode);
        Assert.Equal("subjects.limit-reached", await ReasonOf(sixth));
    }

    [Theory]
    [InlineData("""{"requestId":"7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a02"}""")]
    [InlineData("""{"displayLabel":"  ","requestId":"7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a02"}""")]
    [InlineData("""{"displayLabel":"x","age":200,"requestId":"7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a02"}""")]
    [InlineData("""{"displayLabel":"x","age":-1,"requestId":"7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a02"}""")]
    [InlineData("not json")]
    public async Task An_invalid_subject_is_rejected(string body)
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);

        using var response = await AddAsync(client, incident, body);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Empty((await ListAsync(client, incident)).Items);
    }

    // FR-209 AC 2 (non-sensitive fields): old and new values in the log.
    [Fact]
    public async Task Editing_changes_fields_clears_nulls_logs_old_and_new_and_detects_conflicts()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);
        var subject = await AddOkAsync(client, incident, New("Unknown", ""","age":7,"clothing":"red jacket" """.TrimEnd()));

        using var response = await PatchAsync(client, subject.SubjectId, """{"displayLabel":"Dana","age":null,"clothing":"blue jacket","expectedVersion":1}""");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var edited = (await response.Content.ReadFromJsonAsync<Sar.Contracts.Subject>(Json))!;
        Assert.Equal(("Dana", null, "blue jacket", 2L), (edited.DisplayLabel, edited.Age, edited.Clothing, edited.Version));
        var entry = (await LogAsync(client, incident)).Items[0];
        Assert.Equal("subject-changed", entry.Type);
        var changes = entry.Data.GetProperty("changes").EnumerateArray().ToDictionary(c => c.GetProperty("field").GetString()!);
        Assert.Equal(["age", "clothing", "displayLabel"], changes.Keys.Order());
        Assert.Equal("red jacket", changes["clothing"].GetProperty("old").GetString());
        Assert.Equal("blue jacket", changes["clothing"].GetProperty("new").GetString());

        using var stale = await PatchAsync(client, subject.SubjectId, """{"description":"x","expectedVersion":1}""");
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.Equal("concurrency.version-conflict", await ReasonOf(stale));
    }

    [Theory]
    [InlineData("""{"expectedVersion":1}""")]
    [InlineData("""{"displayLabel":null,"expectedVersion":1}""")]
    [InlineData("""{"age":"seven","expectedVersion":1}""")]
    [InlineData("""{"sensitiveBackground":"x","expectedVersion":1}""")]
    [InlineData("""{"contacts":[],"expectedVersion":1}""")]
    [InlineData("""{"description":"x"}""")]
    public async Task An_invalid_edit_is_rejected_and_sensitive_fields_are_not_accepted_here(string body)
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);
        var subject = await AddOkAsync(client, incident, New());

        using var response = await PatchAsync(client, subject.SubjectId, body);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    // FR-210 AC 1, 2, 4.
    [Fact]
    public async Task Resolving_records_the_outcome_by_whom_and_when_and_never_ends_the_search()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);
        var one = await AddOkAsync(client, incident, New("One"));
        var two = await AddOkAsync(client, incident, New("Two"));

        using var response = await ResolveAsync(client, one.SubjectId, """{"outcome":"found-alive","expectedVersion":1}""");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var resolved = (await response.Content.ReadFromJsonAsync<Sar.Contracts.Subject>(Json))!;
        Assert.Equal("found-alive", resolved.Resolution!.Outcome);
        Assert.False(string.IsNullOrEmpty(resolved.Resolution.ResolvedBy));
        Assert.False((await ListAsync(client, incident)).AllSubjectsResolved); // one of two: the search continues (FR-210 AC 2)

        (await ResolveAsync(client, two.SubjectId, """{"outcome":"found-deceased","expectedVersion":1}""")).EnsureSuccessStatusCode();

        // FR-210 AC 3: the flag tells the C2 to prompt; nothing ends automatically.
        Assert.True((await ListAsync(client, incident)).AllSubjectsResolved);
        var item = (await client.GetFromJsonAsync<IncidentListItem>(new Uri($"/v1/incidents/{incident}", UriKind.Relative), Json))!;
        Assert.Equal(("open", null), (item.Incident.State, item.Incident.SubStatus));
        var entry = (await LogAsync(client, incident)).Items.First(e => e.Type == "subject-resolved");
        Assert.Equal("found-deceased", entry.Data.GetProperty("outcome").GetString());
    }

    [Fact]
    public async Task Resolution_rules_other_needs_text_twice_is_refused_and_unknown_outcomes_are_rejected()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);
        var subject = await AddOkAsync(client, incident, New());

        using var noText = await ResolveAsync(client, subject.SubjectId, """{"outcome":"other","expectedVersion":1}""");
        using var unknown = await ResolveAsync(client, subject.SubjectId, """{"outcome":"vanished","expectedVersion":1}""");
        using var ok = await ResolveAsync(client, subject.SubjectId, """{"outcome":"other","outcomeText":"Went home","expectedVersion":1}""");
        using var again = await ResolveAsync(client, subject.SubjectId, """{"outcome":"found-alive","expectedVersion":2}""");

        Assert.Equal("subject.outcome-text-required", await ReasonOf(noText));
        Assert.Equal("catalog.unknown-code", await ReasonOf(unknown));
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        Assert.Equal("subject.already-resolved", await ReasonOf(again));
    }

    [Theory]
    [InlineData("viewer", HttpStatusCode.Forbidden)]
    [InlineData("ic", HttpStatusCode.OK)]
    [InlineData("controller", HttpStatusCode.OK)]
    [InlineData("casual", HttpStatusCode.Forbidden)]
    public async Task Resolving_needs_the_resolve_capability(string principal, HttpStatusCode expected)
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var owner = factory.ClientFor("ic");
        var incident = await OpenAsync(owner);
        var subject = await AddOkAsync(owner, incident, New());
        using var client = factory.ClientFor(principal);

        using var response = await ResolveAsync(client, subject.SubjectId, """{"outcome":"found-alive","expectedVersion":1}""");

        Assert.Equal(expected, response.StatusCode);
    }

    // FR-208 AC 4 / ADR-0022 rule 12: size and format limits, metadata removed.
    [Fact]
    public async Task A_large_png_is_stored_as_a_jpeg_of_at_most_1024_pixels()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);
        var subject = await AddOkAsync(client, incident, New());

        using var response = await PutPhotoAsync(client, subject.SubjectId, Image(SKEncodedImageFormat.Png, 3000, 2000), "image/png");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var updated = (await response.Content.ReadFromJsonAsync<Sar.Contracts.Subject>(Json))!;
        Assert.Equal((true, 1L, 2L), (updated.HasPhoto, updated.PhotoVersion, updated.Version));
        using var photo = await client.GetAsync(new Uri($"/v1/subjects/{subject.SubjectId}/photo", UriKind.Relative));
        Assert.Equal("image/jpeg", photo.Content.Headers.ContentType?.MediaType);
        Assert.Equal("\"1\"", photo.Headers.ETag?.Tag);
        Assert.True(photo.Headers.CacheControl?.Private);
        Assert.Equal(TimeSpan.FromSeconds(300), photo.Headers.CacheControl?.MaxAge);
        var stored = await photo.Content.ReadAsByteArrayAsync();
        using var decoded = SKBitmap.Decode(stored);
        Assert.Equal((1024, 683), (decoded.Width, decoded.Height));
        Assert.Equal([0xFF, 0xD8], stored[..2]);
    }

    [Fact]
    public async Task A_small_photo_is_not_enlarged_and_a_replacement_bumps_the_photo_version()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);
        var subject = await AddOkAsync(client, incident, New());

        (await PutPhotoAsync(client, subject.SubjectId, Image(SKEncodedImageFormat.Jpeg, 300, 200), "image/jpeg")).EnsureSuccessStatusCode();
        using var again = await PutPhotoAsync(client, subject.SubjectId, Image(SKEncodedImageFormat.Webp, 400, 400), "image/webp");

        Assert.Equal(2, (await again.Content.ReadFromJsonAsync<Sar.Contracts.Subject>(Json))!.PhotoVersion);
        using var decoded = SKBitmap.Decode(await client.GetByteArrayAsync(new Uri($"/v1/subjects/{subject.SubjectId}/photo", UriKind.Relative)));
        Assert.Equal((400, 400), (decoded.Width, decoded.Height));
    }

    // FR-208 AC 4 / K-3: EXIF with GPS never reaches storage.
    [Fact]
    public async Task All_metadata_of_the_uploaded_image_is_removed()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);
        var subject = await AddOkAsync(client, incident, New());
        var upload = WithExif(Image(SKEncodedImageFormat.Jpeg, 640, 480));
        Assert.Contains("GPSLatitude", Encoding.ASCII.GetString(upload), StringComparison.Ordinal); // the test input carries it

        (await PutPhotoAsync(client, subject.SubjectId, upload, "image/jpeg")).EnsureSuccessStatusCode();

        var stored = await client.GetByteArrayAsync(new Uri($"/v1/subjects/{subject.SubjectId}/photo", UriKind.Relative));
        var text = Encoding.ASCII.GetString(stored);
        Assert.DoesNotContain("GPSLatitude", text, StringComparison.Ordinal);
        Assert.DoesNotContain("Exif", text, StringComparison.Ordinal);
        Assert.DoesNotContain("MakeXYZ", text, StringComparison.Ordinal);
        await using var connection = new NpgsqlConnection(factory.ConnectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand("SELECT data FROM subject.photos", connection);
        var raw = (byte[])(await command.ExecuteScalarAsync())!;
        Assert.DoesNotContain("GPSLatitude", Encoding.ASCII.GetString(raw), StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_photo_over_5_mb_of_another_type_or_not_an_image_is_rejected_with_a_reason_code()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);
        var subject = await AddOkAsync(client, incident, New());

        using var tooLarge = await PutPhotoAsync(client, subject.SubjectId, new byte[(5 * 1024 * 1024) + 1], "image/jpeg");
        using var gif = await PutPhotoAsync(client, subject.SubjectId, Encoding.ASCII.GetBytes("GIF89a......"), "image/gif");
        using var text = await PutPhotoAsync(client, subject.SubjectId, Encoding.UTF8.GetBytes("hello"), "text/plain");
        using var garbage = await PutPhotoAsync(client, subject.SubjectId, Encoding.UTF8.GetBytes("this is not an image"), "image/png");
        using var empty = await PutPhotoAsync(client, subject.SubjectId, [], "image/png");

        Assert.Equal((HttpStatusCode.RequestEntityTooLarge, "photo.too-large"), (tooLarge.StatusCode, await ReasonOf(tooLarge)));
        Assert.Equal((HttpStatusCode.UnsupportedMediaType, "photo.unsupported-type"), (gif.StatusCode, await ReasonOf(gif)));
        Assert.Equal("photo.unsupported-type", await ReasonOf(text));
        Assert.Equal((HttpStatusCode.UnprocessableEntity, "photo.undecodable"), (garbage.StatusCode, await ReasonOf(garbage)));
        Assert.Equal("photo.undecodable", await ReasonOf(empty));
        Assert.False((await ListAsync(client, incident)).Items.Single().HasPhoto);
    }

    [Fact]
    public async Task A_photo_can_be_removed_and_is_gone_afterwards_and_the_etag_gives_304()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);
        var subject = await AddOkAsync(client, incident, New());
        (await PutPhotoAsync(client, subject.SubjectId, Image(SKEncodedImageFormat.Png, 50, 50), "image/png")).EnsureSuccessStatusCode();
        using var conditional = new HttpRequestMessage(HttpMethod.Get, new Uri($"/v1/subjects/{subject.SubjectId}/photo", UriKind.Relative));
        conditional.Headers.TryAddWithoutValidation("If-None-Match", "\"1\"");

        using var notModified = await client.SendAsync(conditional);
        using var removed = await client.DeleteAsync(new Uri($"/v1/subjects/{subject.SubjectId}/photo", UriKind.Relative));
        using var gone = await client.GetAsync(new Uri($"/v1/subjects/{subject.SubjectId}/photo", UriKind.Relative));

        Assert.Equal(HttpStatusCode.NotModified, notModified.StatusCode);
        Assert.False((await removed.Content.ReadFromJsonAsync<Sar.Contracts.Subject>(Json))!.HasPhoto);
        Assert.Equal("photo.not-found", await ReasonOf(gone));
        var types = (await LogAsync(client, incident)).Items.Select(e => e.Type).ToArray();
        Assert.Contains("subject-photo-changed", types);
        Assert.Contains("subject-photo-removed", types);
    }

    // FR-1001 AC 1: fields above the caller's tier are omitted, never masked.
    [Fact]
    public async Task Each_tier_sees_only_its_fields_and_only_c2_sees_the_resolution()
    {
        await using var env = await FieldAssignmentTests.Env.StartAsync(infra);
        var factory = env.Factory;
        using var client = factory.ClientFor("ic");
        var incident = env.Incident;
        using var casual = await CasualMemberAsync(env);
        var subject = await AddOkAsync(client, incident,
            New("Dana", ""","firstName":"Dana","lastName":"Cohen","age":7,"description":"Small","clothing":"red jacket","equipment":"backpack","circumstances":"left school" """.TrimEnd()));
        (await ResolveAsync(client, subject.SubjectId, """{"outcome":"found-alive","expectedVersion":1}""")).EnsureSuccessStatusCode();

        async Task<JsonElement> ViewAsync(HttpClient who) =>
            JsonDocument.Parse(await who.GetStringAsync(new Uri($"/v1/incidents/{incident}/subjects", UriKind.Relative))).RootElement;

        var basic = (await ViewAsync(casual)).GetProperty("items")[0]; // subjects.view.basic only
        var extended = (await ViewAsync(factory.ClientFor("viewer"))).GetProperty("items")[0]; // c2-operator: extended tier and c2.view

        Assert.Equal(["age", "description", "displayLabel", "firstName", "hasPhoto", "incidentId", "subjectId", "version"], basic.EnumerateObject().Select(p => p.Name).Order());
        Assert.False(basic.TryGetProperty("resolution", out _));
        Assert.False(basic.TryGetProperty("lastName", out _));
        Assert.Equal("red jacket", extended.GetProperty("clothing").GetString());
        Assert.Equal("Cohen", extended.GetProperty("lastName").GetString());
        Assert.Equal("found-alive", extended.GetProperty("resolution").GetProperty("outcome").GetString());
        Assert.False((await ViewAsync(casual)).TryGetProperty("allSubjectsResolved", out _));
    }

    // FR-1001 AC 2: the mapping is configuration.
    [Fact]
    public async Task Changing_the_tier_of_a_field_by_configuration_changes_who_sees_it()
    {
        await using var env = await FieldAssignmentTests.Env.StartAsync(infra, new() { ["Sar:Operations:Subject:FieldTiers:clothing"] = "basic", ["Sar:Operations:Subject:FieldTiers:age"] = "extended" });
        using var client = env.Factory.ClientFor("ic");
        var incident = env.Incident;
        using var casual = await CasualMemberAsync(env);
        await AddOkAsync(client, incident, New("Dana", ""","age":7,"clothing":"red jacket" """.TrimEnd()));

        var basic = JsonDocument.Parse(await casual.GetStringAsync(new Uri($"/v1/incidents/{incident}/subjects", UriKind.Relative))).RootElement.GetProperty("items")[0];

        Assert.Equal("red jacket", basic.GetProperty("clothing").GetString());
        Assert.False(basic.TryGetProperty("age", out _));
    }

    // FR-1002, FR-1001: a device receives subject data only while its participation permits it.
    [Fact]
    public async Task Field_users_get_subjects_and_photos_only_while_their_participation_permits_it()
    {
        await using var env = await FieldAssignmentTests.Env.StartAsync(infra);
        using var ic = env.Factory.ClientFor("ic");
        var subject = await AddOkAsync(ic, env.Incident, New("Dana", ""","age":7,"clothing":"red jacket" """.TrimEnd()));
        (await PutPhotoAsync(ic, subject.SubjectId, Image(SKEncodedImageFormat.Jpeg, 40, 40), "image/jpeg")).EnsureSuccessStatusCode();
        var list = new Uri($"/v1/incidents/{env.Incident}/subjects", UriKind.Relative);
        var photo = new Uri($"/v1/subjects/{subject.SubjectId}/photo", UriKind.Relative);

        async Task AssertSeesAsync(HttpClient who, string? tier, string what)
        {
            var items = JsonDocument.Parse(await who.GetStringAsync(list)).RootElement.GetProperty("items");
            using var picture = await who.GetAsync(photo);
            if (tier is null)
            {
                Assert.True(items.GetArrayLength() == 0, $"{what}: no subject data");
                Assert.True(picture.StatusCode == HttpStatusCode.NotFound, $"{what}: no photo");
                return;
            }

            Assert.True(items.GetArrayLength() == 1, $"{what}: the subject");
            Assert.True(items[0].TryGetProperty("clothing", out _) == (tier == "extended"), $"{what}: the {tier} tier");
            Assert.True(picture.StatusCode == HttpStatusCode.OK, $"{what}: the photo");
        }

        using var stranger = await env.UserAsync(["trained"]);
        await AssertSeesAsync(stranger, null, "not a participant");

        using var trained = await env.UserAsync(["trained"]);
        var trainedParticipation = await env.JoinAsync(trained);
        await AssertSeesAsync(trained, "extended", "joined");
        foreach (var state in new[] { "scanning", "paused" })
        {
            using var moved = await trained.PostAsync(new Uri($"/v1/participations/{trainedParticipation:D}/state", UriKind.Relative),
                Body($$"""{"targetState":"{{state}}","expectedVersion":{{await env.VersionAsync(trainedParticipation)}}}"""));
            moved.EnsureSuccessStatusCode();
            await AssertSeesAsync(trained, "extended", state);
        }

        await env.EndAsync(trainedParticipation, "release");
        await AssertSeesAsync(trained, null, "checked out");
        using (var ended = await trained.GetAsync(new Uri($"/v1/field/participations/{trainedParticipation:D}", UriKind.Relative)))
        {
            var context = JsonDocument.Parse(await ended.Content.ReadAsStringAsync()).RootElement.GetProperty("incident");
            Assert.False(context.TryGetProperty("searchArea", out _)); // FR-1010
        }

        using var rejected = await env.UserAsync([]);
        var rejectedParticipation = await env.JoinAsync(rejected);
        using (var refused = await ic.PostAsync(new Uri($"/v1/participations/{rejectedParticipation:D}/reject", UriKind.Relative),
            Body($$"""{"reason":"Not now","expectedVersion":{{await env.VersionAsync(rejectedParticipation)}}}""")))
        {
            refused.EnsureSuccessStatusCode();
        }

        await AssertSeesAsync(rejected, null, "rejected");

        using var removed = await env.UserAsync(["trained"]);
        await env.EndAsync(await env.JoinAsync(removed), "remove");
        await AssertSeesAsync(removed, null, "removed");

        using var casual = await env.UserAsync([]);
        var casualParticipation = await env.JoinAsync(casual);
        await AssertSeesAsync(casual, null, "pending approval");
        using (var pending = await casual.GetAsync(new Uri($"/v1/field/participations/{casualParticipation:D}", UriKind.Relative)))
        {
            var context = JsonDocument.Parse(await pending.Content.ReadAsStringAsync()).RootElement.GetProperty("incident");
            Assert.False(context.TryGetProperty("searchArea", out _)); // FR-1002: name and mode only
            Assert.False(context.TryGetProperty("subStatus", out _));
        }

        await env.ApproveAsync(casualParticipation);
        await AssertSeesAsync(casual, "basic", "awaiting team");

        using var lead = await env.UserAsync(["tl-qualified"]);
        await env.TeamAsync(await env.JoinAsync(lead), casualParticipation);
        await AssertSeesAsync(casual, "basic", "casual in a team");
        await AssertSeesAsync(lead, "extended", "team leader");
    }

    private static async Task<HttpClient> CasualMemberAsync(FieldAssignmentTests.Env env)
    {
        var casual = await env.UserAsync([]);
        var participation = await env.JoinAsync(casual);
        await env.ApproveAsync(participation);
        return casual; // awaiting team: the Casual tier (FR-1002)
    }

    [Fact]
    public async Task The_snapshot_carries_subjects_at_the_callers_tier_and_no_sensitive_field_exists_anywhere()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);
        await AddOkAsync(client, incident, New("Dana", ""","clothing":"red jacket" """.TrimEnd()));

        var text = await factory.ClientFor("viewer").GetStringAsync(new Uri($"/v1/c2/incidents/{incident}/operations-snapshot", UriKind.Relative));
        var snapshot = JsonSerializer.Deserialize<OperationsSnapshot>(text, Json)!;

        Assert.Equal("red jacket", Assert.Single(snapshot.Subjects!).Clothing);
        foreach (var forbidden in new[] { "sensitiveBackground", "contacts" })
        {
            Assert.DoesNotContain(forbidden, text, StringComparison.Ordinal);
        }

        await using var connection = new NpgsqlConnection(factory.ConnectionString);
        await connection.OpenAsync();
        await using var columns = new NpgsqlCommand("SELECT count(*) FROM information_schema.columns WHERE table_schema = 'subject' AND (column_name ILIKE '%sensitive%' OR column_name ILIKE '%contact%' OR column_name ILIKE '%background%')", connection);
        Assert.Equal(0L, await columns.ExecuteScalarAsync()); // sensitive fields cannot be stored in operations (FR-1006)
    }

    [Fact]
    public async Task Every_change_is_published_and_a_closed_incident_rejects_changes_and_keeps_its_photos()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);
        var subject = await AddOkAsync(client, incident, New());
        (await PutPhotoAsync(client, subject.SubjectId, Image(SKEncodedImageFormat.Png, 50, 50), "image/png")).EnsureSuccessStatusCode();
        await using (var connection = new NpgsqlConnection(factory.ConnectionString))
        {
            await connection.OpenAsync();
            await using var published = new NpgsqlCommand("SELECT count(*) FROM subject.outbox WHERE payload LIKE '%subject-upserted%'", connection);
            Assert.Equal(2L, await published.ExecuteScalarAsync()); // creation and photo
            await using var close = new NpgsqlCommand("UPDATE incident.incidents SET state = 'closed'", connection);
            await close.ExecuteNonQueryAsync();
        }

        using var add = await AddAsync(client, incident, New("Late"));
        using var edit = await PatchAsync(client, subject.SubjectId, """{"description":"late","expectedVersion":2}""");
        using var resolve = await ResolveAsync(client, subject.SubjectId, """{"outcome":"found-alive","expectedVersion":2}""");
        using var photo = await PutPhotoAsync(client, subject.SubjectId, Image(SKEncodedImageFormat.Png, 50, 50), "image/png");
        using var remove = await client.DeleteAsync(new Uri($"/v1/subjects/{subject.SubjectId}/photo", UriKind.Relative));

        foreach (var response in new[] { add, edit, resolve, photo, remove })
        {
            Assert.Equal("incident.not-open", await ReasonOf(response));
        }

        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync(new Uri($"/v1/subjects/{subject.SubjectId}/photo", UriKind.Relative))).StatusCode);
    }

    [Theory]
    [InlineData("casual", HttpStatusCode.Forbidden)]
    [InlineData("viewer", HttpStatusCode.Created)]
    [InlineData("controller", HttpStatusCode.Created)]
    [InlineData(null, HttpStatusCode.Unauthorized)]
    public async Task Adding_a_subject_needs_the_manage_capability(string? principal, HttpStatusCode expected)
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var owner = factory.ClientFor("ic");
        var incident = await OpenAsync(owner);
        using var client = factory.ClientFor(principal);

        using var response = await AddAsync(client, incident, New());

        Assert.Equal(expected, response.StatusCode);
    }

    [Fact]
    public async Task Subjects_of_two_incidents_are_separate_and_unknown_ones_are_404()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var one = await OpenAsync(client);
        var two = await OpenAsync(client);
        var subject = await AddOkAsync(client, one, New("Only in one"));

        Assert.Single((await ListAsync(client, one)).Items);
        Assert.Empty((await ListAsync(client, two)).Items);
        using var unknown = await PatchAsync(client, Guid.NewGuid(), """{"description":"x","expectedVersion":1}""");
        using var noIncident = await client.GetAsync(new Uri($"/v1/incidents/{Guid.NewGuid()}/subjects", UriKind.Relative));
        using var noPhoto = await client.GetAsync(new Uri($"/v1/subjects/{subject.SubjectId}/photo", UriKind.Relative));
        Assert.Equal("subject.not-found", await ReasonOf(unknown));
        Assert.Equal("incident.not-found", await ReasonOf(noIncident));
        Assert.Equal("photo.not-found", await ReasonOf(noPhoto));
    }
}
