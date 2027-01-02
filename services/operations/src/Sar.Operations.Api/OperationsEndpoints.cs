using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Sar.Authorization;
using Sar.Authorization.Identity;
using Sar.Contracts;
using Sar.Operations.Alerts.Contracts;
using Sar.Operations.EventLog.Contracts;
using Sar.Operations.Incident.Contracts;
using Sar.Operations.Kernel;
using Sar.Operations.Participation.Contracts;
using Sar.Operations.Subject.Contracts;
using Sar.Operations.Tasking.Contracts;
using ParticipationModel = Sar.Contracts.Participation;

namespace Sar.Operations.Api;

internal static partial class OperationsEndpoints
{
    public static IEndpointRouteBuilder MapOperationsEndpoints(this IEndpointRouteBuilder endpoints)
    {
        // POST /v1/incidents (ICD-004 section 1.2). The capability scope is the requested mode, which is in the body,
        // so the handler checks the capability itself after parsing (the endpoint only declares it).
        endpoints.MapPost("/v1/incidents", OpenIncidentAsync).DeclareCapability(Capabilities.IncidentsCreate);

        // Sprint 5 (ICD-004 v0.4 section 1.8): list, lookup, edit, search area, catalogs.
        endpoints.MapGet("/v1/incidents", ListIncidentsAsync).RequireCapability(Capabilities.IncidentsView);
        endpoints.MapGet("/v1/incidents/{incidentId:guid}", GetIncidentAsync).RequireCapability(Capabilities.IncidentsView);
        endpoints.MapPatch("/v1/incidents/{incidentId:guid}", EditIncidentAsync).DeclareCapability(Capabilities.IncidentsEdit);
        endpoints.MapPut("/v1/incidents/{incidentId:guid}/search-area", ChangeSearchAreaAsync).DeclareCapability(Capabilities.IncidentsSearchareaEdit);
        endpoints.MapPost("/v1/incidents/{incidentId:guid}/end-search", EndSearchAsync).DeclareCapability(Capabilities.IncidentsEndsearch);
        endpoints.MapPost("/v1/incidents/{incidentId:guid}/disconnect", DisconnectIncidentAsync).DeclareCapability(Capabilities.IncidentsKillswitch); // ICD-004 section 1.23
        endpoints.MapGet("/v1/incidents/{incidentId:guid}/accountability", GetAccountabilityAsync).DeclareCapability(Capabilities.AccountabilityView);
        endpoints.MapPost("/v1/incidents/{incidentId:guid}/close", CloseIncidentAsync).DeclareCapability(Capabilities.IncidentsClose);
        endpoints.MapGet("/v1/catalogs", GetCatalogs).RequireCapability(Capabilities.C2View);
        MapAlertEndpoints(endpoints);

        // Subjects and photos (ICD-004 section 1.10): non-sensitive fields only; sensitive fields live in subject-vault (ADR-0022).
        endpoints.MapGet("/v1/incidents/{incidentId:guid}/subjects", ListSubjectsAsync).DeclareCapability(Capabilities.SubjectsViewBasic);
        endpoints.MapPost("/v1/incidents/{incidentId:guid}/subjects", AddSubjectAsync).DeclareCapability(Capabilities.SubjectsManage);
        endpoints.MapPatch("/v1/subjects/{subjectId:guid}", EditSubjectAsync).DeclareCapability(Capabilities.SubjectsManage);
        endpoints.MapPost("/v1/subjects/{subjectId:guid}/resolve", ResolveSubjectAsync).DeclareCapability(Capabilities.SubjectsResolve);
        endpoints.MapPut("/v1/subjects/{subjectId:guid}/photo", PutPhotoAsync).DeclareCapability(Capabilities.SubjectsManage);
        endpoints.MapDelete("/v1/subjects/{subjectId:guid}/photo", DeletePhotoAsync).DeclareCapability(Capabilities.SubjectsManage);
        endpoints.MapGet("/v1/subjects/{subjectId:guid}/photo", GetPhotoAsync).DeclareCapability(Capabilities.SubjectsViewBasic);

        // Reference points (ICD-004 section 1.9): the capability scope is the incident's mode, known after the lookup.
        endpoints.MapPost("/v1/incidents/{incidentId:guid}/reference-points", AddReferencePointAsync).DeclareCapability(Capabilities.IncidentsRefpointsManage);
        endpoints.MapPatch("/v1/reference-points/{referencePointId:guid}", EditReferencePointAsync).DeclareCapability(Capabilities.IncidentsRefpointsManage);

        // ICD-004 sections 1.3 and 1.4: simulated participations and their state (capability simulation.manage, scope E).
        endpoints.MapPost("/v1/incidents/{incidentId:guid}/simulated-participations", CreateSimulatedParticipationAsync).DeclareCapability(Capabilities.SimulationManage);
        endpoints.MapGet("/v1/field/incidents", ListFieldIncidentsAsync).DeclareCapability(Capabilities.IncidentsJoin);
        endpoints.MapPost("/v1/incidents/{incidentId:guid}/participations", JoinIncidentAsync).DeclareCapability(Capabilities.IncidentsJoin);
        endpoints.MapGet("/v1/field/participations/{participationId:guid}", GetFieldParticipationAsync).DeclareCapability(Capabilities.IncidentsJoin); // ICD-004 section 1.21 (S9-02)
        endpoints.MapPost("/v1/participations/{participationId:guid}/state", ChangeParticipationStateAsync).DeclareCapability(Capabilities.ScanOperate);

        // ICD-004 section 1.16 (v0.5): tasks.
        endpoints.MapPost("/v1/incidents/{incidentId:guid}/tasks", (Guid incidentId, HttpContext http, ITaskService s, Sar.Operations.Incident.Contracts.IIncidentDirectory d, CancellationToken ct) =>
            ManageTaskAsync<CreateTaskRequest>(http, d, Capabilities.TasksManage, _ => Task.FromResult<Guid?>(incidentId), (r, a) => s.CreateAsync(incidentId, r, a, ct), ct, created: true)).DeclareCapability(Capabilities.TasksManage);
        endpoints.MapPatch("/v1/tasks/{taskId:guid}", (Guid taskId, HttpContext http, ITaskService s, Sar.Operations.Incident.Contracts.IIncidentDirectory d, CancellationToken ct) =>
            ManageTaskAsync<EditTaskRequest>(http, d, Capabilities.TasksManage, async c => (await s.FindAsync(taskId, c).ConfigureAwait(false))?.IncidentId, (r, a) => s.EditAsync(taskId, r, a, ct), ct)).DeclareCapability(Capabilities.TasksManage);
        endpoints.MapPost("/v1/tasks/{taskId:guid}/close", (Guid taskId, HttpContext http, ITaskService s, Sar.Operations.Incident.Contracts.IIncidentDirectory d, CancellationToken ct) =>
            ManageTaskAsync<CloseTaskRequest>(http, d, Capabilities.TasksManage, async c => (await s.FindAsync(taskId, c).ConfigureAwait(false))?.IncidentId, (r, a) => s.CloseAsync(taskId, r, a, ct), ct)).DeclareCapability(Capabilities.TasksManage);
        endpoints.MapPost("/v1/tasks/{taskId:guid}/suspend", (Guid taskId, HttpContext http, ITaskService s, Sar.Operations.Incident.Contracts.IIncidentDirectory d, CancellationToken ct) =>
            ManageTaskAsync<SuspendTaskRequest>(http, d, Capabilities.TasksManage, async c => (await s.FindAsync(taskId, c).ConfigureAwait(false))?.IncidentId, (r, a) => s.SuspendAsync(taskId, r, a, ct), ct)).DeclareCapability(Capabilities.TasksManage);

        // ICD-004 section 1.17 (v0.5): assignments.
        endpoints.MapPost("/v1/tasks/{taskId:guid}/assignments", (Guid taskId, HttpContext http, ITaskService s, Sar.Operations.Incident.Contracts.IIncidentDirectory d, CancellationToken ct) =>
            ManageTaskAsync<AssignTaskRequest>(http, d, Capabilities.TasksManage, async c => (await s.FindAsync(taskId, c).ConfigureAwait(false))?.IncidentId, (r, a) => s.AssignAsync(taskId, r, a, ct), ct)).DeclareCapability(Capabilities.TasksManage);
        endpoints.MapPost("/v1/assignments/{assignmentId:guid}/cancel", (Guid assignmentId, HttpContext http, ITaskService s, Sar.Operations.Incident.Contracts.IIncidentDirectory d, CancellationToken ct) =>
            ManageTaskAsync<CancelAssignmentRequest>(http, d, Capabilities.TasksManage, async c => (await s.FindAssignmentAsync(assignmentId, c).ConfigureAwait(false))?.IncidentId, (r, a) => s.CancelAssignmentAsync(assignmentId, r, a, ct), ct, notFoundReason: TaskReasonCodes.AssignmentNotFound)).DeclareCapability(Capabilities.TasksManage);
        endpoints.MapPost("/v1/assignments/{assignmentId:guid}/response", (Guid assignmentId, HttpContext http, ITaskService s, Sar.Operations.Incident.Contracts.IIncidentDirectory d, IParticipationService p, ITeamDirectory teams, IParticipationTasking working, CancellationToken ct) =>
            RespondAsAsync<RespondToAssignmentRequest>(assignmentId, http, s, d, p, teams, working, outcome: false, (r, a) => s.RespondAsync(assignmentId, r, a, ct), ct)).DeclareCapability(Capabilities.TasksRespond);
        endpoints.MapPost("/v1/assignments/{assignmentId:guid}/outcome", (Guid assignmentId, HttpContext http, ITaskService s, Sar.Operations.Incident.Contracts.IIncidentDirectory d, IParticipationService p, ITeamDirectory teams, IParticipationTasking working, CancellationToken ct) =>
            RespondAsAsync<ReportOutcomeRequest>(assignmentId, http, s, d, p, teams, working, outcome: true, (r, a) => s.ReportOutcomeAsync(assignmentId, r, a, ct), ct)).DeclareCapability(Capabilities.TasksRespond);

        // ICD-004 section 1.15 (v0.5): teams.
        endpoints.MapPost("/v1/incidents/{incidentId:guid}/teams", (Guid incidentId, HttpContext http, ITeamService s, Sar.Operations.Incident.Contracts.IIncidentDirectory d, CancellationToken ct) =>
            ManageTeamAsync<CreateTeamRequest>(http, d, Capabilities.TeamsManage, _ => Task.FromResult<Guid?>(incidentId), (r, a) => s.CreateAsync(incidentId, r, a, ct), ct, created: true)).DeclareCapability(Capabilities.TeamsManage);
        endpoints.MapPatch("/v1/teams/{teamId:guid}", (Guid teamId, HttpContext http, ITeamService s, Sar.Operations.Incident.Contracts.IIncidentDirectory d, CancellationToken ct) =>
            ManageTeamAsync<EditTeamRequest>(http, d, Capabilities.TeamsManage, async c => (await s.FindAsync(teamId, c).ConfigureAwait(false))?.IncidentId, (r, a) => s.EditAsync(teamId, r, a, ct), ct)).DeclareCapability(Capabilities.TeamsManage);
        endpoints.MapPut("/v1/teams/{teamId:guid}/leader", (Guid teamId, HttpContext http, ITeamService s, Sar.Operations.Incident.Contracts.IIncidentDirectory d, CancellationToken ct) =>
            ManageTeamAsync<AppointLeaderRequest>(http, d, Capabilities.TeamsManage, async c => (await s.FindAsync(teamId, c).ConfigureAwait(false))?.IncidentId, (r, a) => s.AppointLeaderAsync(teamId, r, a, ct), ct)).DeclareCapability(Capabilities.TeamsManage);
        endpoints.MapPost("/v1/teams/{teamId:guid}/invitations", (Guid teamId, HttpContext http, ITeamService s, Sar.Operations.Incident.Contracts.IIncidentDirectory d, CancellationToken ct) =>
            ManageTeamAsync<InviteToTeamRequest>(http, d, Capabilities.TeamsInvite, async c => (await s.FindAsync(teamId, c).ConfigureAwait(false))?.IncidentId, (r, a) => s.InviteAsync(teamId, r, a, ct), ct)).DeclareCapability(Capabilities.TeamsInvite);
        endpoints.MapPost("/v1/team-invitations/{invitationId:guid}/response", (Guid invitationId, HttpContext http, ITeamService s, Sar.Operations.Incident.Contracts.IIncidentDirectory d, CancellationToken ct) =>
            RespondToInvitationAsync(invitationId, http, s, d, ct)).DeclareCapability(Capabilities.IncidentsJoin);
        endpoints.MapPut("/v1/participations/{participationId:guid}/team", (Guid participationId, HttpContext http, ITeamService s, IParticipationService p, Sar.Operations.Incident.Contracts.IIncidentDirectory d, CancellationToken ct) =>
            ManageTeamAsync<ChangeParticipationTeamRequest>(http, d, Capabilities.TeamsManage, async c => (await p.FindAsync(participationId, c).ConfigureAwait(false))?.IncidentId, (r, a) => s.MoveParticipationAsync(participationId, r, a, ct), ct, notFoundReason: ParticipationReasonCodes.NotFound)).DeclareCapability(Capabilities.TeamsManage);

        // ICD-004 section 1.14 (v0.5): participation management by C2.
        endpoints.MapGet("/v1/field/participations/{participationId:guid}/roster", async (Guid participationId, HttpContext http, IParticipationService s, ITeamService teams, IAlertSnapshotSource alerts, Sar.Operations.Incident.Contracts.IIncidentDirectory incidents, IEnumerable<ITaskSnapshotSource> taskSources, IParticipationContacts contacts, CancellationToken ct) =>
        {
            var (led, failure) = await LedTeamAsync(participationId, http, s, teams, ct).ConfigureAwait(false);
            if (failure is not null)
            {
                return failure;
            }

            var members = await teams.ListRosterAsync(led!.TeamId, ct).ConfigureAwait(false);
            // FR-1004: the leader's own team only, so the numbers of the roster and of no one else.
            var phones = await contacts.PhonesAsync([.. members.Select(m => m.ParticipationId)], ct).ConfigureAwait(false);
            // FR-408: a leader reports for a member, so the member's own accepted assignment goes with the roster.
            var own = new Dictionary<Guid, FieldMemberAssignment>();
            foreach (var source in taskSources)
            {
                foreach (var task in await source.GetTasksAsync(led.IncidentId, ct).ConfigureAwait(false))
                {
                    foreach (var item in task.Assignments.Where(a => a.State == "accepted" && a.Assignee.Kind == "participation"))
                    {
                        own[item.Assignee.Id] = new FieldMemberAssignment { AssignmentId = item.AssignmentId, TaskName = task.Name, TaskVersion = task.Version };
                    }
                }
            }

            var alertsOpen = (await alerts.GetAlertsAsync(led.IncidentId, new AlertViewer(false), ct).ConfigureAwait(false))
                .Where(a => a.State != "resolved" && a.ParticipationId is not null)
                .ToList();
            var open = alertsOpen.ToLookup(a => a.Type, a => a.ParticipationId!.Value);
            var distressed = open["sos"].ToHashSet();
            var batteryCrossedAt = alertsOpen.Where(a => a.Type == "battery-critical")
                .GroupBy(a => a.ParticipationId!.Value)
                .ToDictionary(g => g.Key, g => g.Max(CrossedAt));
            var criticalBatteryPct = (await incidents.FindAsync(led.IncidentId, ct).ConfigureAwait(false))?.Settings.CriticalBatteryPct;
            return Results.Json(
                new FieldRoster
                {
                    Items = [.. members.Where(m => m.ParticipationId != participationId).Select(m => new FieldRosterMember
                    {
                        ParticipationId = m.ParticipationId,
                        DisplayName = m.DisplayName,
                        State = m.State,
                        Phone = phones.GetValueOrDefault(m.ParticipationId),
                        CommStatus = m.CommStatus,
                        InDistress = distressed.Contains(m.ParticipationId),
                        // The same rule that ends the Battery critical state in telemetry: charging, or a level above the critical one, in a report
                        // newer than the event (FR-511 AC 3). Without such a report, and for a device that reports no level, the open alert decides:
                        // no report flows while paused.
                        BatteryCritical = IsBatteryCritical(m, batteryCrossedAt.TryGetValue(m.ParticipationId, out var crossedAt) ? crossedAt : null, (int?)criticalBatteryPct),
                        LowAccuracy = m.LowAccuracy,
                        Position = m is { Lat: { } lat, Lon: { } lon, HorizontalAccuracyM: { } accuracy } ? new PriorityPosition { Lat = lat, Lon = lon, HorizontalAccuracyM = accuracy } : null,
                        PositionTime = m.PositionTime,
                        TaskId = m.TaskId,
                        Assignment = own.GetValueOrDefault(m.ParticipationId),
                    })],
                },
                ContractJson.Options);
        }).DeclareCapability(Capabilities.ParticipantsApprove);

        endpoints.MapPut("/v1/field/participations/{participationId:guid}/task-distribution", async (Guid participationId, HttpContext http, IParticipationService s, ITeamService teams, ITaskService tasks, CancellationToken ct) =>
        {
            var (led, failure) = await LedTeamAsync(participationId, http, s, teams, ct).ConfigureAwait(false);
            if (failure is not null)
            {
                return failure;
            }

            var request = await ReadAsync<FieldTaskDistributionRequest>(http, ct).ConfigureAwait(false);
            if (request is null)
            {
                return Problem(400, IncidentReasonCodes.SchemaInvalid);
            }

            var result = await tasks.DistributeAsync(request.AssignmentId, led!.TeamId, participationId, request.ParticipationId, request.OnTask, request.ExpectedVersion, ActorOf(http), ct).ConfigureAwait(false);
            return result.Task is not null ? Results.NoContent() : ToResult(result, created: false);
        }).DeclareCapability(Capabilities.TasksDistribute);

        // FR-310, ICD-004 section 1.22: the Team Leader invites by the appointment, into the own team only.
        endpoints.MapGet("/v1/field/participations/{participationId:guid}/invitable-participants", async (Guid participationId, HttpContext http, IParticipationService s, ITeamService teams, CancellationToken ct) =>
        {
            var (led, failure) = await LedTeamAsync(participationId, http, s, teams, ct).ConfigureAwait(false);
            if (failure is not null)
            {
                return failure;
            }

            var list = await teams.ListInvitableAsync(led!.TeamId, ct).ConfigureAwait(false);
            return list is null ? Problem(404, ParticipationReasonCodes.NotFound) : Results.Json(list, ContractJson.Options);
        }).DeclareCapability(Capabilities.TeamsInvite);
        endpoints.MapPost("/v1/field/participations/{participationId:guid}/invitations", async (Guid participationId, HttpContext http, IParticipationService s, ITeamService teams, CancellationToken ct) =>
        {
            var (led, failure) = await LedTeamAsync(participationId, http, s, teams, ct).ConfigureAwait(false);
            if (failure is not null)
            {
                return failure;
            }

            var request = await ReadAsync<InviteToTeamRequest>(http, ct).ConfigureAwait(false);
            if (request is null)
            {
                return Problem(400, IncidentReasonCodes.SchemaInvalid);
            }

            try
            {
                var result = await teams.InviteAsync(led!.TeamId, request, ActorOf(http), ct, participationId).ConfigureAwait(false);
                return result.ReasonCode is null ? Results.NoContent() : ToResult(result, created: false);
            }
            catch (Microsoft.EntityFrameworkCore.DbUpdateConcurrencyException)
            {
                return Problem(409, ParticipationReasonCodes.VersionConflict);
            }
        }).DeclareCapability(Capabilities.TeamsInvite);

        const string joinRequests = "/v1/field/participations/{participationId:guid}/join-requests";
        endpoints.MapGet(joinRequests, async (Guid participationId, HttpContext http, IParticipationService s, ITeamService teams, CancellationToken ct) =>
        {
            var (led, failure) = await LedTeamAsync(participationId, http, s, teams, ct).ConfigureAwait(false);
            return failure ?? Results.Json(new FieldJoinRequestList { Items = [.. await teams.ListJoinRequestsAsync(led!.IncidentId, ct).ConfigureAwait(false)] }, ContractJson.Options);
        }).DeclareCapability(Capabilities.ParticipantsApprove);
        endpoints.MapPost(joinRequests + "/{requestParticipationId:guid}/approve", async (Guid participationId, Guid requestParticipationId, HttpContext http, IParticipationService s, ITeamService teams, CancellationToken ct) =>
        {
            var (led, failure) = await LedTeamAsync(participationId, http, s, teams, ct).ConfigureAwait(false);
            if (failure is not null)
            {
                return failure;
            }

            var request = await ReadAsync<ApproveParticipationRequest>(http, ct).ConfigureAwait(false);
            return request is null
                ? Problem(400, IncidentReasonCodes.SchemaInvalid)
                : ToResult(await teams.ApproveIntoTeamAsync(requestParticipationId, led!.TeamId, participationId, request.ExpectedVersion, ActorOf(http), ct).ConfigureAwait(false), created: false);
        }).DeclareCapability(Capabilities.ParticipantsApprove);
        endpoints.MapPost(joinRequests + "/{requestParticipationId:guid}/reject", async (Guid participationId, Guid requestParticipationId, HttpContext http, IParticipationService s, ITeamService teams, CancellationToken ct) =>
        {
            var (led, failure) = await LedTeamAsync(participationId, http, s, teams, ct).ConfigureAwait(false);
            if (failure is not null)
            {
                return failure;
            }

            var request = await ReadAsync<RejectParticipationRequest>(http, ct).ConfigureAwait(false);
            if (request is null)
            {
                return Problem(400, IncidentReasonCodes.SchemaInvalid);
            }

            var target = await s.FindAsync(requestParticipationId, ct).ConfigureAwait(false);
            return target is null || target.IncidentId != led!.IncidentId
                ? Problem(404, ParticipationReasonCodes.NotFound)
                : ToResult(await s.RejectAsync(requestParticipationId, request, ActorOf(http), ct).ConfigureAwait(false));
        }).DeclareCapability(Capabilities.ParticipantsApprove);
        endpoints.MapPost("/v1/participations/{participationId:guid}/approve", (Guid participationId, HttpContext http, IParticipationService s, Sar.Operations.Incident.Contracts.IIncidentDirectory d, CancellationToken ct) =>
            ManageParticipationAsync<ApproveParticipationRequest>(participationId, http, s, d, Capabilities.ParticipantsApprove, (r, a) => s.ApproveAsync(participationId, r, a, ct), ct)).DeclareCapability(Capabilities.ParticipantsApprove);
        endpoints.MapPost("/v1/participations/{participationId:guid}/reject", (Guid participationId, HttpContext http, IParticipationService s, Sar.Operations.Incident.Contracts.IIncidentDirectory d, CancellationToken ct) =>
            ManageParticipationAsync<RejectParticipationRequest>(participationId, http, s, d, Capabilities.ParticipantsApprove, (r, a) => s.RejectAsync(participationId, r, a, ct), ct)).DeclareCapability(Capabilities.ParticipantsApprove);
        endpoints.MapPost("/v1/participations/{participationId:guid}/release", (Guid participationId, HttpContext http, IParticipationService s, Sar.Operations.Incident.Contracts.IIncidentDirectory d, CancellationToken ct) =>
            ManageParticipationAsync<ReleaseParticipationRequest>(participationId, http, s, d, Capabilities.ParticipantsRelease, (r, a) => s.ReleaseAsync(participationId, r, a, ct), ct)).DeclareCapability(Capabilities.ParticipantsRelease);
        endpoints.MapPost("/v1/participations/{participationId:guid}/remove", (Guid participationId, HttpContext http, IParticipationService s, Sar.Operations.Incident.Contracts.IIncidentDirectory d, CancellationToken ct) =>
            ManageParticipationAsync<RemoveParticipationRequest>(participationId, http, s, d, Capabilities.ParticipantsRemove, (r, a) => s.RemoveAsync(participationId, r, a, ct), ct)).DeclareCapability(Capabilities.ParticipantsRemove);
        endpoints.MapPost("/v1/participations/{participationId:guid}/accounted-for", (Guid participationId, HttpContext http, IParticipationService s, Sar.Operations.Incident.Contracts.IIncidentDirectory d, CancellationToken ct) =>
            ManageParticipationAsync<MarkAccountedForRequest>(participationId, http, s, d, Capabilities.ParticipantsRemove, (r, a) => s.MarkAccountedForAsync(participationId, r, a, ct), ct)).DeclareCapability(Capabilities.ParticipantsRemove);

        // PUT coverage settings (ICD-004 section 1.6): the capability scope is the incident's mode, known after the lookup.
        endpoints.MapPut("/v1/incidents/{incidentId:guid}/coverage-settings", ChangeCoverageSettingsAsync).DeclareCapability(Capabilities.IncidentsSettingsEdit);

        // GET operations snapshot (ICD-002 section 4).
        endpoints.MapGet("/v1/c2/incidents/{incidentId:guid}/operations-snapshot", GetSnapshotAsync).DeclareCapability(Capabilities.C2View); // the scope is the incident's mode, known after the lookup (S6-09: the simulator holds c2.view for Exercise incidents)

        // Event log (ICD-004 section 1.12, ADR-0021): read, manual entry, correction. Nothing edits or deletes an entry (FR-904 AC 1).
        endpoints.MapGet("/v1/incidents/{incidentId:guid}/log", GetLogAsync).RequireCapability(Capabilities.LogView);
        endpoints.MapPost("/v1/incidents/{incidentId:guid}/log", AddLogEntryAsync).RequireCapability(Capabilities.LogWrite);
        endpoints.MapPost("/v1/incidents/{incidentId:guid}/log/{entryId:guid}/corrections", CorrectLogEntryAsync).RequireCapability(Capabilities.LogWrite);
        return endpoints;
    }

