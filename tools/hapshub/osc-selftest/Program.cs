// Runs HapsHub's OSC side against a stand-in for VRChat that finds apps the way VRChat does. While VRChat is open only the reading of its list is checked.
//   dotnet run --project tools/hapshub/osc-selftest
using System.Net;
using System.Net.Sockets;
using System.Text;
using HapsHub.Core;
using VRC.OSCQuery;
using VRCNext;

var failed = 0;
void Check(string name, bool ok) { Console.WriteLine($"{(ok ? "ok   " : "FAIL ")} {name}"); if (!ok) failed++; }
async Task<bool> Until(Func<bool> done, double seconds) { var end = DateTime.Now.AddSeconds(seconds); while (DateTime.Now < end) { if (done()) return true; await Task.Delay(50); } return done(); }

// VRChat's list, with a value that lost its place to a folder of the same name: with a type but no value, and with neither.
var listed = new Dictionary<string, object>();
OscService.WalkOscQueryParams(OSCQueryRootNode.FromString("""
    {"FULL_PATH":"/","CONTENTS":{"avatar":{"FULL_PATH":"/avatar","CONTENTS":{"parameters":{"FULL_PATH":"/avatar/parameters","CONTENTS":{
        "On":{"FULL_PATH":"/avatar/parameters/On","ACCESS":3,"TYPE":"T","VALUE":[false]},
        "Fly":{"FULL_PATH":"/avatar/parameters/Fly","CONTENTS":{"Speed":{"FULL_PATH":"/avatar/parameters/Fly/Speed","ACCESS":3,"TYPE":"f","VALUE":[0.5]}}},
        "Dash":{"FULL_PATH":"/avatar/parameters/Dash","ACCESS":3,"TYPE":"T","CONTENTS":{"Right":{"FULL_PATH":"/avatar/parameters/Dash/Right","ACCESS":3,"TYPE":"i","VALUE":[2]}}}}}}}}}
    """)!, (name, value, _) => listed[name] = value, _ => { });
Check($"a value VRChat lists without saying what it is stays unknown ({string.Join(", ", listed.Keys)})", listed.Count == 3 && listed["On"].Equals(false) && listed["Fly/Speed"].Equals(0.5f) && listed["Dash/Right"].Equals(2));
if (System.Diagnostics.Process.GetProcessesByName("VRChat").Length > 0) { Console.WriteLine("VRChat is open, so the rest was not run. Close it for the full test."); return failed == 0 ? 2 : 1; }

using var game = new OSCQueryServiceBuilder().WithServiceName("VRChat-Client-SELFTEST").WithHostIP(IPAddress.Loopback).WithTcpPort(Extensions.GetAvailableTcpPort())
    .WithUdpPort(Extensions.GetAvailableUdpPort()).WithDiscovery(new MeaModDiscovery(null)).StartHttpServer().AdvertiseOSC().AdvertiseOSCQuery().Build();
game.AddEndpoint("/avatar/change", "s", Attributes.AccessValues.ReadWrite, new object[] { "avtr_test" });
game.AddEndpoint("/avatar/parameters/VirtualLens2_Zoom", "f", Attributes.AccessValues.ReadWrite, new object[] { 0.25f });
game.AddEndpoint("/avatar/parameters/ShF_EnableLocal", "T", Attributes.AccessValues.ReadWrite, new object[] { true });

static byte[] Osc(string address, object value)
{
    var buffer = new List<byte>();
    void Text(string s) { buffer.AddRange(Encoding.UTF8.GetBytes(s)); do buffer.Add(0); while (buffer.Count % 4 != 0); }
    Text(address);
    switch (value)
    {
        case string s: Text(",s"); Text(s); break;
        case bool b: Text(b ? ",T" : ",F"); break;
        case float f: Text(",f"); buffer.AddRange(BitConverter.GetBytes(f).Reverse()); break;
        case int i: Text(",i"); buffer.AddRange(BitConverter.GetBytes(i).Reverse()); break;
    }
    return buffer.ToArray();
}

