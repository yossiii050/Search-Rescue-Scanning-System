namespace Sar.Authorization;

/// <summary>
/// The capability catalog (ADR-0013, SRS Appendix A). Every capability of Appendix A is listed; a test compares the catalog and
/// <c>bundles.default.json</c> with the Appendix table. Code checks capabilities, never role names.
/// </summary>
public static class Capabilities
{
    /// <summary><c>accountability.view</c>; used by FR-212.</summary>
    public const string AccountabilityView = "accountability.view";

    /// <summary><c>alerts.acknowledge</c>; used by FR-802, FR-803.</summary>
    public const string AlertsAcknowledge = "alerts.acknowledge";

    /// <summary><c>alerts.subjectfound.receive</c>; used by FR-809.</summary>
    public const string AlertsSubjectfoundReceive = "alerts.subjectfound.receive";

    /// <summary><c>audit.view</c>; used by FR-115.</summary>
    public const string AuditView = "audit.view";

    /// <summary><c>broadcast.critical.send</c>; used by FR-811.</summary>
    public const string BroadcastCriticalSend = "broadcast.critical.send";

    /// <summary><c>c2.view</c>; used by FR-701.</summary>
    public const string C2View = "c2.view";

    /// <summary><c>findings.manage</c>; used by FR-813, FR-814.</summary>
    public const string FindingsManage = "findings.manage";

    /// <summary><c>incidents.close</c>; used by FR-213.</summary>
    public const string IncidentsClose = "incidents.close";

    /// <summary><c>incidents.close.override</c>; used by FR-213.</summary>
    public const string IncidentsCloseOverride = "incidents.close.override";

    /// <summary><c>incidents.create</c>; used by FR-201.</summary>
    public const string IncidentsCreate = "incidents.create";

    /// <summary><c>incidents.edit</c>; used by FR-204.</summary>
    public const string IncidentsEdit = "incidents.edit";

    /// <summary><c>incidents.endsearch</c>; used by FR-211.</summary>
    public const string IncidentsEndsearch = "incidents.endsearch";

    /// <summary><c>incidents.export</c>; used by FR-907, FR-908, FR-909.</summary>
    public const string IncidentsExport = "incidents.export";

    /// <summary><c>incidents.join</c>; used by FR-301, FR-303, FR-320.</summary>
    public const string IncidentsJoin = "incidents.join";

    /// <summary><c>incidents.killswitch</c>; used by FR-1008.</summary>
    public const string IncidentsKillswitch = "incidents.killswitch";

    /// <summary><c>incidents.refpoints.manage</c>; used by FR-206, FR-707, FR-814.</summary>
    public const string IncidentsRefpointsManage = "incidents.refpoints.manage";

    /// <summary><c>incidents.searcharea.edit</c>; used by FR-207, FR-707.</summary>
    public const string IncidentsSearchareaEdit = "incidents.searcharea.edit";

    /// <summary><c>incidents.settings.edit</c>; used by FR-504, FR-612.</summary>
    public const string IncidentsSettingsEdit = "incidents.settings.edit";

    /// <summary><c>incidents.view</c>; used by FR-216.</summary>
    public const string IncidentsView = "incidents.view";

    /// <summary><c>log.view</c>; used by FR-901, FR-905.</summary>
    public const string LogView = "log.view";

    /// <summary><c>log.write</c>; used by FR-903.</summary>
    public const string LogWrite = "log.write";

    /// <summary><c>messages.broadcast</c>; used by FR-816.</summary>
    public const string MessagesBroadcast = "messages.broadcast";

    /// <summary><c>messages.send</c>; used by FR-817, FR-818.</summary>
    public const string MessagesSend = "messages.send";

    /// <summary><c>participants.approve</c>; used by FR-305.</summary>
    public const string ParticipantsApprove = "participants.approve";

    /// <summary><c>participants.release</c>; used by FR-318.</summary>
    public const string ParticipantsRelease = "participants.release";

    /// <summary><c>participants.remove</c>; used by FR-319.</summary>
    public const string ParticipantsRemove = "participants.remove";

    /// <summary><c>participants.view</c>; used by FR-308, FR-315.</summary>
    public const string ParticipantsView = "participants.view";

    /// <summary><c>qualifications.catalog.manage</c>; used by FR-109.</summary>
    public const string QualificationsCatalogManage = "qualifications.catalog.manage";

    /// <summary><c>reports.critical.send</c>; used by FR-806.</summary>
    public const string ReportsCriticalSend = "reports.critical.send";

    /// <summary><c>reports.send</c>; used by FR-812.</summary>
    public const string ReportsSend = "reports.send";

    /// <summary><c>reports.verify</c>; used by FR-809.</summary>
    public const string ReportsVerify = "reports.verify";

    /// <summary><c>scan.operate</c>; used by FR-503.</summary>
    public const string ScanOperate = "scan.operate";

    /// <summary><c>simulation.manage</c>; used by FR-513, FR-514.</summary>
    public const string SimulationManage = "simulation.manage";