    private static readonly TimeSpan ClockSkewTolerance = TimeSpan.FromSeconds(60);

    /// <summary>
    /// When the battery crossed the level, on the device's clock; an alert raised before that time was kept has only the server's. A clock far
    /// ahead counts no later than the skew tolerance after the alert (FR-507 default), as in <c>telemetry</c>.
    /// </summary>
    private static DateTimeOffset CrossedAt(Alert alert)
    {
        if (alert.Data.ValueKind != JsonValueKind.Object || !alert.Data.TryGetProperty("deviceTime", out var value) || !value.TryGetDateTimeOffset(out var at))
        {
            return alert.RaisedAt;
        }

        var latest = alert.RaisedAt + ClockSkewTolerance;
        return at > latest ? latest : at;
    }

    /// <summary>The Battery critical overlay of the roster (FR-316, OQ-212). <paramref name="crossedAt"/> is that of the member's open alert.</summary>
    private static bool IsBatteryCritical(RosterEntry member, DateTimeOffset? crossedAt, int? criticalBatteryPct)
    {
        if (crossedAt is { } crossed && (member.PositionTime is not { } reported || reported <= crossed))
        {
            return true;
        }

        return member.IsCharging != true && (member.BatteryPct is { } level ? level <= criticalBatteryPct : crossedAt is not null);
    }