var heard = new List<(string Name, object Value)>();
var avatars = new List<string>();
var page = 0;
var recorder = new AvatarSettingsRecorder(_ => new AvatarStateTracker(AvatarStateRules.Shipped));
var ownQueryPort = 0;
using var osc = new VRCNext.OscService(line =>
{
    Console.WriteLine("      " + line);
    if (System.Text.RegularExpressions.Regex.Match(line, @"query :(\d+)") is { Success: true } found) ownQueryPort = int.Parse(found.Groups[1].Value);
});
osc.SetRecorder((n, v, at) => { lock (heard) heard.Add((n, v)); recorder.Set(n, v, at); }, (id, at) => { lock (avatars) avatars.Add(id); recorder.AvatarChanged(id, at); });
Check("the recorder starts", osc.Start(shared: false));

using (var other = new UdpClient())
{
    var free = true;
    try { other.Client.ExclusiveAddressUse = true; other.Client.Bind(new IPEndPoint(IPAddress.Any, 9001)); } catch (SocketException) { free = false; }
    Check("port 9001 stays free for other apps", free);
}

// What VRChat does: find the app, look for /avatar in its list, send to the port it names.
// By port, not only by name: an open HapsHub advertises the same name and must not get these values.
OSCQueryServiceProfile? app = null;
await Until(() => { game.RefreshServices(); app = game.GetOSCQueryServices().FirstOrDefault(s => s.name == AppInfo.AppName && s.port == ownQueryPort); return app != null; }, 10);
Check("VRChat can find HapsHub", app != null);
if (app == null) return 1;
var tree = await Extensions.GetOSCTree(app.address, app.port);
Check("HapsHub's list says it wants avatar values", tree.GetNodeWithPath("/avatar") != null);
var port = (await Extensions.GetHostInfo(app.address, app.port)).oscPort;
using var send = new UdpClient();
void To(int target, string name, object value) { var data = Osc(name.StartsWith('/') ? name : "/avatar/parameters/" + name, value); send.Send(data, data.Length, new IPEndPoint(IPAddress.Loopback, target)); }

To(port, "/avatar/change", "avtr_test");
To(port, "Zoom", 0.5f);
Check("an avatar change and a value arrive on its own port", await Until(() => heard.Count == 1 && avatars.Count == 1, 3));

var live = await osc.ReadLiveAsync(TimeSpan.FromSeconds(8));
Check("all values and the avatar's id can be read", live is { AvatarId: "avtr_test" } l && l.Values.Count == 2);
if (live != null) recorder.Sync(live.Value.AvatarId, live.Value.Values.Select(v => new KeyValuePair<string, object>(v.name, v.value)), DateTime.Now, DateTime.Now);
var now = recorder.At(DateTime.Now)!;
Check("the recorder has them all", now is { Read: "full", AvatarId: "avtr_test" } && now.Values.Count == 3 && now.Values["ShF_EnableLocal"].Equals(true));

osc.SetParamCallback((_, _, _) => Interlocked.Increment(ref page));
Check("the OSC page can join and gets 9001 too", osc.Start());
heard.Clear();
foreach (var target in new[] { 9001, port }) { To(target, "VRCLFeatureToggle", 14); To(target, "VRCLFeatureToggle", 0); }
await Task.Delay(500);
Check($"a press sent to both ports counts once ({heard.Count} heard, page {page})", heard.Count == 2 && page == 2);
osc.StopShared();
osc.SetParamCallback(null);
To(port, "Zoom", 0.75f);
Check("the page can leave and recording goes on", await Until(() => heard.Count == 3, 3));
osc.Stop();
Check("it can stop and start again", osc.Start(shared: false));
Console.WriteLine(failed == 0 ? "All checks passed." : $"{failed} failed.");
return failed == 0 ? 0 : 1;
