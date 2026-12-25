using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace HapsHub.Core;

/// <summary>What the avatar was set to at one moment, as kept in a photo.</summary>
/// <param name="Read">"full": every value was read. "partial": only what changed since HapsHub started. "none": VRChat sent nothing.</param>
/// <param name="States">Settings the avatar keeps without a value of their own, by name. More than one entry: it could be any of them.</param>
public sealed record AvatarSnapshot(
    string AvatarId, string AvatarName, DateTime Taken, string Read,
    IReadOnlyDictionary<string, object> Values, IReadOnlyDictionary<string, IReadOnlyList<string>> States);

/// <summary>
/// Follows the worn avatar's values as VRChat reports them, and can tell what they were a moment ago. A photo's file
/// shows up seconds after the shot, so the values have to be looked up by the time in its name, not read when it lands.
/// </summary>
public sealed class AvatarSettingsRecorder
{
    private static readonly TimeSpan Keep = TimeSpan.FromMinutes(5);
    private readonly object _lock = new();
    private readonly List<Session> _sessions = new();
    private readonly Func<string, AvatarStateTracker?> _trackerFor;

    /// <summary>One avatar, from putting it on until the next one.</summary>
    private sealed class Session
    {
        public string AvatarId = "";
        public DateTime Start;
        public DateTime? End;
        public DateTime? FullAt;
        public bool NeedsRead = true;
        public readonly Dictionary<string, object> Values = new();
        /// <summary>When VRChat last said what a value is, whether it had changed or not.</summary>
        public readonly Dictionary<string, DateTime> SeenAt = new();
        public readonly List<(DateTime At, string Name, object? Old)> Changes = new();
        public AvatarStateTracker? Tracker;
    }

    public AvatarSettingsRecorder(Func<string, AvatarStateTracker?>? trackerFor = null) => _trackerFor = trackerFor ?? (_ => null);

    /// <summary>A new avatar was put on. Its values start over, and whatever it keeps inside starts at rest.</summary>
    public void AvatarChanged(string avatarId, DateTime at)
    {
        lock (_lock)
        {
            if (_sessions.Count > 0) _sessions[^1].End = at;
            _sessions.RemoveAll(s => s.End is { } end && at - end > Keep);
            _sessions.Add(new Session { AvatarId = avatarId, Start = at, Tracker = _trackerFor(avatarId) });
            _sessions[^1].Tracker?.Start(at, fresh: true);
        }
    }

    /// <summary>
    /// The avatar loads again in a new world: it keeps its values, but what it holds inside is back at rest. Some values
    /// may start over too, so they need another read.
    /// </summary>
    public void WorldChanged(DateTime at)
    {
        lock (_lock)
        {
            if (_sessions.Count == 0) return;
            var last = _sessions[^1];
            last.End = at;
            var session = new Session { AvatarId = last.AvatarId, Start = at, FullAt = last.FullAt, Tracker = last.AvatarId.Length > 0 ? _trackerFor(last.AvatarId) : null };
            session.Tracker?.Start(at, fresh: true);
            foreach (var (name, value) in last.Values)
            {
                session.Values[name] = value;
                session.Tracker?.Set(name, Number(value), at);
            }
            _sessions.RemoveAll(s => s.End is { } end && at - end > Keep);
            _sessions.Add(session);
        }
    }

    /// <summary>The worn avatar, as far as VRChat has said, and since when.</summary>
    public (string AvatarId, DateTime Since) Worn
    {
        get { lock (_lock) return _sessions.Count > 0 ? (_sessions[^1].AvatarId, _sessions[^1].Start) : ("", DateTime.MinValue); }
    }

    /// <summary>True until every value was read since the avatar last loaded.</summary>
    public bool NeedsRead
    {
        get { lock (_lock) return _sessions.Count == 0 || _sessions[^1].NeedsRead; }
    }

    public void Set(string name, object value, DateTime at)
    {
        lock (_lock) Apply(Current("", at), name, value, at);
    }

    /// <summary>
    /// Every value the avatar has right now. <paramref name="asked"/> is when they were asked for: a value that VRChat
    /// reported after that is newer and wins.
    /// </summary>
    public void Sync(string avatarId, IEnumerable<KeyValuePair<string, object>> live, DateTime asked, DateTime at)
    {
        lock (_lock)
        {
            var session = Current(avatarId, at);
            foreach (var (name, value) in live)
            {
                var seen = session.SeenAt.TryGetValue(name, out var last) ? last : (DateTime?)null;
                if (seen >= asked) continue;
                // A value nobody announced was already there: an old photo must see it too, so it isn't a change.
                if (!session.Values.TryGetValue(name, out var old)) session.Values[name] = value;
                // One that changed without a word did so at some point since it was last seen. Each moment in between gets
                // the value seen closest to it, so the photo this read is for gets the new one. Not seen since the avatar
                // loaded: it has been like this since then.
                else if (!Same(old, value)) Apply(session, name, value, seen is { } from ? from + (asked - from) / 2 : session.Start);
                session.Tracker?.Set(name, Number(value), at);
                session.SeenAt[name] = asked;
            }
            session.FullAt ??= at;
            session.NeedsRead = false;
        }
    }