    private static async Task<IResult> GetLogAsync(Guid incidentId, HttpContext http, IEventLogService log, CancellationToken cancellationToken)
    {
        var q = http.Request.Query;
        if (!TryParseTime(q["from"], out var from) || !TryParseTime(q["to"], out var to)
            || !TryParseLong(q["beforeSeq"], 1, long.MaxValue, out var before) || !TryParseLong(q["limit"], 1, 200, out var limit))
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        var query = new LogQuery([.. q["type"].Where(t => !string.IsNullOrWhiteSpace(t)).Select(t => t!)], q["actor"].FirstOrDefault(), from, to, before, (int)(limit ?? 100));
        return ToResult(await log.GetPageAsync(incidentId, query, cancellationToken).ConfigureAwait(false));
    }

    private static async Task<IResult> AddLogEntryAsync(Guid incidentId, HttpContext http, IEventLogService log, CancellationToken cancellationToken)
    {
        var request = await ReadAsync<CreateLogEntryRequest>(http, cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        var actor = ActorIdentity.Of(http.User) ?? "unknown";
        return ToResult(await log.AddManualAsync(incidentId, request, actor, cancellationToken).ConfigureAwait(false), $"/v1/incidents/{incidentId:D}/log");
    }

    private static async Task<IResult> CorrectLogEntryAsync(Guid incidentId, Guid entryId, HttpContext http, IEventLogService log, CancellationToken cancellationToken)
    {
        var request = await ReadAsync<CorrectLogEntryRequest>(http, cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        var actor = ActorIdentity.Of(http.User) ?? "unknown";
        return ToResult(await log.CorrectAsync(incidentId, entryId, request, actor, cancellationToken).ConfigureAwait(false), $"/v1/incidents/{incidentId:D}/log");
    }

    private static IResult ToResult<T>(LogResult<T> result, string? createdAt = null) where T : class =>
        result.Value is null
            ? Problem(result.Status, result.ReasonCode!)
            : result.Status == 201 ? Results.Created(createdAt, result.Value) : Results.Json(result.Value, ContractJson.Options);

    private static bool TryParseTime(string? text, out DateTimeOffset? value)
    {
        value = null;
        if (string.IsNullOrEmpty(text))
        {
            return true;
        }

        if (!DateTimeOffset.TryParse(text, System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.AssumeUniversal | System.Globalization.DateTimeStyles.AdjustToUniversal, out var parsed))
        {
            return false;
        }

        value = parsed;
        return true;
    }

    private static bool TryParseLong(string? text, long min, long max, out long? value)
    {
        value = null;
        if (string.IsNullOrEmpty(text))
        {
            return true;
        }

        if (!long.TryParse(text, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var parsed) || parsed < min || parsed > max)
        {
            return false;
        }

        value = parsed;
        return true;
    }

    private static async Task<IResult> ListIncidentsAsync(
        HttpContext http, IIncidentService incidents, IParticipationCounts counts, CancellationToken cancellationToken)
    {
        var q = http.Request.Query;
        var state = q["state"].FirstOrDefault();
        var limitText = q["limit"].FirstOrDefault();
        var limit = 50;
        if ((state is not null and not "open" and not "closed")
            || (limitText is not null && (!int.TryParse(limitText, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out limit) || limit is < 1 or > 100)))
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        var page = await incidents.ListAsync(state, q["cursor"].FirstOrDefault(), limit, cancellationToken).ConfigureAwait(false);
        if (page is null)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        var active = await counts.CountActiveAsync([.. page.Items.Select(i => i.Incident.IncidentId)], cancellationToken).ConfigureAwait(false);
        var items = page.Items.Select(i => i with { ActiveParticipantCount = active.GetValueOrDefault(i.Incident.IncidentId) }).ToList();
        return Results.Json(new IncidentListPage { Items = items, NextCursor = page.NextCursor }, ContractJson.Options);
    }

    private static async Task<IResult> GetIncidentAsync(Guid incidentId, IIncidentService incidents, IParticipationCounts counts, CancellationToken cancellationToken)
    {
        var item = await incidents.GetAsync(incidentId, cancellationToken).ConfigureAwait(false);
        if (item is null)
        {
            return Problem(404, IncidentReasonCodes.NotFound);
        }

        var active = await counts.CountActiveAsync([incidentId], cancellationToken).ConfigureAwait(false);
        return Results.Json(item with { ActiveParticipantCount = active.GetValueOrDefault(incidentId) }, ContractJson.Options);
    }

    private static IResult GetCatalogs(IIncidentService incidents, Sar.Operations.Alerts.Contracts.IAlertCatalog alertCatalog) =>
        Results.Json(
            incidents.GetCatalogs() with
            {
                LogEntryTypes = [.. LogEntryTypes.All],
                AlertTypes = [.. alertCatalog.Entries.Select(e => new AlertTypeEntry { Code = e.Type, Level = e.Level })],
                BroadcastTemplates = [.. Sar.Operations.Alerts.Contracts.BroadcastTemplateCodes.All],
            },
            ContractJson.Options);

    /// <summary>The caller's subject visibility in an incident's mode scope (FR-1001), or null when the caller holds neither tier.</summary>
    private static SubjectViewer? ViewerOf(HttpContext http, string mode)
    {
        var evaluator = http.RequestServices.GetRequiredService<ICapabilityEvaluator>();
        var scope = IncidentScope.Of(mode);
        var extended = evaluator.Evaluate(http.User, Capabilities.SubjectsViewExtended, scope).Granted;
        var basic = extended || evaluator.Evaluate(http.User, Capabilities.SubjectsViewBasic, scope).Granted;
        return basic ? new SubjectViewer(extended, evaluator.Evaluate(http.User, Capabilities.C2View, scope).Granted) : null;
    }

    /// <summary>Capability check of a subject command in the mode scope of the subject's incident (404 first, then 401/403).</summary>
    private static async Task<(Sar.Operations.Incident.Contracts.IncidentInfo? Incident, IResult? Failure)> SubjectScopeAsync(
        Guid? incidentId, HttpContext http, Sar.Operations.Incident.Contracts.IIncidentDirectory directory, string capability, string notFoundReason, CancellationToken cancellationToken)
    {
        var incident = incidentId is { } id ? await directory.FindAsync(id, cancellationToken).ConfigureAwait(false) : null;
        if (incident is null)
        {
            return (null, Problem(404, notFoundReason));
        }

        return CapabilityGuard.Check(http, capability, IncidentScope.Of(incident.Mode)) is { } denied ? (null, denied) : (incident, null);
    }

    /// <summary>
    /// What subject data a caller receives (FR-1002, ICD-004 section 1.10): C2 by capability alone; anyone else only as a participant of the incident,
    /// at their tier when Joined, Scanning, or Paused and at the Casual tier when Awaiting team. Null: no subject data.
    /// </summary>
    private static async Task<SubjectViewer?> SubjectViewerAsync(
        HttpContext http, Sar.Operations.Incident.Contracts.IncidentInfo incident, IParticipationService participations, CancellationToken cancellationToken)
    {
        var viewer = ViewerOf(http, incident.Mode);
        if (viewer is null or { C2: true })
        {
            return viewer;
        }

        if (incident.Disconnected)
        {
            return null; // FR-1008: the field loses the subject data with the rest
        }

        if (!TryUserId(http, out var userId))
        {
            return null;
        }

        var own = await participations.ListOwnedActiveAsync(userId, [incident.IncidentId], cancellationToken).ConfigureAwait(false);
        return own.TryGetValue(incident.IncidentId, out var participation)
            ? participation.State switch
            {
                "joined" or "scanning" or "paused" => viewer,
                "awaiting-team" => viewer with { Extended = false },
                _ => null,
            }
            : null;
    }

    private static async Task<IResult> ListSubjectsAsync(
        Guid incidentId, HttpContext http, ISubjectService subjects, Sar.Operations.Incident.Contracts.IIncidentDirectory directory, IParticipationService participations, CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.SubjectsViewBasic) is { } early)
        {
            return early;
        }

        var (incident, failure) = await SubjectScopeAsync(incidentId, http, directory, Capabilities.SubjectsViewBasic, IncidentReasonCodes.NotFound, cancellationToken).ConfigureAwait(false);
        if (failure is not null)
        {
            return failure;
        }

        var viewer = await SubjectViewerAsync(http, incident!, participations, cancellationToken).ConfigureAwait(false);
        if (viewer is null)
        {
            return Results.Json(new SubjectList { Items = [] }, ContractJson.Options);
        }

        var (items, allResolved) = await subjects.ListAsync(incidentId, viewer, cancellationToken).ConfigureAwait(false);
        return Results.Json(new SubjectList { Items = items, AllSubjectsResolved = allResolved }, ContractJson.Options);
    }

