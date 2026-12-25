using HapsHub.Core;
using Newtonsoft.Json.Linq;
using VRCNext.Services;

namespace VRCNext;

// The worn avatar's gimmick settings in new screenshots: following them over OSC, and handing them to the photo.
public partial class AppShell
{
    private readonly AvatarSettingsRecorder _avatarSettings = new(_ => new AvatarStateTracker(AvatarStateRules.Shipped));
    private readonly SemaphoreSlim _avatarRead = new(1, 1);
    private readonly object _avatarFollowLock = new();
    private CancellationTokenSource? _avatarFollow;

    /// <summary>Called once at start-up, after the Hub modules are running.</summary>
    private void HookPhotoSettings()
    {
        HubModules.PhotoMetadata.Changed += FollowAvatarIfWanted;
        _logWatcher.WorldChanged += (_, _) => _avatarSettings.WorldChanged(DateTime.Now);
        FollowAvatarIfWanted();
    }

    private void FollowAvatarIfWanted()
    {
        try
        {
            lock (_avatarFollowLock)
            {
                var wanted = HubModules.PhotoMetadata.SettingsEnabled;
                if (wanted == (_avatarFollow != null)) return;
                if (!wanted)
                {
                    _avatarFollow!.Cancel();
                    _avatarFollow = null;
                    _chatboxCtrl.StopRecording();
                    return;
                }
                var stop = _avatarFollow = new CancellationTokenSource();
                _ = Task.Run(() => FollowAvatarAsync(stop.Token));
            }
        }
        catch (Exception ex)
        {
            CrashHandler.WriteEntry("FollowAvatarIfWanted", ex);
        }
    }

    // Keeps listening, and reads every value once after the avatar (re)loaded. VRChat only reports changes by itself.
    private async Task FollowAvatarAsync(CancellationToken stop)
    {
        while (!stop.IsCancellationRequested)
        {
            try
            {
                if (_chatboxCtrl.StartRecording(_avatarSettings.Set, _avatarSettings.AvatarChanged)
                    && _avatarSettings.NeedsRead && RelayController.IsVrcRunning()) await ReadAvatarAsync();
                await Task.Delay(TimeSpan.FromSeconds(4), stop);
            }
            catch (OperationCanceledException) { return; }
            catch (Exception ex)
            {
                CrashHandler.WriteEntry("FollowAvatar", ex);
                try { await Task.Delay(TimeSpan.FromSeconds(30), stop); } catch (OperationCanceledException) { return; }
            }
        }
    }

    private async Task ReadAvatarAsync()
    {
        if (_chatboxCtrl.Osc is not { } osc) return;
        await _avatarRead.WaitAsync();
        try
        {
            var asked = DateTime.Now;
            if (await osc.ReadLiveAsync(TimeSpan.FromSeconds(3)) is not { Values.Count: > 0 } live) return;
            // A change made during the read may be in the answer before its own message is here. That message knows the time.
            await Task.Delay(200);
            var (worn, since) = _avatarSettings.Worn;
            // Just after a change VRChat may still list the avatar before it. The next round reads it again.
            if (live.AvatarId.Length > 0 && worn.Length > 0 && live.AvatarId != worn && asked - since < TimeSpan.FromSeconds(15)) return;
            var id = live.AvatarId.Length > 0 ? live.AvatarId : worn.Length > 0 ? worn : _core.VrcApi.CurrentAvatarId ?? "";
            _avatarSettings.Sync(id, live.Values.Select(v => new KeyValuePair<string, object>(v.name, v.value)), asked, DateTime.Now);
        }
        finally
        {
            _avatarRead.Release();
        }
    }

    /// <summary>The settings entry for a photo that was just taken, or null when it shouldn't get one.</summary>
    private async Task<string?> PhotoSettingsForAsync(string path)
    {
        if (!HubModules.PhotoMetadata.SettingsEnabled) return null;
        // Only new photos: an older one that turns up in the folder was taken with settings nobody knows any more.
        if (AvatarSettingsRecorder.TakenAt(Path.GetFileName(path)) is not { } taken || (DateTime.Now - taken).Duration() > TimeSpan.FromMinutes(2)) return null;
        try
        {
            // Repairs anything that got lost on the way. A value that changed after the photo doesn't touch it.
            if (RelayController.IsVrcRunning()) await ReadAvatarAsync();
            var snapshot = _avatarSettings.At(taken)
                ?? new AvatarSnapshot(_core.VrcApi.CurrentAvatarId ?? "", "", taken, "none", new Dictionary<string, object>(), new Dictionary<string, IReadOnlyList<string>>());
            var entry = AvatarKnownFacts.Entry(HubPaths.Data(AvatarKnownFacts.FileName), snapshot.AvatarId);
            return AvatarSettingsRecorder.ToJson(snapshot with { AvatarName = entry?["name"]?.ToString() ?? await AvatarNameAsync(snapshot.AvatarId) }, AvatarKnownFacts.ForPhoto(entry, snapshot));
        }
        catch (Exception ex)
        {
            CrashHandler.WriteEntry("PhotoSettingsFor", ex);
            return null;
        }
    }

    private async Task<string> AvatarNameAsync(string avatarId)
    {
        if (!avatarId.StartsWith("avtr_", StringComparison.Ordinal)) return "";
        try { return (await _core.Avatars.GetAvatarAsync(avatarId).WaitAsync(TimeSpan.FromSeconds(5)))?["name"]?.ToString() ?? ""; }
        catch (Exception) { return ""; } // The name is only a nicety: offline, private or slow all mean "without".
    }

    private void SendPhotoSettings(string path)
    {
        JObject? data = null;
        try
        {
            if (path.EndsWith(".png", StringComparison.OrdinalIgnoreCase) && File.Exists(path) && PngMetadata.ReadSettings(path) is { } text)
                data = JObject.Parse(text);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or Newtonsoft.Json.JsonException) { }
        SendToJS("hubPhotoSettings", new { path, found = data != null, data });
    }
}