    /// <summary><c>sos.resolve</c>; used by FR-808.</summary>
    public const string SosResolve = "sos.resolve";

    /// <summary><c>subjects.manage</c>; used by FR-208, FR-209.</summary>
    public const string SubjectsManage = "subjects.manage";

    /// <summary><c>subjects.resolve</c>; used by FR-210.</summary>
    public const string SubjectsResolve = "subjects.resolve";

    /// <summary><c>subjects.sensitive.audit</c>; used by FR-1007.</summary>
    public const string SubjectsSensitiveAudit = "subjects.sensitive.audit";

    /// <summary><c>subjects.sensitive.view</c>; used by FR-1001, FR-1006.</summary>
    public const string SubjectsSensitiveView = "subjects.sensitive.view";

    /// <summary><c>subjects.view.basic</c>; used by FR-1001.</summary>
    public const string SubjectsViewBasic = "subjects.view.basic";

    /// <summary><c>subjects.view.extended</c>; used by FR-1001.</summary>
    public const string SubjectsViewExtended = "subjects.view.extended";

    /// <summary><c>tasks.distribute</c>; used by FR-405.</summary>
    public const string TasksDistribute = "tasks.distribute";

    /// <summary><c>tasks.manage</c>; used by FR-401, FR-403, FR-409, FR-410, FR-412, FR-612, FR-707.</summary>
    public const string TasksManage = "tasks.manage";

    /// <summary><c>tasks.respond</c>; used by FR-404, FR-408.</summary>
    public const string TasksRespond = "tasks.respond";

    /// <summary><c>teams.invite</c>; used by FR-310.</summary>
    public const string TeamsInvite = "teams.invite";

    /// <summary><c>teams.manage</c>; used by FR-309, FR-313, FR-314.</summary>
    public const string TeamsManage = "teams.manage";

    /// <summary><c>users.block</c>; used by FR-113.</summary>
    public const string UsersBlock = "users.block";

    /// <summary><c>users.credentials.reset</c>; used by FR-117.</summary>
    public const string UsersCredentialsReset = "users.credentials.reset";

    /// <summary><c>users.qualifications.manage</c>; used by FR-110.</summary>
    public const string UsersQualificationsManage = "users.qualifications.manage";

    /// <summary><c>users.roles.manage</c>; used by FR-108.</summary>
    public const string UsersRolesManage = "users.roles.manage";

    /// <summary><c>users.view</c>; used by FR-114.</summary>
    public const string UsersView = "users.view";

    public static IReadOnlyList<string> All { get; } =
    [
        AccountabilityView,
        AlertsAcknowledge,
        AlertsSubjectfoundReceive,
        AuditView,
        BroadcastCriticalSend,
        C2View,
        FindingsManage,
        IncidentsClose,
        IncidentsCloseOverride,
        IncidentsCreate,
        IncidentsEdit,
        IncidentsEndsearch,
        IncidentsExport,
        IncidentsJoin,
        IncidentsKillswitch,
        IncidentsRefpointsManage,
        IncidentsSearchareaEdit,
        IncidentsSettingsEdit,
        IncidentsView,
        LogView,
        LogWrite,
        MessagesBroadcast,
        MessagesSend,
        ParticipantsApprove,
        ParticipantsRelease,
        ParticipantsRemove,
        ParticipantsView,
        QualificationsCatalogManage,
        ReportsCriticalSend,
        ReportsSend,
        ReportsVerify,
        ScanOperate,
        SimulationManage,
        SosResolve,
        SubjectsManage,
        SubjectsResolve,
        SubjectsSensitiveAudit,
        SubjectsSensitiveView,
        SubjectsViewBasic,
        SubjectsViewExtended,
        TasksDistribute,
        TasksManage,
        TasksRespond,
        TeamsInvite,
        TeamsManage,
        UsersBlock,
        UsersCredentialsReset,
        UsersQualificationsManage,
        UsersRolesManage,
        UsersView,
    ];
}

/// <summary>Scope qualifier of a grant (SRS Appendix A legend).</summary>
public enum CapabilityScope
{
    /// <summary>Granted everywhere.</summary>
    Unrestricted = 0,

    /// <summary><c>E</c>: granted only in Exercise-mode incidents.</summary>
    Exercise = 1,

    /// <summary><c>T</c>: granted only for the Team Leader's own team (incident-scoped appointment, FR-112). Appointments arrive in Sprint 6; until then the qualifier is never satisfied.</summary>
    OwnTeam = 2,
}

/// <summary>One capability of a bundle with its scope.</summary>
public sealed class CapabilityGrant
{
    public string Capability { get; set; } = string.Empty;

    public CapabilityScope Scope { get; set; } = CapabilityScope.Unrestricted;
}

/// <summary>What an action is about: the mode of the incident (<c>exercise</c> or <c>real</c>), when known.</summary>
public readonly record struct IncidentScope(string? Mode)
{
    public static IncidentScope None { get; } = new(null);

    public static IncidentScope Of(string? mode) => new(mode);

    public bool IsExercise => string.Equals(Mode, "exercise", StringComparison.Ordinal);
}
