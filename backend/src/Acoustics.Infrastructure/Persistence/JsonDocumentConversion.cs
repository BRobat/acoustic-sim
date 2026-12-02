using System.Runtime.CompilerServices;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Acoustics.Infrastructure.Persistence;

/// <summary>
/// Stores a typed C# object in a jsonb column using System.Text.Json (camelCase, enums as strings),
/// so the stored document has the same shape as the API JSON (spec §3.2).
/// </summary>
internal static class JsonDocumentConversion
{
    public static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter() },
        // jsonb re-orders object keys, so the "kind" discriminator of polymorphic types may not come first.
        AllowOutOfOrderMetadataProperties = true,
    };

    public static PropertyBuilder<T> HasJsonbConversion<T>(this PropertyBuilder<T> property) where T : class
    {
        // Documents are immutable, so "changed" simply means "a different object was assigned".
        var comparer = new ValueComparer<T>(
            (a, b) => ReferenceEquals(a, b),
            v => RuntimeHelpers.GetHashCode(v),
            v => v);

        property
            .HasColumnType("jsonb")
            .HasConversion(
                v => JsonSerializer.Serialize(v, Options),
                s => JsonSerializer.Deserialize<T>(s, Options)!,
                comparer);
        return property;
    }
}
