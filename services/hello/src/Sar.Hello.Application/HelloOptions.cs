using System.ComponentModel.DataAnnotations;

namespace Sar.Hello.Application;

/// <summary>Configuration section <c>Sar:Hello</c>. Required: the service refuses to start without it.</summary>
public sealed class HelloOptions
{
    public const string Section = "Sar:Hello";

    [Required]
    public string? Greeting { get; set; }
}
