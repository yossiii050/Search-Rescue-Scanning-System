using System.Diagnostics;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Sar.Messaging;
using Sar.Messaging.CrashProbe;
using Sar.Messaging.Outbox;

// Test helper (S2-06 AC 3): commits a state change with its outbox events, then kills its own process
// before any relay can publish. Arguments: <connection string> <incident id> <event type> <count>.
var options = new DbContextOptionsBuilder<ProbeDbContext>().UseNpgsql(args[0]).Options;
var incident = Guid.Parse(args[1]);
var count = int.Parse(args[3], System.Globalization.CultureInfo.InvariantCulture);

await using (var context = new ProbeDbContext(options))
{
    context.Widgets.Add(new Widget { Id = Guid.NewGuid(), Name = "committed-before-crash" });
    for (var n = 0; n < count; n++)
    {
        context.AddToOutbox(new EventEnvelope
        {
            Id = Guid.NewGuid(),
            Type = args[2],
            Source = "crash-probe",
            Time = DateTimeOffset.UtcNow,
            IncidentId = incident,
            Data = JsonSerializer.SerializeToElement(new { n }),
        });
    }

    await context.SaveChangesAsync();
}

Console.WriteLine("COMMITTED");
await Console.Out.FlushAsync();
Process.GetCurrentProcess().Kill();
await Task.Delay(Timeout.Infinite);
