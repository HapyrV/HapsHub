using System.Text.Json;

namespace HapsHub.Core;

/// <summary>The settings some avatar buttons change without leaving a value, as small state machines. From Data/avatar-states.json.</summary>
public sealed class AvatarStateRules
{
    public sealed record Move(int To, List<Condition> When, double? Wait);
    public sealed record Condition(string Name, string Op, double X);
    public sealed record State(string? Value, Dictionary<string, double> Writes, List<Move> Moves);
    public sealed record Machine(string Id, List<string> Needs, bool Helper, List<State> States, List<Move> Any);

    public List<string> Pulses { get; } = new();
    public List<Machine> Machines { get; } = new();

    private static readonly Lazy<AvatarStateRules> Built = new(() =>
    {
        using var stream = typeof(AvatarStateRules).Assembly.GetManifestResourceStream("HapsHub.avatar-states.json")
            ?? throw new InvalidOperationException("avatar-states.json is missing from the build");
        using var reader = new StreamReader(stream);
        return Parse(reader.ReadToEnd());
    });

    /// <summary>The rules shipped with HapsHub.</summary>
    public static AvatarStateRules Shipped => Built.Value;

    public static AvatarStateRules Parse(string json)
    {
        using var document = JsonDocument.Parse(json);
        var rules = new AvatarStateRules();
        rules.Pulses.AddRange(document.RootElement.GetProperty("pulses").EnumerateArray().Select(p => p.GetString()!));
        foreach (var m in document.RootElement.GetProperty("machines").EnumerateArray())
        {
            var states = m.GetProperty("states").EnumerateArray().Select(s => new State(
                s.TryGetProperty("value", out var value) ? value.GetString() : null,
                s.TryGetProperty("writes", out var writes) ? writes.EnumerateObject().ToDictionary(w => w.Name, w => w.Value.GetDouble()) : new(),
                Moves(s.GetProperty("moves")))).ToList();
            rules.Machines.Add(new Machine(m.GetProperty("id").GetString()!,
                m.GetProperty("needs").EnumerateArray().Select(n => n.GetString()!).ToList(),
                m.TryGetProperty("helper", out var helper) && helper.GetBoolean(), states,
                m.TryGetProperty("any", out var any) ? Moves(any) : new()));
        }
        return rules;

        static List<Move> Moves(JsonElement list) => list.EnumerateArray().Select(t => new Move(
            t.GetProperty("to").GetInt32(),
            t.GetProperty("when").EnumerateArray().Select(c => new Condition(c[0].GetString()!, c[1].GetString()!, c.GetArrayLength() > 2 ? c[2].GetDouble() : 0)).ToList(),
            t.TryGetProperty("wait", out var wait) ? wait.GetDouble() : null)).ToList();
    }
}

/// <summary>
/// Follows those settings from the values VRChat does report. If HapsHub starts after the avatar was put on, a machine
/// could be in any state, so every possible one is followed at once and presses narrow them down. The answer
/// is then a list of what it could be, never a guess.
/// </summary>
public sealed class AvatarStateTracker
{
    private static readonly TimeSpan Keep = TimeSpan.FromMinutes(5);
    private const double Frame = 0.02;       // Seconds. The avatar's logic moves one step per frame.
    private const double PulseLength = 0.3;  // Signals between machines last under 0.1 s.

    private readonly AvatarStateRules _rules;
    private readonly double _frame;
    private readonly List<(int State, double Since)>[] _now;
    private readonly Dictionary<string, double> _values = new();
    private readonly Dictionary<string, HashSet<double>> _pulses = new();
    private readonly Dictionary<string, double> _pulseUnsure = new();
    private readonly List<(DateTime At, int Machine, string[] Options)> _history = new();
    private readonly HashSet<string> _watched;
    private DateTime _start;
    private double _clock;
    private bool _busy;
    private readonly HashSet<string> _unseen = new();

    public AvatarStateTracker(AvatarStateRules rules, double frame = Frame)
    {
        _rules = rules;
        _frame = frame;
        _now = rules.Machines.Select(_ => new List<(int, double)>()).ToArray();
        _watched = rules.Machines.SelectMany(m => m.States.SelectMany(s => s.Moves).Concat(m.Any)).SelectMany(t => t.When).Select(c => c.Name)
            .Concat(rules.Machines.SelectMany(m => m.Needs)).Except(rules.Pulses).ToHashSet();
    }

    /// <param name="fresh">The avatar was just put on, so everything is in its first state. Otherwise it could be in any.</param>
    public void Start(DateTime at, bool fresh)
    {
        _start = at;
        _clock = 0;
        _values.Clear();
        _history.Clear();
        _pulseUnsure.Clear();
        _unseen.Clear();
        foreach (var pulse in _rules.Pulses) _pulses[pulse] = new() { 0 };
        for (var i = 0; i < _now.Length; i++)
        {
            _now[i].Clear();
            for (var s = 0; s < (fresh ? 1 : _rules.Machines[i].States.Count); s++) _now[i].Add((s, 0));
            Note(i);
        }
        _busy = true;
    }

