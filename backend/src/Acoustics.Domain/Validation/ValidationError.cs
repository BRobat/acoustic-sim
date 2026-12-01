namespace Acoustics.Domain.Validation;

/// <summary>
/// One broken rule. <see cref="Ids"/> lists the geometry elements involved (wall, vertex, source… ids)
/// so the editor can highlight them (spec §4).
/// </summary>
public sealed record ValidationError(string Code, string Message, IReadOnlyList<string> Ids)
{
    public ValidationError(string code, string message, params string[] ids)
        : this(code, message, (IReadOnlyList<string>)ids) { }
}
