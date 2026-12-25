using System.Text.Json;
using System.Text.Json.Nodes;

namespace HapsHub.Core;

/// <summary>
/// VRChat's messages can come in on two ports, the shared 9001 and HapsHub's own. Each one may only count once: after a
/// stall, "press, release, press, release" would otherwise turn a followed button on and off again.
/// </summary>
public sealed class OscPortGate
{
    private static readonly TimeSpan Quiet = TimeSpan.FromSeconds(2);
    private readonly object _lock = new();
    private DateTime? _lastOwn;
    private DateTime? _sharedAlone;
    private DateTime _lastShared;

    public void Reset()
    {
        lock (_lock) { _lastOwn = null; _sharedAlone = null; }
    }

    /// <summary>True when this message counts. The own port always does; 9001 only while the own port gets nothing.</summary>
    public bool Accept(bool ownPort, DateTime at)
    {
        lock (_lock)
        {
            if (ownPort)
            {
                _lastOwn = at;
                _sharedAlone = null;
                return true;
            }
            if (_lastOwn == null) return true;
            // The same messages may only be waiting on the own port, so 9001 has to be the only one talking for a while.
            if (_sharedAlone == null || at - _lastShared >= Quiet) _sharedAlone = at;
            _lastShared = at;
            return at - _sharedAlone >= Quiet;
        }
    }
}

/// <summary>
/// What is only true for one avatar (photo-settings-avatars.json, made from its Unity project): resting values, dials
/// with their own range, and every setting VRChat should report. Its entry goes into the photo so any viewer can use it.
/// </summary>
public static class AvatarKnownFacts
{
    public const string FileName = "photo-settings-avatars.json";

    public static JsonObject? Entry(string path, string avatarId)
    {
        if (avatarId.Length == 0 || !File.Exists(path)) return null;
        try { return JsonNode.Parse(File.ReadAllText(path))?[avatarId] as JsonObject; }
        catch (Exception ex) when (ex is JsonException or IOException or UnauthorizedAccessException or InvalidOperationException) { return null; }
    }

    /// <summary>The part of an entry the photo keeps, with the names VRChat didn't report. Null when there is nothing to add.</summary>
    public static JsonObject? ForPhoto(JsonObject? entry, AvatarSnapshot snapshot)
    {
        if (entry == null) return null;
        var known = new JsonObject();
        foreach (var part in new[] { "defaults", "curves" })
            if (entry[part] is JsonObject { Count: > 0 } facts) known[part] = facts.DeepClone();
        // Before a full read, a value that isn't there only means it hasn't changed yet.
        if (snapshot.Read == "full" && entry["expect"] is JsonArray expect)
        {
            var have = snapshot.Values.Keys.Select(Reported).ToHashSet();
            var missing = expect.Select(n => n?.ToString() ?? "").Where(n => n.Length > 0 && !have.Contains(Reported(n))).ToArray();
            if (missing.Length > 0) known["missing"] = new JsonArray(missing.Select(n => (JsonNode)JsonValue.Create(n)!).ToArray());
        }
        return known.Count > 0 ? known : null;
    }

    // VRChat sends a space in a name as an underscore.
    private static string Reported(string name) => name.Replace(' ', '_');
}