    public void Set(string name, double value, DateTime at)
    {
        if (!_watched.Contains(name)) return;
        if (_values.TryGetValue(name, out var old) && old == value) return;
        Advance(at);
        // The avatar sees each value for at least one frame, even when the next one comes in the same moment.
        if (_unseen.Contains(name)) Step(_frame);
        _values[name] = value;
        _unseen.Add(name);
        _busy = true;
    }

    private void Advance(DateTime to)
    {
        var target = (to - _start).TotalSeconds;
        while (_clock + _frame <= target + 1e-6)
        {
            if (!_busy) { _clock = target; return; }
            Step(_frame);
        }
    }

    private void Step(double seconds)
    {
        _clock += seconds;
        _unseen.Clear();
        foreach (var (pulse, until) in _pulseUnsure.ToList())
        {
            if (_clock < until) continue;
            _pulses[pulse] = new() { 0 };
            _pulseUnsure.Remove(pulse);
        }

        var writes = new List<(string Name, double Value, bool Sure)>();
        var waiting = false;
        for (var i = 0; i < _now.Length; i++)
        {
            var machine = _rules.Machines[i];
            var next = new Dictionary<int, double>();
            var entered = new Dictionary<int, bool>();  // State, and whether every possibility just went into it.
            var moved = false;
            foreach (var (state, since) in _now[i])
            {
                var settled = false;
                foreach (var move in machine.Any.Concat(machine.States[state].Moves))
                {
                    if (move.Wait is { } wait && _clock - since < wait - 1e-6)
                    {
                        if (Holds(move.When) != false) waiting = true;
                        continue;
                    }
                    var holds = Holds(move.When);
                    if (holds == false) continue;
                    if (move.To == state && machine.Any.Contains(move)) { if (holds == true) { settled = true; Stay(state, since); break; } continue; }
                    if (!next.TryAdd(move.To, _clock)) next[move.To] = _clock;
                    entered[move.To] = true;
                    moved = true;
                    if (holds == true) { settled = true; break; }
                }
                if (!settled) Stay(state, since);
            }
            void Stay(int state, double since) { if (!next.TryAdd(state, since)) next[state] = Math.Max(next[state], since); }
            if (!moved) continue;
            waiting = true;
            foreach (var state in entered.Keys)
                foreach (var (name, value) in machine.States[state].Writes)
                    writes.Add((name, value, next.Count == 1));
            _now[i] = next.Select(n => (n.Key, n.Value)).ToList();
            Note(i);
        }
        foreach (var (name, value, sure) in writes)
        {
            if (!_pulses.TryGetValue(name, out var possible)) continue;
            if (sure) { _pulses[name] = new() { value }; _pulseUnsure.Remove(name); }
            else if (possible.Add(value) || possible.Count > 1) _pulseUnsure[name] = _clock + PulseLength;
        }
        _busy = waiting || writes.Count > 0 || _pulseUnsure.Count > 0;
    }

    /// <summary>True, false, or null when it can't be known.</summary>
    private bool? Holds(List<AvatarStateRules.Condition> when)
    {
        bool? all = true;
        foreach (var c in when)
        {
            if (_pulses.TryGetValue(c.Name, out var possible))
            {
                var hits = possible.Count(v => Test(c, v));
                if (hits == 0) return false;
                if (hits < possible.Count) all = null;
            }
            else if (!Test(c, _values.GetValueOrDefault(c.Name))) return false; // Not reported yet means still 0.
        }
        return all;
    }

    private static bool Test(AvatarStateRules.Condition c, double value) => c.Op switch
    {
        "=" => value == c.X,
        "!=" => value != c.X,
        ">" => value > c.X,
        "<" => value < c.X,
        "on" => value > 0.5,
        _ => value <= 0.5,
    };

    private void Note(int machine)
    {
        if (_rules.Machines[machine].Helper) return;
        var options = _now[machine].Select(s => _rules.Machines[machine].States[s.State].Value!).Distinct().ToArray();
        var last = _history.FindLastIndex(h => h.Machine == machine);
        if (last >= 0 && _history[last].Options.SequenceEqual(options)) return;
        var at = _start.AddSeconds(_clock);
        _history.Add((at, machine, options));
        if (_history.Count <= 4096) return;
        for (var i = 0; i < _history.Count; i++)
        {
            // Goes once it's old and a newer one for the same machine is old too.
            var entry = _history[i];
            if (at - entry.At <= Keep) break;
            var newer = _history.FindIndex(i + 1, h => h.Machine == entry.Machine);
            if (newer >= 0 && at - _history[newer].At > Keep) _history.RemoveAt(i--);
        }
    }

    /// <summary>What each setting was at that time. More than one entry: it could be any of them. Only settings this avatar has.</summary>
    public IReadOnlyDictionary<string, IReadOnlyList<string>> At(DateTime time)
    {
        Advance(time);
        var result = new Dictionary<string, IReadOnlyList<string>>();
        for (var i = 0; i < _now.Length; i++)
        {
            var machine = _rules.Machines[i];
            if (machine.Helper || !machine.Needs.All(_values.ContainsKey)) continue;
            var index = _history.FindLastIndex(h => h.Machine == i && h.At <= time);
            if (index < 0) index = _history.FindIndex(h => h.Machine == i);
            result[machine.Id] = _history[index].Options;
        }
        return result;
    }
}
