using System.ComponentModel.DataAnnotations;

namespace Sar.Messaging;

/// <summary>Configuration section <c>Sar:Messaging</c>.</summary>
public sealed class MessagingOptions
{
    public const string Section = "Sar:Messaging";

    /// <summary>NATS server URL, for example <c>nats://nats:4222</c>.</summary>
    [Required]
    public string? Url { get; set; }
}