    private Session Current(string avatarId, DateTime at)
    {
        var last = _sessions.Count > 0 ? _sessions[^1] : null;
        if (last != null && (avatarId.Length == 0 || last.AvatarId == avatarId)) return last;
        if (last != null && last.AvatarId.Length == 0)
        {
            // Values came in before the avatar was known. It was already worn, so nothing is sure about what it keeps inside.
            last.AvatarId = avatarId;
            last.Tracker = _trackerFor(avatarId);
            last.Tracker?.Start(at, fresh: false);
            foreach (var (name, value) in last.Values) last.Tracker?.Set(name, Number(value), at);
            return last;
        }
        if (last != null) last.End = at;
        var session = new Session { AvatarId = avatarId, Start = at, Tracker = avatarId.Length > 0 ? _trackerFor(avatarId) : null };
        session.Tracker?.Start(at, fresh: false);
        _sessions.Add(session);
        return session;
    }

    private static void Apply(Session session, string name, object value, DateTime at)
    {
        session.SeenAt[name] = at;
        session.Values.TryGetValue(name, out var old);
        if (old != null && Same(old, value)) return;
        session.Values[name] = value;
        // Nearly always the last one. Only a change that was found out later belongs further back.
        var place = session.Changes.Count;
        while (place > 0 && session.Changes[place - 1].At > at) place--;
        session.Changes.Insert(place, (at, name, old));
        // Face tracking sends hundreds of values a second, so old ones go in batches.
        if (session.Changes.Count > 20000 || (session.Changes.Count & 1023) == 0) session.Changes.RemoveAll(c => at - c.At > Keep);
        session.Tracker?.Set(name, Number(value), at);
    }

    /// <summary>What was set at this time. Null when nothing at all is known about it.</summary>
    public AvatarSnapshot? At(DateTime time)
    {
        lock (_lock)
        {
            // A photo from just before HapsHub's first contact still belongs to the avatar that was already on.
            var session = _sessions.LastOrDefault(s => s.Start <= time) ?? (_sessions.Count > 0 ? _sessions[0] : null);
            if (session == null) return null;
            var values = new Dictionary<string, object>(session.Values);
            for (var i = session.Changes.Count - 1; i >= 0; i--)
            {
                var change = session.Changes[i];
                if (change.At <= time) break;
                if (change.Old == null) continue; // First report of a value: what it was before isn't known, so the closest one stays.
                values[change.Name] = change.Old;
            }
            var states = session.Tracker?.At(time) ?? new Dictionary<string, IReadOnlyList<string>>();
            return new AvatarSnapshot(session.AvatarId, "", time, session.FullAt != null ? "full" : values.Count > 0 ? "partial" : "none", values, states);
        }
    }

    private static bool Same(object a, object b) => a.Equals(b) || Math.Abs(Number(a) - Number(b)) < 1e-6 && a.GetType() == b.GetType();

    internal static double Number(object value) => value switch
    {
        bool b => b ? 1 : 0,
        float f => f,
        double d => d,
        int i => i,
        long l => l,
        _ => 0,
    };

    // ---- The entry in the photo ----

    /// <param name="known">What is only true for this avatar, from <see cref="AvatarKnownFacts"/>.</param>
    public static string ToJson(AvatarSnapshot snapshot, JsonObject? known = null)
    {
        var values = new JsonObject();
        foreach (var (name, value) in snapshot.Values.OrderBy(v => v.Key, StringComparer.Ordinal))
        {
            values[name] = value switch
            {
                bool b => JsonValue.Create(b),
                int i => JsonValue.Create(i),
                float or double => JsonValue.Create(Math.Round(Number(value), 5)),
                _ => JsonValue.Create(Convert.ToString(value, CultureInfo.InvariantCulture)),
            };
        }
        var states = new JsonObject();
        foreach (var (name, options) in snapshot.States.OrderBy(s => s.Key, StringComparer.Ordinal))
            states[name] = options.Count == 1 ? JsonValue.Create(options[0]) : new JsonArray(options.Select(o => (JsonNode)JsonValue.Create(o)!).ToArray());
        var entry = new JsonObject
        {
            ["application"] = "HapsHub",
            ["version"] = 1,
            ["avatar"] = new JsonObject { ["id"] = snapshot.AvatarId, ["name"] = snapshot.AvatarName },
            ["taken"] = snapshot.Taken.ToString("yyyy-MM-ddTHH:mm:ss.fff", CultureInfo.InvariantCulture),
            ["read"] = snapshot.Read,
            ["values"] = values,
            ["states"] = states,
        };
        if (known != null) entry["known"] = known;
        return entry.ToJsonString(new JsonSerializerOptions { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping });
    }

    private static readonly Regex PhotoTime = new(@"(\d{4})-(\d\d)-(\d\d)_(\d\d)-(\d\d)-(\d\d)[.\-](\d{3})", RegexOptions.CultureInvariant);

    /// <summary>When a VRChat photo was taken, from its name (local time). The file's own date is later: it's when saving ended.</summary>
    public static DateTime? TakenAt(string fileName)
    {
        var match = PhotoTime.Match(fileName);
        if (!match.Success) return null;
        var parts = Enumerable.Range(1, 7).Select(i => int.Parse(match.Groups[i].Value, CultureInfo.InvariantCulture)).ToArray();
        try { return new DateTime(parts[0], parts[1], parts[2], parts[3], parts[4], parts[5], parts[6], DateTimeKind.Local); }
        catch (ArgumentOutOfRangeException) { return null; }
    }
}