    private static async Task<IResult> AddSubjectAsync(
        Guid incidentId, HttpContext http, ISubjectService subjects, Sar.Operations.Incident.Contracts.IIncidentDirectory directory, CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.SubjectsManage) is { } early)
        {
            return early;
        }

        var request = await ReadAsync<CreateSubjectRequest>(http, cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        var (incident, failure) = await SubjectScopeAsync(incidentId, http, directory, Capabilities.SubjectsManage, IncidentReasonCodes.NotFound, cancellationToken).ConfigureAwait(false);
        return failure ?? ToResult(await subjects.AddAsync(incidentId, request, ActorOf(http), ViewerOf(http, incident!.Mode) ?? new SubjectViewer(false, false), cancellationToken).ConfigureAwait(false));
    }

    private static async Task<IResult> EditSubjectAsync(
        Guid subjectId, HttpContext http, ISubjectService subjects, Sar.Operations.Incident.Contracts.IIncidentDirectory directory, CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.SubjectsManage) is { } early)
        {
            return early;
        }

        JsonElement body;
        try
        {
            using var document = await JsonDocument.ParseAsync(http.Request.Body, cancellationToken: cancellationToken).ConfigureAwait(false);
            body = document.RootElement.Clone();
        }
        catch (Exception error) when (error is JsonException or InvalidOperationException or BadHttpRequestException)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        var (incident, failure) = await SubjectScopeAsync(await subjects.FindIncidentAsync(subjectId, cancellationToken).ConfigureAwait(false), http, directory, Capabilities.SubjectsManage, "subject.not-found", cancellationToken).ConfigureAwait(false);
        return failure ?? ToResult(await subjects.EditAsync(subjectId, body, ActorOf(http), ViewerOf(http, incident!.Mode) ?? new SubjectViewer(false, false), cancellationToken).ConfigureAwait(false));
    }

    private static async Task<IResult> ResolveSubjectAsync(
        Guid subjectId, HttpContext http, ISubjectService subjects, Sar.Operations.Incident.Contracts.IIncidentDirectory directory, CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.SubjectsResolve) is { } early)
        {
            return early;
        }

        var request = await ReadAsync<ResolveSubjectRequest>(http, cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        var (incident, failure) = await SubjectScopeAsync(await subjects.FindIncidentAsync(subjectId, cancellationToken).ConfigureAwait(false), http, directory, Capabilities.SubjectsResolve, "subject.not-found", cancellationToken).ConfigureAwait(false);
        return failure ?? ToResult(await subjects.ResolveAsync(subjectId, request, ActorOf(http), ViewerOf(http, incident!.Mode) ?? new SubjectViewer(false, true), cancellationToken).ConfigureAwait(false));
    }

    private static async Task<IResult> PutPhotoAsync(
        Guid subjectId, HttpContext http, ISubjectService subjects, Sar.Operations.Incident.Contracts.IIncidentDirectory directory, CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.SubjectsManage) is { } early)
        {
            return early;
        }

        var (incident, failure) = await SubjectScopeAsync(await subjects.FindIncidentAsync(subjectId, cancellationToken).ConfigureAwait(false), http, directory, Capabilities.SubjectsManage, "subject.not-found", cancellationToken).ConfigureAwait(false);
        if (failure is not null)
        {
            return failure;
        }

        // The body is raw image bytes (ADR-0022 rule 12): refuse a wrong type or an oversized body before reading everything.
        var contentType = http.Request.ContentType?.Split(';')[0].Trim() ?? string.Empty;
        if (http.Request.ContentLength > SubjectLimits.MaxPhotoBytes)
        {
            return Problem(413, SubjectReasonCodes.PhotoTooLarge);
        }

        using var buffer = new MemoryStream();
        var chunk = new byte[81920];
        int read;
        while ((read = await http.Request.Body.ReadAsync(chunk, cancellationToken).ConfigureAwait(false)) > 0)
        {
            if (buffer.Length + read > SubjectLimits.MaxPhotoBytes)
            {
                return Problem(413, SubjectReasonCodes.PhotoTooLarge);
            }

            buffer.Write(chunk, 0, read);
        }

        return ToResult(await subjects.PutPhotoAsync(subjectId, buffer.ToArray(), contentType, ActorOf(http), ViewerOf(http, incident!.Mode) ?? new SubjectViewer(false, false), cancellationToken).ConfigureAwait(false));
    }

    private static async Task<IResult> DeletePhotoAsync(
        Guid subjectId, HttpContext http, ISubjectService subjects, Sar.Operations.Incident.Contracts.IIncidentDirectory directory, CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.SubjectsManage) is { } early)
        {
            return early;
        }

        var (incident, failure) = await SubjectScopeAsync(await subjects.FindIncidentAsync(subjectId, cancellationToken).ConfigureAwait(false), http, directory, Capabilities.SubjectsManage, "subject.not-found", cancellationToken).ConfigureAwait(false);
        return failure ?? ToResult(await subjects.DeletePhotoAsync(subjectId, ActorOf(http), ViewerOf(http, incident!.Mode) ?? new SubjectViewer(false, false), cancellationToken).ConfigureAwait(false));
    }

    private static async Task<IResult> GetPhotoAsync(
        Guid subjectId, HttpContext http, ISubjectService subjects, Sar.Operations.Incident.Contracts.IIncidentDirectory directory, IParticipationService participations, CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.SubjectsViewBasic) is { } early)
        {
            return early;
        }

        var (incident, failure) = await SubjectScopeAsync(await subjects.FindIncidentAsync(subjectId, cancellationToken).ConfigureAwait(false), http, directory, Capabilities.SubjectsViewBasic, "subject.not-found", cancellationToken).ConfigureAwait(false);
        if (failure is not null)
        {
            return failure;
        }

        if (await SubjectViewerAsync(http, incident!, participations, cancellationToken).ConfigureAwait(false) is null)
        {
            return Problem(404, "subject.not-found"); // FR-1002: existence is not revealed
        }

        var photo = await subjects.GetPhotoAsync(subjectId, cancellationToken).ConfigureAwait(false);
        if (photo is null)
        {
            return Problem(404, SubjectReasonCodes.PhotoNotFound);
        }

        // ADR-0022 rule 13: private cache for five minutes, the photo version is the ETag.
        var etag = $"\"{photo.Version}\"";
        http.Response.Headers.CacheControl = "private, max-age=300";
        http.Response.Headers.ETag = etag;
        return http.Request.Headers.IfNoneMatch.ToString() == etag ? Results.StatusCode(StatusCodes.Status304NotModified) : Results.File(photo.Data, "image/jpeg");
    }

    private static string ActorOf(HttpContext http) => ActorIdentity.Of(http.User) ?? "unknown";

    private static IResult ToResult(SubjectResult result)
    {
        if (result.Subject is not null)
        {
            return result.Status == 201
                ? Results.Created($"/v1/subjects/{result.Subject.SubjectId:D}", result.Subject)
                : Results.Json(result.Subject, ContractJson.Options);
        }

        return result.Conflict is not null ? Problem(result.Status, result.ReasonCode!, ("data", result.Conflict))
            : result.UnknownCode is not null ? Problem(result.Status, result.ReasonCode!, ("data", result.UnknownCode))
            : Problem(result.Status, result.ReasonCode!);
    }

    private static async Task<IResult> AddReferencePointAsync(
        Guid incidentId, HttpContext http, IIncidentService incidents, Sar.Operations.Incident.Contracts.IIncidentDirectory directory, CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.IncidentsRefpointsManage) is { } early)
        {
            return early;
        }

        var request = await ReadAsync<CreateReferencePointRequest>(http, cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        var incident = await directory.FindAsync(incidentId, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return Problem(404, IncidentReasonCodes.NotFound);
        }

        if (CapabilityGuard.Check(http, Capabilities.IncidentsRefpointsManage, IncidentScope.Of(incident.Mode)) is { } denied)
        {
            return denied;
        }

        return ToResult(await incidents.AddReferencePointAsync(incidentId, request, ActorIdentity.Of(http.User) ?? "unknown", cancellationToken).ConfigureAwait(false));
    }

    private static async Task<IResult> EditReferencePointAsync(
        Guid referencePointId, HttpContext http, IIncidentService incidents, Sar.Operations.Incident.Contracts.IIncidentDirectory directory, CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.IncidentsRefpointsManage) is { } early)
        {
            return early;
        }

        JsonElement body;
        try
        {
            using var document = await JsonDocument.ParseAsync(http.Request.Body, cancellationToken: cancellationToken).ConfigureAwait(false);
            body = document.RootElement.Clone();
        }
        catch (Exception error) when (error is JsonException or InvalidOperationException or BadHttpRequestException)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        var incident = await directory.FindByReferencePointAsync(referencePointId, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return Problem(404, "reference-point.not-found");
        }

        if (CapabilityGuard.Check(http, Capabilities.IncidentsRefpointsManage, IncidentScope.Of(incident.Mode)) is { } denied)
        {
            return denied;
        }

        return ToResult(await incidents.EditReferencePointAsync(referencePointId, body, ActorIdentity.Of(http.User) ?? "unknown", cancellationToken).ConfigureAwait(false));
    }

    private static IResult ToResult(ReferencePointResult result)
    {
        if (result.Point is not null)
        {
            return result.Status == 201
                ? Results.Created($"/v1/reference-points/{result.Point.ReferencePointId:D}", result.Point)
                : Results.Json(result.Point, ContractJson.Options);
        }

        return result.Conflict is not null ? Problem(result.Status, result.ReasonCode!, ("data", result.Conflict))
            : result.UnknownCode is not null ? Problem(result.Status, result.ReasonCode!, ("data", result.UnknownCode))
            : Problem(result.Status, result.ReasonCode!);
    }

    private static async Task<IResult> EditIncidentAsync(
        Guid incidentId, HttpContext http, IIncidentService incidents, Sar.Operations.Incident.Contracts.IIncidentDirectory directory, CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.IncidentsEdit) is { } early)
        {
            return early;
        }

        // The mode is never editable (FR-202 AC 2) and unknown fields are refused: a body naming `mode` is a schema error.
        var request = await ReadStrictAsync<EditIncidentRequest>(http, ["name", "type", "sensitivity", "expectedVersion"], cancellationToken).ConfigureAwait(false);
        if (request is null || (request.Name is null && request.Type is null && request.Sensitivity is null))
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        return await ChangeIncidentAsync(incidentId, http, directory, Capabilities.IncidentsEdit,
            actor => incidents.EditAsync(incidentId, request, actor, cancellationToken), cancellationToken).ConfigureAwait(false);
    }

    private static async Task<IResult> EndSearchAsync(
        Guid incidentId, HttpContext http, IIncidentService incidents, Sar.Operations.Incident.Contracts.IIncidentDirectory directory, CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.IncidentsEndsearch) is { } early)
        {
            return early;
        }

        var request = await ReadAsync<EndSearchRequest>(http, cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        return await ChangeIncidentAsync(incidentId, http, directory, Capabilities.IncidentsEndsearch,
            actor => incidents.EndSearchAsync(incidentId, request, actor, cancellationToken), cancellationToken).ConfigureAwait(false);
    }

    private static async Task<IResult> DisconnectIncidentAsync(
        Guid incidentId, HttpContext http, IIncidentService incidents, Sar.Operations.Incident.Contracts.IIncidentDirectory directory, CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.IncidentsKillswitch) is { } early)
        {
            return early;
        }

        var request = await ReadAsync<DisconnectIncidentRequest>(http, cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        return await ChangeIncidentAsync(incidentId, http, directory, Capabilities.IncidentsKillswitch,
            actor => incidents.DisconnectAsync(incidentId, request, actor, cancellationToken), cancellationToken).ConfigureAwait(false);
    }

    private static async Task<IResult> CloseIncidentAsync(
        Guid incidentId, HttpContext http, IIncidentService incidents, Sar.Operations.Incident.Contracts.IIncidentDirectory directory, CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.IncidentsClose) is { } early)
        {
            return early;
        }

        var request = await ReadAsync<CloseIncidentRequest>(http, cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        // FR-213 AC 2: an override needs its own capability, in the incident's mode scope.
        var incident = await directory.FindAsync(incidentId, cancellationToken).ConfigureAwait(false);
        if (incident is not null && request.Override is not null
            && CapabilityGuard.Check(http, Capabilities.IncidentsCloseOverride, IncidentScope.Of(incident.Mode)) is { } denied)
        {
            return denied;
        }

        return await ChangeIncidentAsync(incidentId, http, directory, Capabilities.IncidentsClose,
            actor => incidents.CloseAsync(incidentId, request, actor, cancellationToken), cancellationToken).ConfigureAwait(false);
    }

    private static async Task<IResult> GetAccountabilityAsync(
        Guid incidentId, HttpContext http, IParticipationAccountability accountability, Sar.Operations.Incident.Contracts.IIncidentDirectory directory, CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.AccountabilityView) is { } early)
        {
            return early;
        }

        var incident = await directory.FindAsync(incidentId, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return Problem(404, IncidentReasonCodes.NotFound);
        }

        if (CapabilityGuard.Check(http, Capabilities.AccountabilityView, IncidentScope.Of(incident.Mode)) is { } denied)
        {
            return denied;
        }

        return Results.Json(new AccountabilityList { Items = await accountability.ListAsync(incidentId, cancellationToken).ConfigureAwait(false) }, ContractJson.Options);
    }

    private static async Task<IResult> ChangeSearchAreaAsync(
        Guid incidentId, HttpContext http, IIncidentService incidents, Sar.Operations.Incident.Contracts.IIncidentDirectory directory, CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.IncidentsSearchareaEdit) is { } early)
        {
            return early;
        }

        var request = await ReadAsync<ChangeSearchAreaRequest>(http, cancellationToken).ConfigureAwait(false);
        if (request?.Shape is null)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        return await ChangeIncidentAsync(incidentId, http, directory, Capabilities.IncidentsSearchareaEdit,
            actor => incidents.ChangeSearchAreaAsync(incidentId, request, actor, cancellationToken), cancellationToken).ConfigureAwait(false);
    }

    /// <summary>Common tail of the incident changes: 404, then the capability in the incident's mode scope, then the change and its answer.</summary>
    private static async Task<IResult> ChangeIncidentAsync(
        Guid incidentId, HttpContext http, Sar.Operations.Incident.Contracts.IIncidentDirectory directory, string capability,
        Func<string, Task<IncidentChangeResult>> change, CancellationToken cancellationToken)
    {
        var incident = await directory.FindAsync(incidentId, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return Problem(404, IncidentReasonCodes.NotFound);
        }

        if (CapabilityGuard.Check(http, capability, IncidentScope.Of(incident.Mode)) is { } denied)
        {
            return denied;
        }

        var result = await change(ActorIdentity.Of(http.User) ?? "unknown").ConfigureAwait(false);
        if (result.Incident is not null)
        {
            return Results.Json(result.Incident, ContractJson.Options);
        }

        return result.Conflict is not null ? Problem(result.Status, result.ReasonCode!, ("data", result.Conflict))
            : result.UnknownCode is not null ? Problem(result.Status, result.ReasonCode!, ("data", result.UnknownCode))
            : result.Accountability is not null ? Problem(result.Status, result.ReasonCode!, ("data", result.Accountability))
            : Problem(result.Status, result.ReasonCode!);
    }

    /// <summary>Reads a JSON object body and rejects any property outside <paramref name="allowed"/> (null when malformed or when a property is not allowed).</summary>
    private static async Task<T?> ReadStrictAsync<T>(HttpContext http, string[] allowed, CancellationToken cancellationToken)
        where T : class
    {
        try
        {
            using var document = await JsonDocument.ParseAsync(http.Request.Body, cancellationToken: cancellationToken).ConfigureAwait(false);
            if (document.RootElement.ValueKind != JsonValueKind.Object || document.RootElement.EnumerateObject().Any(p => !allowed.Contains(p.Name, StringComparer.Ordinal)))
            {
                return null;
            }

            return document.RootElement.Deserialize<T>(ContractJson.Options);
        }
        catch (Exception error) when (error is JsonException or InvalidOperationException or BadHttpRequestException)
        {
            return null;
        }
    }

    private static async Task<IResult> OpenIncidentAsync(HttpContext http, IIncidentService incidents, CancellationToken cancellationToken)
    {
        // 401 or 403 before the body is read; the scoped check follows once the requested mode is known.
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.IncidentsCreate) is { } early)
        {
            return early;
        }

        OpenIncidentRequest? request;
        try
        {
            request = await http.Request.ReadFromJsonAsync<OpenIncidentRequest>(ContractJson.Options, cancellationToken).ConfigureAwait(false);
        }
        catch (Exception error) when (error is JsonException or InvalidOperationException or BadHttpRequestException)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        if (request is null)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        if (CapabilityGuard.Check(http, Capabilities.IncidentsCreate, IncidentScope.Of(request.Mode ?? incidents.DefaultMode)) is { } denied)
        {
            return denied;
        }

        var result = await incidents.OpenAsync(request, ActorIdentity.Of(http.User) ?? "unknown", cancellationToken).ConfigureAwait(false);
        return result.Incident is null
            ? result.UnknownCode is not null ? Problem(result.Status, result.ReasonCode!, ("data", result.UnknownCode))
            : result.OutOfRange is null ? Problem(result.Status, result.ReasonCode!) : Problem(result.Status, result.ReasonCode!, ("data", result.OutOfRange))
            : Results.Created($"/v1/incidents/{result.Incident.IncidentId:D}", result.Incident);
    }

    private static async Task<IResult> ChangeCoverageSettingsAsync(
        Guid incidentId,
        HttpContext http,
        IIncidentService incidents,
        Sar.Operations.Incident.Contracts.IIncidentDirectory directory,
        CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.IncidentsSettingsEdit) is { } early)
        {
            return early;
        }

        var request = await ReadAsync<ChangeCoverageSettingsRequest>(http, cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        var incident = await directory.FindAsync(incidentId, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return Problem(404, IncidentReasonCodes.NotFound);
        }

        if (CapabilityGuard.Check(http, Capabilities.IncidentsSettingsEdit, IncidentScope.Of(incident.Mode)) is { } denied)
        {
            return denied;
        }

        var changedBy = ActorIdentity.Of(http.User) ?? "unknown"; // the token sub, or client:<clientId> for a service client (D11)
        var result = await incidents.ChangeCoverageSettingsAsync(incidentId, request, changedBy, cancellationToken).ConfigureAwait(false);
        if (result.Incident is not null)
        {
            return Results.Json(result.Incident, ContractJson.Options);
        }

        if (result.Conflict is not null)
        {
            return Problem(result.Status, result.ReasonCode!, ("data", result.Conflict));
        }

        return result.OutOfRange is not null
            ? Problem(result.Status, result.ReasonCode!, ("data", result.OutOfRange))
            : Problem(result.Status, result.ReasonCode!);
    }

    private static async Task<IResult> CreateSimulatedParticipationAsync(
        Guid incidentId,
        HttpContext http,
        IParticipationService participations,
        Sar.Operations.Incident.Contracts.IIncidentDirectory incidents,
        CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.SimulationManage) is { } early)
        {
            return early;
        }

        var request = await ReadAsync<CreateSimulatedParticipationRequest>(http, cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        var incident = await incidents.FindAsync(incidentId, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return Problem(404, IncidentReasonCodes.NotFound);
        }

        // The Exercise Controller holds simulation.manage only for Exercise incidents (scope E, FR-513 AC 1).
        if (CapabilityGuard.Check(http, Capabilities.SimulationManage, IncidentScope.Of(incident.Mode)) is { } denied)
        {
            return denied;
        }

        return ToResult(await participations.CreateSimulatedAsync(incidentId, request, ActorOf(http), cancellationToken).ConfigureAwait(false));
    }

    private static async Task<IResult> ChangeParticipationStateAsync(
        Guid participationId,
        HttpContext http,
        IParticipationService participations,
        Sar.Operations.Incident.Contracts.IIncidentDirectory incidents,
        CancellationToken cancellationToken)
    {
        var simulationCapability = CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.SimulationManage);
        var fieldCapability = CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.ScanOperate);
        if (simulationCapability is not null && fieldCapability is not null)
        {
            return simulationCapability;
        }

        var request = await ReadAsync<ChangeParticipationStateRequest>(http, cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        var info = await participations.FindAsync(participationId, cancellationToken).ConfigureAwait(false);
        if (info is null)
        {
            return Problem(404, ParticipationReasonCodes.NotFound);
        }

        var incident = await incidents.FindAsync(info.IncidentId, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return Problem(404, ParticipationReasonCodes.NotFound);
        }

        if (info.IsSimulated)
        {
            if (CapabilityGuard.Check(http, Capabilities.SimulationManage, IncidentScope.Of(incident.Mode)) is { } simulationDenied)
            {
                return simulationDenied;
            }
        }
        else
        {
            if (!TryUserId(http, out var userId) || await participations.FindOwnedAsync(participationId, userId, cancellationToken).ConfigureAwait(false) is null)
            {
                return Problem(403, DenyReasons.CapabilityMissing);
            }

            if (CapabilityGuard.Check(http, Capabilities.ScanOperate, IncidentScope.Of(incident.Mode)) is { } fieldDenied)
            {
                return fieldDenied;
            }

            if (incident.Disconnected && request.TargetState == "scanning")
            {
                return Problem(422, IncidentReasonCodes.Disconnected);
            }
        }

        var changedBy = ActorIdentity.Of(http.User) ?? "unknown"; // the token sub, or client:<clientId> for a service client (D11)
        return ToResult(await participations.ChangeStateAsync(participationId, request, changedBy, cancellationToken).ConfigureAwait(false));
    }

    private static async Task<IResult> ListFieldIncidentsAsync(
        HttpContext http, IIncidentService incidents, IParticipationService participations, CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.IncidentsJoin) is { } denied)
        {
            return denied;
        }

        if (!TryUserId(http, out var userId))
        {
            return Problem(401, DenyReasons.Unauthenticated);
        }

        var openIncidents = new List<IncidentListItem>();
        string? cursor = null;
        do
        {
            var page = await incidents.ListAsync("open", cursor, 200, cancellationToken).ConfigureAwait(false);
            if (page is null)
            {
                return Problem(400, IncidentReasonCodes.SchemaInvalid);
            }

            openIncidents.AddRange(page.Items);
            cursor = page.NextCursor;
        }
        while (cursor is not null);

        var owned = await participations.ListOwnedActiveAsync(userId, openIncidents.Select(i => i.Incident.IncidentId).ToArray(), cancellationToken).ConfigureAwait(false);

        // ICD-004 section 1.21: ordered by openedAt descending, whatever order the incident list returns; the incident id makes ties deterministic.
        var items = openIncidents.OrderByDescending(i => i.OpenedAt).ThenByDescending(i => i.Incident.IncidentId).Select(i => new FieldIncident
        {
            IncidentId = i.Incident.IncidentId,
            Name = i.Incident.Name,
            Type = i.Incident.Type ?? "unknown",
            Mode = i.Incident.Mode,
            AcceptingJoins = i.Incident.SubStatus != "demobilizing" && i.Incident.DisconnectedAt is null,
            OpenedAt = i.OpenedAt,
            MyParticipation = owned.GetValueOrDefault(i.Incident.IncidentId)
        }).ToArray();
        return Results.Json(new FieldIncidentPage { Items = items }, ContractJson.Options);
    }

    private static async Task<IResult> JoinIncidentAsync(
        Guid incidentId, HttpContext http, IIncidentService incidents, IParticipationService participations, IIdentityStore identity, CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.IncidentsJoin) is { } denied)
        {
            return denied;
        }

        if (!TryUserId(http, out var userId))
        {
            return Problem(401, DenyReasons.Unauthenticated);
        }

        var request = await ReadAsync<JoinRequest>(http, cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        var user = await identity.GetAsync(userId, cancellationToken).ConfigureAwait(false);
        if (user is null || user.IsBlocked)
        {
            return Problem(403, DenyReasons.CapabilityMissing);
        }

        var joiner = new FieldJoiner(userId, user.DisplayName, user.TrustLevel,
            user.QualificationCodes.Where(c => c is "trained" or "tl-qualified").Distinct(StringComparer.Ordinal).ToArray());
        var result = await participations.JoinAsync(incidentId, request, joiner, cancellationToken).ConfigureAwait(false);
        if (result.Participation is not null && result.Status == 201)
        {
            return Results.Created($"/v1/field/participations/{result.Participation.ParticipationId:D}", result.Participation);
        }

        return ToResult(result);
    }

    private static async Task<IResult> GetFieldParticipationAsync(
        Guid participationId, HttpContext http, IParticipationService participations, IIncidentService incidents, ITeamDirectory teams,
        IParticipationContacts contacts, IIdentityStore identity, IEnumerable<ITaskSnapshotSource> taskSources, CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.IncidentsJoin) is { } early)
        {
            return early;
        }

        if (!TryUserId(http, out var userId))
        {
            return Problem(401, DenyReasons.Unauthenticated);
        }

        var participation = await participations.GetOwnedAsync(participationId, userId, cancellationToken).ConfigureAwait(false);
        if (participation is null)
        {
            return Problem(404, ParticipationReasonCodes.NotFound);
        }

        var incident = await incidents.GetAsync(participation.IncidentId, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return Problem(404, ParticipationReasonCodes.NotFound);
        }

        if (CapabilityGuard.Check(http, Capabilities.IncidentsJoin, IncidentScope.Of(incident.Incident.Mode)) is { } denied)
        {
            return denied;
        }

        var summary = incident.Incident;
        var user = await identity.GetAsync(userId, cancellationToken).ConfigureAwait(false);
        var available = participation.State is not ("removed" or "rejected") && user is { IsBlocked: false } && summary.DisconnectedAt is null; // FR-1008 AC 3
        // FR-1002: pending sees name and mode only; FR-1010, FR-214 AC 2: the data (team and assignment too) leaves with a check-out.
        var approved = available && participation.State is not ("pending-approval" or "checked-out");
        var context = new FieldIncidentContext
        {
            IncidentId = summary.IncidentId,
            Name = summary.Name,
            Mode = summary.Mode,
            SubStatus = approved ? summary.SubStatus : null,
            SearchArea = approved ? summary.SearchArea : null,
            SearchAreaShape = approved ? summary.SearchAreaShape : null
        };
        FieldTeam? team = null;
        FieldAssignment? assignment = null;
        if (approved && participation.TeamId is { } teamId)
        {
            var teamRecord = await teams.GetAsync(teamId, cancellationToken).ConfigureAwait(false);
            if (teamRecord is not null)
            {
                team = new FieldTeam { TeamId = teamRecord.TeamId, Name = teamRecord.Name, IsLeader = teamRecord.LeaderParticipationId == participationId };
                // FR-1004: a member gets the Team Leader's number and no other.
                if (teamRecord.LeaderParticipationId is { } leaderId && leaderId != participationId
                    && await contacts.LeaderAsync(leaderId, teamId, cancellationToken).ConfigureAwait(false) is { } leader)
                {
                    team = new FieldTeam { TeamId = team.TeamId, Name = team.Name, IsLeader = false, LeaderName = leader.DisplayName, LeaderPhone = leader.Phone };
                }
            }
        }

        // An offered assignment sets no task on the participation yet, so the tasks are always searched (FR-404).
        if (approved)
        {
            var tasks = new List<IncidentTask>();
            foreach (var source in taskSources)
            {
                tasks.AddRange(await source.GetTasksAsync(participation.IncidentId, cancellationToken).ConfigureAwait(false));
            }

            var currentAssignment = tasks.SelectMany(task => task.Assignments.Select(item => (Task: task, Assignment: item)))
                .Where(item => item.Assignment.State is "offered" or "accepted"
                    && ((item.Assignment.Assignee.Kind == "participation" && item.Assignment.Assignee.Id == participationId)
                        || (participation.TeamId is { } assignedTeam && item.Assignment.Assignee.Kind == "team" && item.Assignment.Assignee.Id == assignedTeam)))
                // A member the leader left off the accepted team task does not see it (FR-405 AC 1, ADR-0029).
                .Where(item => item.Assignment.State == "offered" || item.Assignment.Assignee.Kind != "team" || team is { IsLeader: true } || participation.TaskId == item.Task.TaskId)
                // An offer waits for an answer, so it is shown before the work that is already accepted (FR-404).
                .OrderBy(item => item.Assignment.State == "offered" ? 0 : 1)
                .FirstOrDefault();
            if (currentAssignment.Assignment is { } current)
            {
                var task = currentAssignment.Task;
                if (task.Geometry is { } geometry)
                {
                    assignment = new FieldAssignment
                    {
                        AssignmentId = current.AssignmentId,
                        TaskId = task.TaskId,
                        TaskName = task.Name,
                        Geometry = geometry,
                        SweepWidthM = task.SweepWidthM,
                        Instructions = task.Instructions,
                        State = current.State,
                        TaskVersion = task.Version,
                        AssigneeKind = current.Assignee.Kind
                    };
                }
            }
        }

        // FR-310 AC 1: what the participant can answer; nothing once they may not join a team.
        var invitations = approved ? await teams.ListInvitationsForAsync(participationId, cancellationToken).ConfigureAwait(false) : [];
        return Results.Json(new FieldParticipationView
        {
            Participation = participation,
            Incident = context,
            Team = team,
            Assignment = assignment,
            FieldDataAvailable = available,
            Invitations = invitations.Count > 0 ? invitations : null
        }, ContractJson.Options);
    }

    private static bool TryUserId(HttpContext http, out Guid userId) =>
        Guid.TryParse(http.User.FindFirst("sub")?.Value, out userId);

    /// <summary>Authorization and dispatch of a team command (ICD-004 section 1.15): 401/403, 400, 404, then the capability in the scope of the incident's mode.</summary>
    private static async Task<IResult> ManageTeamAsync<TRequest>(
        HttpContext http,
        Sar.Operations.Incident.Contracts.IIncidentDirectory incidents,
        string capability,
        Func<CancellationToken, Task<Guid?>> incidentOf,
        Func<TRequest, string, Task<TeamResult>> command,
        CancellationToken cancellationToken,
        bool created = false,
        string notFoundReason = ParticipationReasonCodes.TeamNotFound)
        where TRequest : class
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, capability) is { } early)
        {
            return early;
        }

        var request = await ReadAsync<TRequest>(http, cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        var incidentId = await incidentOf(cancellationToken).ConfigureAwait(false);
        var incident = incidentId is null ? null : await incidents.FindAsync(incidentId.Value, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return Problem(404, incidentId is null && !created ? notFoundReason : IncidentReasonCodes.NotFound);
        }

        if (CapabilityGuard.Check(http, capability, IncidentScope.Of(incident.Mode)) is { } denied)
        {
            return denied;
        }

        try
        {
            return ToResult(await command(request, ActorOf(http)).ConfigureAwait(false), created);
        }
        catch (Microsoft.EntityFrameworkCore.DbUpdateConcurrencyException)
        {
            return Problem(409, ParticipationReasonCodes.VersionConflict); // two writers raced past the version check (ADR-0015, FR-709)
        }
    }

    /// <summary>Authorization and dispatch of a task command (ICD-004 section 1.16): 401/403, 400, 404, then the capability in the scope of the incident's mode.</summary>
    private static async Task<IResult> ManageTaskAsync<TRequest>(
        HttpContext http,
        Sar.Operations.Incident.Contracts.IIncidentDirectory incidents,
        string capability,
        Func<CancellationToken, Task<Guid?>> incidentOf,
        Func<TRequest, string, Task<TaskResult>> command,
        CancellationToken cancellationToken,
        bool created = false,
        string notFoundReason = TaskReasonCodes.TaskNotFound)
        where TRequest : class
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, capability) is { } early)
        {
            return early;
        }

        var request = await ReadAsync<TRequest>(http, cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        var incidentId = await incidentOf(cancellationToken).ConfigureAwait(false);
        var incident = incidentId is null ? null : await incidents.FindAsync(incidentId.Value, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return Problem(404, incidentId is null ? notFoundReason : IncidentReasonCodes.NotFound);
        }

        if (CapabilityGuard.Check(http, capability, IncidentScope.Of(incident.Mode)) is { } denied)
        {
            return denied;
        }

        try
        {
            return ToResult(await command(request, ActorOf(http)).ConfigureAwait(false), created);
        }
        catch (Microsoft.EntityFrameworkCore.DbUpdateConcurrencyException)
        {
            return Problem(409, TaskReasonCodes.VersionConflict);
        }
    }

    /// <summary>
    /// The respondent is the assigned participation or the leader of the assigned team; an outcome may also come from the
    /// assignee's Team Leader (FR-408). A participation that has ended answers nothing.
    /// </summary>
    private static async Task<bool> MayAnswerAsync(
        Guid? respondentId, Guid userId, bool outcome, IParticipationService participations, ITeamDirectory teams,
        IParticipationTasking working, CancellationToken cancellationToken)
    {
        if (respondentId is not { } id)
        {
            return false;
        }

        if (await participations.GetOwnedAsync(id, userId, cancellationToken).ConfigureAwait(false) is { } own)
        {
            return !HasEnded(own.State);
        }

        if (!outcome
            || (await working.GetAsync(id, cancellationToken).ConfigureAwait(false))?.TeamId is not { } teamId
            || (await teams.GetAsync(teamId, cancellationToken).ConfigureAwait(false))?.LeaderParticipationId is not { } leaderId)
        {
            return false;
        }

        return await participations.GetOwnedAsync(leaderId, userId, cancellationToken).ConfigureAwait(false) is { } leader && !HasEnded(leader.State);
    }

    private static bool HasEnded(string state) => state is "checked-out" or "removed" or "rejected";

    /// <summary>
    /// The respondent of an assignment (ICD-004 sections 1.17, 1.22): a simulated respondent needs <c>simulation.manage</c> in an
    /// Exercise incident; a user needs <c>tasks.respond</c> and must own the participation that answers (the assignee, or the
    /// leader of the assigned team).
    /// </summary>
    private static async Task<IResult> RespondAsAsync<TRequest>(
        Guid assignmentId, HttpContext http, ITaskService tasks, Sar.Operations.Incident.Contracts.IIncidentDirectory incidents,
        IParticipationService participations, ITeamDirectory teams, IParticipationTasking working, bool outcome, Func<TRequest, string, Task<TaskResult>> command, CancellationToken cancellationToken)
        where TRequest : class
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.TasksRespond) is { } early
            && CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.SimulationManage) is not null)
        {
            return early;
        }

        var request = await ReadAsync<TRequest>(http, cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        var info = await tasks.FindAssignmentAsync(assignmentId, cancellationToken).ConfigureAwait(false);
        if (info is null)
        {
            return Problem(404, TaskReasonCodes.AssignmentNotFound);
        }

        var incident = await incidents.FindAsync(info.IncidentId, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return Problem(403, DenyReasons.CapabilityMissing);
        }

        if (info.SimulatedRespondent)
        {
            if (CapabilityGuard.Check(http, Capabilities.SimulationManage, IncidentScope.Of(incident.Mode)) is { } notSimulation)
            {
                return notSimulation;
            }
        }
        else
        {
            if (CapabilityGuard.Check(http, Capabilities.TasksRespond, IncidentScope.Of(incident.Mode)) is { } denied)
            {
                return denied;
            }

            if (!TryUserId(http, out var userId)
                || !await MayAnswerAsync(info.RespondentParticipationId, userId, outcome, participations, teams, working, cancellationToken).ConfigureAwait(false))
            {
                return Problem(403, DenyReasons.CapabilityMissing);
            }

            if (incident.Disconnected)
            {
                return Problem(422, IncidentReasonCodes.Disconnected);
            }
        }

        try
        {
            var result = await command(request, ActorOf(http)).ConfigureAwait(false);

            // A field user reads only the assignment that they answered, not the other assignments of the task.
            if (!info.SimulatedRespondent && result.Task is { } task)
            {
                result = result with { Task = task with { Assignments = [.. task.Assignments.Where(a => a.AssignmentId == assignmentId)] } };
            }

            return ToResult(result, false);
        }
        catch (Microsoft.EntityFrameworkCore.DbUpdateConcurrencyException)
        {
            return Problem(409, TaskReasonCodes.VersionConflict);
        }
    }

    private static IResult ToResult(TaskResult result, bool created)
    {
        if (result.Task is not null)
        {
            return created && result.Status == 201
                ? Results.Created($"/v1/tasks/{result.Task.TaskId:D}", result.Task)
                : Results.Json(result.Task, ContractJson.Options);
        }

        if (result.Conflict is not null)
        {
            return Problem(result.Status, result.ReasonCode!, ("data", result.Conflict));
        }

        if (result.Geometry is not null)
        {
            return Problem(result.Status, result.ReasonCode!, ("data", result.Geometry));
        }

        return result.UnknownCode is not null
            ? Problem(result.Status, result.ReasonCode!, ("field", result.UnknownCode.Field), ("value", result.UnknownCode.Value))
            : Problem(result.Status, result.ReasonCode!);
    }

    /// <summary>
    /// The respondent of an invitation (ICD-004 section 1.15): the invited user with <c>incidents.join</c> on their own participation, or, for a simulated
    /// invitee, <c>simulation.manage</c> in an Exercise incident. Nobody answers for another participant.
    /// </summary>
    private static async Task<IResult> RespondToInvitationAsync(
        Guid invitationId, HttpContext http, ITeamService teams, Sar.Operations.Incident.Contracts.IIncidentDirectory incidents, CancellationToken cancellationToken)
    {
        // Either capability lets the request be read; probed without the guard, which would log a denial for the other one.
        var evaluator = http.RequestServices.GetRequiredService<ICapabilityEvaluator>();
        var simulator = evaluator.Evaluate(http.User, Capabilities.SimulationManage, IncidentScope.None).Granted
            || evaluator.Evaluate(http.User, Capabilities.SimulationManage, IncidentScope.Of("exercise")).Granted;
        if (!simulator && CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.IncidentsJoin) is { } early)
        {
            return early;
        }

        var request = await ReadAsync<RespondToInvitationRequest>(http, cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        var info = await teams.FindByInvitationAsync(invitationId, cancellationToken).ConfigureAwait(false);
        if (info is null)
        {
            return Problem(404, ParticipationReasonCodes.InvitationNotFound);
        }

        var incident = await incidents.FindAsync(info.IncidentId, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return Problem(403, DenyReasons.CapabilityMissing);
        }

        var capability = info.InviteeIsSimulated ? Capabilities.SimulationManage : Capabilities.IncidentsJoin;
        if (!info.InviteeIsSimulated)
        {
            var participations = http.RequestServices.GetRequiredService<IParticipationService>();
            if (!TryUserId(http, out var userId)
                || await participations.FindOwnedAsync(info.InviteeParticipationId, userId, cancellationToken).ConfigureAwait(false) is null)
            {
                return Problem(403, DenyReasons.CapabilityMissing);
            }
        }

        if (CapabilityGuard.Check(http, capability, IncidentScope.Of(incident.Mode)) is { } denied)
        {
            return denied;
        }

        if (!info.InviteeIsSimulated && incident.Disconnected)
        {
            return Problem(422, IncidentReasonCodes.Disconnected);
        }

        try
        {
            return ToResult(await teams.RespondAsync(invitationId, request, ActorOf(http), cancellationToken).ConfigureAwait(false), false);
        }
        catch (Microsoft.EntityFrameworkCore.DbUpdateConcurrencyException)
        {
            return Problem(409, ParticipationReasonCodes.VersionConflict);
        }
    }

    private static IResult ToResult(TeamResult result, bool created)
    {
        if (result.Team is not null)
        {
            return created && result.Status == 201
                ? Results.Created($"/v1/teams/{result.Team.TeamId:D}", result.Team)
                : Results.Json(result.Team, ContractJson.Options);
        }

        if (result.Participation is not null)
        {
            return Results.Json(result.Participation, ContractJson.Options);
        }

        return result.Conflict is null
            ? Problem(result.Status, result.ReasonCode!)
            : Problem(result.Status, result.ReasonCode!, ("data", result.Conflict));
    }

    /// <summary>
    /// The team that the caller's own participation leads (ICD-004 section 1.22). The appointment grants <c>participants.approve</c>
    /// for that team only (FR-112, ADR-0013 rule 3), so it is checked here and not taken from the token.
    /// </summary>
    private static async Task<(LedTeam? Team, IResult? Failure)> LedTeamAsync(
        Guid participationId, HttpContext http, IParticipationService participations, ITeamService teams, CancellationToken cancellationToken)
    {
        // Every field user holds incidents.join; a blocked or unknown user is refused here.
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.IncidentsJoin) is { } early)
        {
            return (null, early);
        }

        if (!TryUserId(http, out var userId))
        {
            return (null, Problem(401, DenyReasons.Unauthenticated));
        }

        var owned = await participations.GetOwnedAsync(participationId, userId, cancellationToken).ConfigureAwait(false);
        var led = owned is null ? null : await teams.FindLedByAsync(participationId, cancellationToken).ConfigureAwait(false);
        if (led is null)
        {
            return (null, Problem(404, ParticipationReasonCodes.NotFound));
        }

        var directory = http.RequestServices.GetRequiredService<Sar.Operations.Incident.Contracts.IIncidentDirectory>();
        return (await directory.FindAsync(led.IncidentId, cancellationToken).ConfigureAwait(false)) is { Disconnected: true }
            ? (null, Problem(422, IncidentReasonCodes.Disconnected))
            : (led, null);
    }

    /// <summary>Authorization and dispatch of a participation management command (ICD-004 section 1.14): 401/403, 400, 404, then the scoped capability.</summary>
    private static async Task<IResult> ManageParticipationAsync<TRequest>(
        Guid participationId,
        HttpContext http,
        IParticipationService participations,
        Sar.Operations.Incident.Contracts.IIncidentDirectory incidents,
        string capability,
        Func<TRequest, string, Task<ParticipationResult>> command,
        CancellationToken cancellationToken)
        where TRequest : class
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, capability) is { } early)
        {
            return early;
        }

        var request = await ReadAsync<TRequest>(http, cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        var info = await participations.FindAsync(participationId, cancellationToken).ConfigureAwait(false);
        if (info is null)
        {
            return Problem(404, ParticipationReasonCodes.NotFound);
        }

        var incident = await incidents.FindAsync(info.IncidentId, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return Problem(404, IncidentReasonCodes.NotFound);
        }

        if (CapabilityGuard.Check(http, capability, IncidentScope.Of(incident.Mode)) is { } denied)
        {
            return denied;
        }

        return ToResult(await command(request, ActorOf(http)).ConfigureAwait(false));
    }

    private static async Task<T?> ReadAsync<T>(HttpContext http, CancellationToken cancellationToken)
        where T : class
    {
        try
        {
            return await http.Request.ReadFromJsonAsync<T>(ContractJson.Options, cancellationToken).ConfigureAwait(false);
        }
        catch (Exception error) when (error is JsonException or InvalidOperationException or BadHttpRequestException)
        {
            return null;
        }
    }

    private static IResult ToResult(ParticipationResult result)
    {
        if (result.Participation is not null)
        {
            return result.Status == 201
                ? Results.Created($"/v1/participations/{result.Participation.ParticipationId:D}", result.Participation)
                : Results.Json(result.Participation, ContractJson.Options);
        }

        return result.Conflict is null
            ? Problem(result.Status, result.ReasonCode!)
            : Problem(result.Status, result.ReasonCode!, ("data", result.Conflict));
    }

    private static async Task<IResult> GetSnapshotAsync(
        Guid incidentId,
        HttpContext http,
        IIncidentService incidents,
        ISubjectService subjects,
        IEnumerable<IParticipantSnapshotSource> participantSources,
        IEnumerable<ITeamSnapshotSource> teamSources,
        IEnumerable<ITaskSnapshotSource> taskSources,
        Sar.Operations.Alerts.Contracts.IAlertSnapshotSource alertSource,
        Sar.Operations.Alerts.Contracts.IBroadcastSnapshotSource broadcastSource,
        KernelDbContext kernel,
        CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.C2View) is { } early)
        {
            return early;
        }

        // asOfSeq is read first: state read afterwards can only be newer, and live messages are applied idempotently by version.
        var asOfSeq = await OperationsSequence.CurrentAsync(kernel, incidentId, cancellationToken).ConfigureAwait(false);
        var incident = await incidents.GetSummaryAsync(incidentId, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return Problem(404, IncidentReasonCodes.NotFound);
        }

        if (CapabilityGuard.Check(http, Capabilities.C2View, IncidentScope.Of(incident.Mode)) is { } denied)
        {
            return denied;
        }

        var participants = new List<ParticipantSummary>();
        foreach (var source in participantSources)
        {
            participants.AddRange(await source.GetAsync(incidentId, cancellationToken).ConfigureAwait(false));
        }

        var teams = new List<Team>();
        foreach (var source in teamSources)
        {
            teams.AddRange(await source.GetTeamsAsync(incidentId, cancellationToken).ConfigureAwait(false));
        }

        var tasks = new List<IncidentTask>();
        foreach (var source in taskSources)
        {
            tasks.AddRange(await source.GetTasksAsync(incidentId, cancellationToken).ConfigureAwait(false));
        }

        var referencePoints = await incidents.GetReferencePointsAsync(incidentId, cancellationToken).ConfigureAwait(false);

        // ICD-004 section 1.18: open alerts and those resolved in the last 10 minutes; subject-found only for holders of alerts.subjectfound.receive.
        var alerts = await alertSource.GetAlertsAsync(incidentId, AlertViewerOf(http, incident.Mode), cancellationToken).ConfigureAwait(false);

        // Subjects at the caller's tier (FR-1001); a caller without a subject tier gets no `subjects` member, never sensitive fields.
        var viewer = ViewerOf(http, incident.Mode);
        IReadOnlyList<Sar.Contracts.Subject>? subjectItems = viewer is null ? null : (await subjects.ListAsync(incidentId, viewer, cancellationToken).ConfigureAwait(false)).Items;
        return Results.Json(new OperationsSnapshot { AsOfSeq = asOfSeq, Incident = incident, Participants = participants, ReferencePoints = referencePoints, Subjects = subjectItems, Teams = teams, Tasks = tasks, Alerts = alerts, Broadcasts = await broadcastSource.GetBroadcastsAsync(incidentId, cancellationToken).ConfigureAwait(false) }, ContractJson.Options);
    }

    private static IResult Problem(int status, string reasonCode, params (string Key, object Value)[] extensions)
    {
        var problem = new ProblemDetails { Status = status };
        problem.Extensions["reasonCode"] = reasonCode;
        foreach (var (key, value) in extensions)
        {
            problem.Extensions[key] = value;
        }

        return Results.Problem(problem);
    }
}
