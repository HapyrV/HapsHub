using System.Text;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace VRCNext.Services;

public class WorldAPI
{
    private readonly VRChatApiService ctx;
    private readonly Dictionary<string, Task<JObject?>> _worldFetchTasks = new();

    private const int MemCacheMax = 256;
    private readonly object _worldCacheLock = new();
    private readonly Dictionary<string, LinkedListNode<(string worldId, JObject world)>> _worldCacheMap = new();
    private readonly LinkedList<(string worldId, JObject world)> _worldCacheLru = new();

    public int CachedWorldCount { get { lock (_worldCacheLock) return _worldCacheMap.Count; } }

    private bool TryGetCachedWorld(string worldId, out JObject world)
    {
        lock (_worldCacheLock)
        {
            if (_worldCacheMap.TryGetValue(worldId, out var node))
            {
                _worldCacheLru.Remove(node);
                _worldCacheLru.AddLast(node);
                world = node.Value.world;
                return true;
            }
        }
        world = null!;
        return false;
    }

    private void StoreCachedWorld(string worldId, JObject world)
    {
        lock (_worldCacheLock)
        {
            if (_worldCacheMap.TryGetValue(worldId, out var node))
            {
                node.Value = (worldId, world);
                _worldCacheLru.Remove(node);
                _worldCacheLru.AddLast(node);
                return;
            }
            _worldCacheMap[worldId] = _worldCacheLru.AddLast((worldId, world));
            while (_worldCacheMap.Count > MemCacheMax)
            {
                var oldest = _worldCacheLru.First!;
                _worldCacheLru.RemoveFirst();
                _worldCacheMap.Remove(oldest.Value.worldId);
            }
        }
    }

    private const int DiskCacheMax = 128;
    private readonly Dictionary<string, JObject> _diskCache;
    private readonly HashSet<string> _loadedIds    = new();
    private readonly HashSet<string> _usedFromCache = new();
    private int  _addedCount     = 0;
    private bool _flushScheduled = false;

    private static readonly TimeSpan DiskCacheTtl = TimeSpan.FromDays(7);

    public event Action<string>? OnCacheLog;

    public WorldAPI(VRChatApiService ctx)
    {
        this.ctx = ctx;
        var dict = new Dictionary<string, JObject>();
        try
        {
            var ch = new CacheHandler();
            if (ch.IsFresh(CacheHandler.KeyWorldMeta, DiskCacheTtl))
            {
                var raw = ch.LoadRaw(CacheHandler.KeyWorldMeta);
                if (raw is JArray arr)
                {
                    foreach (var item in arr.OfType<JObject>())
                    {
                        var id = item["id"]?.ToString();
                        if (!string.IsNullOrEmpty(id) && !dict.ContainsKey(id))
                            dict[id] = item;
                    }
                    arr.Clear();
                }
                while (dict.Count > DiskCacheMax)
                    dict.Remove(dict.Keys.First());
                foreach (var item in dict.Values)
                    PreventAdoption(item);
            }
        }
        catch { }
        _diskCache = dict;
        _loadedIds.UnionWith(dict.Keys);
    }

    private void PersistWorld(string worldId, JObject world)
    {
        lock (_diskCache)
        {
            bool isNew = !_diskCache.ContainsKey(worldId);
            if (isNew)
            {
                _addedCount++;
                if (_diskCache.Count >= DiskCacheMax)
                {
                    // Evict a loaded-but-unused entry first to free stale slots
                    var toEvict = _loadedIds.FirstOrDefault(k => !_usedFromCache.Contains(k) && _diskCache.ContainsKey(k));
                    if (toEvict != null)
                    {
                        _diskCache.Remove(toEvict);
                        _loadedIds.Remove(toEvict);
                    }
                    else
                    {
                        // Fallback: evict any entry not currently serving as a cache hit
                        var fallback = _diskCache.Keys.FirstOrDefault(k => !_usedFromCache.Contains(k));
                        _diskCache.Remove(fallback ?? _diskCache.Keys.First());
                    }
                }
            }
            _diskCache[worldId] = world;
            if (!_saveScheduled)
            {
                _saveScheduled = true;
                _ = Task.Delay(5000).ContinueWith(_ => SaveDiskCache());
            }

            if (!_flushScheduled)
            {
                _flushScheduled = true;
                _ = Task.Delay(5000).ContinueWith(_ => FlushStartupCache());
            }
        }
    }

    private bool _saveScheduled;

    private void SaveDiskCache()
    {
        lock (_diskCache)
        {
            _saveScheduled = false;
            try { new CacheHandler().Save(CacheHandler.KeyWorldMeta, _diskCache.Values.ToList()); }
            catch { }
        }
    }

    private void FlushStartupCache()
    {
        lock (_diskCache)
        {
            var toRemove = _loadedIds.Where(k => !_usedFromCache.Contains(k) && _diskCache.ContainsKey(k)).ToList();
            foreach (var k in toRemove) { _diskCache.Remove(k); _loadedIds.Remove(k); }
            try { new CacheHandler().Save(CacheHandler.KeyWorldMeta, _diskCache.Values.ToList()); }
            catch { }
            OnCacheLog?.Invoke($"Used {_usedFromCache.Count} cached world entries");
            OnCacheLog?.Invoke($"Freed {toRemove.Count} cached World entries");
            OnCacheLog?.Invoke($"Added {_addedCount} new World entries to cache");
        }
    }

    public Task<JObject?> GetWorldAsync(string worldId)
    {
        if (!ctx.IsLoggedIn || string.IsNullOrEmpty(worldId)) return Task.FromResult<JObject?>(null);
        if (TryGetCachedWorld(worldId, out var mem)) return Task.FromResult<JObject?>(mem);
        lock (_diskCache)
        {
            if (_diskCache.TryGetValue(worldId, out var disk))
            {
                _usedFromCache.Add(worldId);
                StoreCachedWorld(worldId, disk);
                return Task.FromResult<JObject?>(disk);
            }
        }
        lock (_worldFetchTasks)
        {
            if (_worldFetchTasks.TryGetValue(worldId, out var existing)) return existing;
            var task = FetchWorldAsync(worldId);
            _worldFetchTasks[worldId] = task;
            task.ContinueWith(_ => { lock (_worldFetchTasks) _worldFetchTasks.Remove(worldId); });
            return task;
        }
    }

    // Parents the world to a private one-element array so Json.NET clones it on Add instead of adopting it..
    // therwise the cached instance pins every container it was ever added to.
    private static void PreventAdoption(JObject world) => _ = new JArray(world);

    private static readonly JsonLoadSettings WorldLoadSettings = new() { LineInfoHandling = LineInfoHandling.Ignore };

    private async Task<JObject?> FetchWorldAsync(string worldId)
    {
        try
        {
            var resp = await ctx._http.GetAsync($"{VRChatApiService.BASE}/worlds/{worldId}");
            var body = await resp.Content.ReadAsStringAsync();
            if (resp.IsSuccessStatusCode)
            {
                var world = JObject.Parse(body, WorldLoadSettings);
                PreventAdoption(world);
                StoreCachedWorld(worldId, world);
                PersistWorld(worldId, world);
                return world;
            }
        }
        catch (Exception ex) { ctx.Log($"GetWorld exception: {ex.Message}"); }
        return null;
    }

    public async Task<(JObject? result, int status)> GetWorldWithStatusAsync(string worldId)
    {
        if (!ctx.IsLoggedIn || string.IsNullOrEmpty(worldId)) return (null, 0);
        if (TryGetCachedWorld(worldId, out var mem)) return (mem, 200);
        lock (_diskCache)
        {
            if (_diskCache.TryGetValue(worldId, out var disk))
            {
                _usedFromCache.Add(worldId);
                StoreCachedWorld(worldId, disk);
                return (disk, 200);
            }
        }
        try
        {
            var resp = await ctx._http.GetAsync($"{VRChatApiService.BASE}/worlds/{worldId}");
            var body = await resp.Content.ReadAsStringAsync();
            if (resp.IsSuccessStatusCode)
            {
                var world = JObject.Parse(body, WorldLoadSettings);
                PreventAdoption(world);
                StoreCachedWorld(worldId, world);
                PersistWorld(worldId, world);
                return (world, 200);
            }
            return (null, (int)resp.StatusCode);
        }
        catch (Exception ex) { ctx.Log($"GetWorld exception: {ex.Message}"); }
        return (null, 0);
    }

    public async Task<JObject?> GetWorldFreshAsync(string worldId)
    {
        if (!ctx.IsLoggedIn || string.IsNullOrEmpty(worldId)) return null;
        return await FetchWorldAsync(worldId);
    }

    public async Task<JArray> GetMyWorldsAsync()
    {
        if (!ctx.IsLoggedIn) return new JArray();
        try
        {
            var resp = await ctx._http.GetAsync($"{VRChatApiService.BASE}/worlds?user=me&releaseStatus=all&n=100&sort=updated");
            ctx.Log($"GetMyWorlds: {(int)resp.StatusCode}");
            if (resp.IsSuccessStatusCode)
            {
                var arr = JArray.Parse(await resp.Content.ReadAsStringAsync());
                var visible = new JArray();
                foreach (var w in arr.OfType<JObject>())
                    if (!AvatarsAPI.IsHidden(w)) visible.Add(w);
                return visible;
            }
        }
        catch (Exception ex) { ctx.Log($"GetMyWorlds exception: {ex.Message}"); }
        return new JArray();
    }

    public async Task<JArray> GetUserWorldsAsync(string userId)
    {
        if (!ctx.IsLoggedIn || string.IsNullOrEmpty(userId)) return new JArray();
        try
        {
            var resp = await ctx._http.GetAsync($"{VRChatApiService.BASE}/worlds?userId={Uri.EscapeDataString(userId)}&releaseStatus=public&n=100&sort=updated");
            if (resp.IsSuccessStatusCode) return JArray.Parse(await resp.Content.ReadAsStringAsync());
        }
        catch (Exception ex) { ctx.Log($"GetUserWorlds exception: {ex.Message}"); }
        return new JArray();
    }

    private const int RecentWorldsMax = 32;

    public async Task<JArray> GetRecentWorldsAsync()
    {
        if (!ctx.IsLoggedIn) return new JArray();
        try
        {
            // Load persistent cache: worldId → full world object
            var cache = new Dictionary<string, JObject>();
            var cacheHandler = new CacheHandler();
            var cached = cacheHandler.IsFresh(CacheHandler.KeyRecentWorlds, DiskCacheTtl)
                ? cacheHandler.LoadRaw(CacheHandler.KeyRecentWorlds)
                : null;
            if (cached is Newtonsoft.Json.Linq.JArray cachedArr)
                foreach (var item in cachedArr.OfType<JObject>())
                {
                    var cid = item["id"]?.ToString();
                    if (!string.IsNullOrEmpty(cid)) cache[cid] = item;
                }

            // Fetch current location strings to determine order
            var resp = await ctx._http.GetAsync($"{VRChatApiService.BASE}/instances/recent");
            if (!resp.IsSuccessStatusCode) return BuildFromCache(cache);
            var locations = JArray.Parse(await resp.Content.ReadAsStringAsync());

            var seen     = new HashSet<string>();
            var worldIds = new List<string>();
            foreach (var loc in locations)
            {
                var locStr  = loc.ToString();
                var worldId = locStr.Contains(':') ? locStr.Split(':')[0] : locStr;
                if (worldId.StartsWith("wrld_") && seen.Add(worldId))
                    worldIds.Add(worldId);
            }
            worldIds = worldIds.Take(16).ToList();

            // Fetch only world IDs not already in cache
            var missing = worldIds.Where(id => !cache.ContainsKey(id)).ToList();
            if (missing.Count > 0)
            {
                var fetched = await Task.WhenAll(missing.Select(async wid =>
                {
                    try { return await GetWorldAsync(wid); }
                    catch { return null; }
                }));
                foreach (var w in fetched)
                {
                    var wid = w?["id"]?.ToString();
                    if (w != null && !string.IsNullOrEmpty(wid)) cache[wid] = w;
                }
            }

            // Build ordered result matching /instances/recent order
            var result = new JArray();
            foreach (var id in worldIds)
                if (cache.TryGetValue(id, out var w)) result.Add(w);

            // Persist updated cache: current order first, then remaining cached worlds, max 32
            var updatedCache = new JArray();
            var inResult = new HashSet<string>(worldIds);
            foreach (var id in worldIds)
                if (cache.TryGetValue(id, out var w)) updatedCache.Add(w);
            foreach (var kv in cache)
                if (!inResult.Contains(kv.Key) && updatedCache.Count < RecentWorldsMax) updatedCache.Add(kv.Value);
            cacheHandler.Save(CacheHandler.KeyRecentWorlds, updatedCache);

            ctx.Log($"GetRecentWorlds: {result.Count} worlds ({missing.Count} fetched, {worldIds.Count - missing.Count} from cache)");
            return result;
        }
        catch (Exception ex) { ctx.Log($"GetRecentWorlds exception: {ex.Message}"); }
        return new JArray();
    }

    // The world if this machine already holds it (memory or disk cache). Never calls the API.
    public JObject? TryGetLocalWorld(string worldId)
    {
        if (string.IsNullOrEmpty(worldId)) return null;
        if (TryGetCachedWorld(worldId, out var mem)) return mem;
        lock (_diskCache) return _diskCache.TryGetValue(worldId, out var disk) ? disk : null;
    }

    // Resolve a list of world IDs to full world objects (order preserved), using the world cache.
    public async Task<JArray> GetWorldsByIdsAsync(IEnumerable<string> ids)
    {
        var arr = new JArray();
        if (!ctx.IsLoggedIn) return arr;
        var list = ids.Where(id => !string.IsNullOrEmpty(id)).ToList();
        // Most come from the cache; the rest go out four at a time so a long list can't flood the API.
        using var gate = new SemaphoreSlim(4);
        var fetched = await Task.WhenAll(list.Select(async id =>
        {
            await gate.WaitAsync();
            try { return await GetWorldAsync(id); } catch { return null; }
            finally { gate.Release(); }
        }));
        foreach (var w in fetched) if (w != null) arr.Add(w);
        return arr;
    }

    private static JArray BuildFromCache(Dictionary<string, JObject> cache)
    {
        var arr = new JArray();
        foreach (var w in cache.Values.Take(16)) arr.Add(w);
        return arr;
    }

    public async Task<JArray> GetPopularWorldsAsync(int n = 32)
    {
        if (!ctx.IsLoggedIn) return new JArray();
        try
        {
            var resp = await ctx._http.GetAsync($"{VRChatApiService.BASE}/worlds?sort=popularity&order=descending&releaseStatus=public&n={n}");
            if (resp.IsSuccessStatusCode) return JArray.Parse(await resp.Content.ReadAsStringAsync());
        }
        catch (Exception ex) { ctx.Log($"GetPopularWorlds exception: {ex.Message}"); }
        return new JArray();
    }

    public async Task<JArray> GetActiveWorldsAsync(int n = 32)
    {
        if (!ctx.IsLoggedIn) return new JArray();
        try
        {
            var resp = await ctx._http.GetAsync($"{VRChatApiService.BASE}/worlds?sort=heat&order=descending&releaseStatus=public&n={n}");
            if (resp.IsSuccessStatusCode) return JArray.Parse(await resp.Content.ReadAsStringAsync());
        }
        catch (Exception ex) { ctx.Log($"GetActiveWorlds exception: {ex.Message}"); }
        return new JArray();
    }

    // Explore tab: one page of GET /worlds. Each page is kept a few minutes per URL, so going back to a view or a
    // page does not ask VRChat again (VRChat's API rules: cache what changes slowly). fresh = the Refresh button.
    private const int ExploreCacheMax = 40;
    private static readonly TimeSpan ExploreCacheTtl = TimeSpan.FromMinutes(3);
    private readonly object _exploreCacheLock = new();
    private readonly Dictionary<string, (DateTime at, JArray rows)> _exploreCache = new();

    /// <summary>One page of public worlds; null when VRChat answered with an error. tag / notag are comma lists
    /// (worlds with any of / none of these tags); platform / noplatform pick worlds built for a platform or not.
    /// featured and ascending come from VRChat's own rows (/config dynamicWorldRows).</summary>
    public async Task<JArray?> ExploreWorldsAsync(string query, string sort, string? tag, int n, int offset, bool fresh,
        string? notag = null, string? platform = null, string? noplatform = null, bool? featured = null, bool ascending = false)
    {
        if (!ctx.IsLoggedIn) return null;
        var url = $"{VRChatApiService.BASE}/worlds?sort={Uri.EscapeDataString(sort)}&order={(ascending ? "ascending" : "descending")}&releaseStatus=public&n={n}&offset={offset}";
        if (featured != null) url += $"&featured={(featured.Value ? "true" : "false")}";
        if (!string.IsNullOrWhiteSpace(query)) url += $"&search={Uri.EscapeDataString(query.Trim())}";
        if (!string.IsNullOrEmpty(tag)) url += $"&tag={Uri.EscapeDataString(tag)}";
        if (!string.IsNullOrEmpty(notag)) url += $"&notag={Uri.EscapeDataString(notag)}";
        if (!string.IsNullOrEmpty(platform)) url += $"&platform={Uri.EscapeDataString(platform)}";
        if (!string.IsNullOrEmpty(noplatform)) url += $"&noplatform={Uri.EscapeDataString(noplatform)}";
        if (!fresh)
        {
            lock (_exploreCacheLock)
                if (_exploreCache.TryGetValue(url, out var hit) && DateTime.UtcNow - hit.at < ExploreCacheTtl)
                    return (JArray)hit.rows.DeepClone();
        }
        try
        {
            var resp = await ctx._http.GetAsync(url);
            var body = await resp.Content.ReadAsStringAsync();
            if (!resp.IsSuccessStatusCode)
            {
                ctx.Log($"ExploreWorlds {(int)resp.StatusCode}: {body[..Math.Min(200, body.Length)]}");
                return null;
            }
            var rows = JArray.Parse(body);
            lock (_exploreCacheLock)
            {
                if (_exploreCache.Count >= ExploreCacheMax)
                {
                    var oldest = _exploreCache.OrderBy(kv => kv.Value.at).Take(_exploreCache.Count - ExploreCacheMax + 1)
                        .Select(kv => kv.Key).ToList();
                    foreach (var key in oldest) _exploreCache.Remove(key);
                }
                _exploreCache[url] = (DateTime.UtcNow, rows);
            }
            return (JArray)rows.DeepClone();
        }
        catch (Exception ex) { ctx.Log($"ExploreWorlds exception: {ex.Message}"); }
        return null;
    }

    public async Task<(bool canPublish, bool hasPersistentData)> GetWorldManageInfoAsync(string worldId, bool ownWorld)
    {
        if (!ctx.IsLoggedIn || string.IsNullOrEmpty(ctx.CurrentUserId)) return (false, false);
        var canPublish = false;
        var hasPersistentData = false;
        try
        {
            if (ownWorld)
            {
                var publishResp = await ctx._http.GetAsync($"{VRChatApiService.BASE}/worlds/{worldId}/publish");
                if (publishResp.IsSuccessStatusCode)
                    canPublish = JObject.Parse(await publishResp.Content.ReadAsStringAsync())["canPublish"]?.Value<bool>() ?? false;
            }
            var persistResp = await ctx._http.GetAsync($"{VRChatApiService.BASE}/users/{ctx.CurrentUserId}/{worldId}/persist/exists");
            hasPersistentData = persistResp.IsSuccessStatusCode;
        }
        catch (Exception ex) { ctx.Log($"GetWorldManageInfo exception: {ex.Message}"); }
        return (canPublish, hasPersistentData);
    }

    public async Task<bool> SetWorldPublishedAsync(string worldId, bool publish)
    {
        if (!ctx.IsLoggedIn) return false;
        try
        {
            var url = $"{VRChatApiService.BASE}/worlds/{worldId}/publish";
            var resp = publish
                ? await ctx._http.PutAsync(url, new StringContent("{}", Encoding.UTF8, "application/json"))
                : await ctx._http.DeleteAsync(url);
            ctx.Log($"SetWorldPublished {worldId} {publish}: {(int)resp.StatusCode}");
            return resp.IsSuccessStatusCode;
        }
        catch (Exception ex) { ctx.Log($"SetWorldPublished exception: {ex.Message}"); return false; }
    }

    public async Task<bool> DeleteWorldPersistentDataAsync(string worldId)
    {
        if (!ctx.IsLoggedIn || string.IsNullOrEmpty(ctx.CurrentUserId)) return false;
        try
        {
            var resp = await ctx._http.DeleteAsync($"{VRChatApiService.BASE}/users/{ctx.CurrentUserId}/{worldId}/persist");
            ctx.Log($"DeleteWorldPersistentData {worldId}: {(int)resp.StatusCode}");
            return resp.IsSuccessStatusCode;
        }
        catch (Exception ex) { ctx.Log($"DeleteWorldPersistentData exception: {ex.Message}"); return false; }
    }

    /// <summary>Your own rating of a world: "like", "dislike" or "" for none. Ok is false when VRChat didn't answer.</summary>
    public Task<(bool ok, string value)> GetWorldRatingAsync(string worldId) => SendWorldRatingAsync(HttpMethod.Get, worldId, null);

    /// <summary>Likes or dislikes a world; an empty value takes the rating back.</summary>
    public Task<(bool ok, string value)> SetWorldRatingAsync(string worldId, string value)
        => value is "like" or "dislike"
            ? SendWorldRatingAsync(HttpMethod.Put, worldId, value)
            : SendWorldRatingAsync(HttpMethod.Delete, worldId, null);

    private async Task<(bool ok, string value)> SendWorldRatingAsync(HttpMethod method, string worldId, string? value)
    {
        if (!ctx.IsLoggedIn || !worldId.StartsWith("wrld_")) return (false, "");
        try
        {
            using var request = new HttpRequestMessage(method, $"{VRChatApiService.BASE}/worlds/{Uri.EscapeDataString(worldId)}/rating");
            if (value != null)
                request.Content = new StringContent(new JObject { ["value"] = value }.ToString(Formatting.None), Encoding.UTF8, "application/json");
            var resp = await ctx._http.SendAsync(request);
            var body = await resp.Content.ReadAsStringAsync();
            if (!resp.IsSuccessStatusCode)
            {
                // No rating yet is an answer, not a failure.
                if (method == HttpMethod.Get && resp.StatusCode == System.Net.HttpStatusCode.NotFound) return (true, "");
                ctx.Log($"WorldRating {method} {(int)resp.StatusCode}");
                return (false, "");
            }
            if (method == HttpMethod.Delete) return (true, "");
            return (true, string.IsNullOrWhiteSpace(body) ? value ?? "" : (JToken.Parse(body) as JObject)?["value"]?.ToString() ?? "");
        }
        catch (Exception ex) { ctx.Log($"WorldRating exception: {ex.Message}"); return (false, ""); }
    }

    /// <summary>The rows VRChat's own Explore page shows (busy public and group instances); null when it failed.</summary>
    public async Task<JArray?> GetExploreShelvesAsync()
    {
        if (!ctx.IsLoggedIn) return null;
        try
        {
            var resp = await ctx._http.GetAsync($"{VRChatApiService.BASE}/infoPush?require=content-shelf&include=user-all&discover=true");
            var body = await resp.Content.ReadAsStringAsync();
            if (resp.IsSuccessStatusCode) return ExploreShelves(JArray.Parse(body));
            ctx.Log($"GetExploreShelves {(int)resp.StatusCode}");
        }
        catch (Exception ex) { ctx.Log($"GetExploreShelves exception: {ex.Message}"); }
        return null;
    }

    /// <summary>Only the enabled rows that list instances, in VRChat's order. Event rows are on the Calendar page.</summary>
    public static JArray ExploreShelves(JArray entries) => new(entries.OfType<JObject>()
        .Where(e => e["type"]?.ToString() == "ContentShelf" && e["isEnabled"]?.Value<bool?>() == true
                    && (e["data"] as JObject)?["contentSource"] is JObject source && source["kind"]?.ToString() == "instanceDiscover")
        .OrderBy(e => e["priority"]?.Value<double?>() ?? 0)
        .Select(e => new JObject
        {
            ["id"] = e["id"]?.ToString() ?? "",
            ["title"] = e["data"]!["title"]?.ToString().Trim() ?? "",
            ["subtitle"] = e["data"]!["subtitle"]?.ToString().Trim() ?? "",
            ["pageSize"] = (e["data"]!["contentSource"]!["pagination"] as JObject)?["pageSize"]?.Value<int?>() ?? 5,
        }));

    public async Task<JObject?> GetExploreShelfContentAsync(string shelfId, int count, string cursor)
    {
        if (!ctx.IsLoggedIn || string.IsNullOrEmpty(shelfId)) return null;
        try
        {
            var url = $"{VRChatApiService.BASE}/infoPush/{Uri.EscapeDataString(shelfId)}/content?n={Math.Clamp(count, 1, 100)}&languageCode=en";
            if (!string.IsNullOrEmpty(cursor)) url += $"&nextCursor={Uri.EscapeDataString(cursor)}";
            var resp = await ctx._http.GetAsync(url);
            var body = await resp.Content.ReadAsStringAsync();
            if (resp.IsSuccessStatusCode) return JObject.Parse(body);
            ctx.Log($"GetExploreShelfContent {(int)resp.StatusCode}");
        }
        catch (Exception ex) { ctx.Log($"GetExploreShelfContent exception: {ex.Message}"); }
        return null;
    }

    public async Task<(bool ok, string error)> UpdateWorldAsync(string worldId, string name, string description, List<string> tags,
        int? capacity = null, int? recommendedCapacity = null, string? aiDisclosure = null)
    {
        if (!ctx.IsLoggedIn) return (false, "Not logged in");
        try
        {
            var payload = new JObject { ["name"] = name, ["description"] = description, ["tags"] = JArray.FromObject(tags) };
            if (capacity.HasValue) payload["capacity"] = capacity.Value;
            if (recommendedCapacity.HasValue) payload["recommendedCapacity"] = recommendedCapacity.Value;
            if (aiDisclosure != null) payload["aiDisclosure"] = aiDisclosure;
            var body = payload.ToString(Formatting.None);
            var content = new StringContent(body, Encoding.UTF8, "application/json");
            var resp = await ctx._http.PutAsync($"{VRChatApiService.BASE}/worlds/{worldId}", content);
            var respBody = await resp.Content.ReadAsStringAsync();
            if (resp.IsSuccessStatusCode)
            {
                try { StoreCachedWorld(worldId, JObject.Parse(respBody)); } catch { }
                return (true, "");
            }
            ctx.Log($"UpdateWorld {(int)resp.StatusCode}: {respBody[..Math.Min(200, respBody.Length)]}");
            return (false, VRChatApiService.TryGetApiError(respBody) ?? $"API error {(int)resp.StatusCode}");
        }
        catch (Exception ex) { ctx.Log($"UpdateWorld exception: {ex.Message}"); return (false, ex.Message); }
    }

    public Task<(bool ok, string imageUrl, string error)> UploadWorldMainImageAsync(
        string worldId, string existingImageUrl, byte[] imageBytes)
        => FilesAPI.ReplaceEntityImageAsync(ctx, "worlds", worldId, existingImageUrl, imageBytes);

    public async Task<(bool ok, string error)> DeleteWorldAsync(string worldId)
    {
        if (!ctx.IsLoggedIn) return (false, "Not logged in");
        try
        {
            var resp = await ctx._http.DeleteAsync($"{VRChatApiService.BASE}/worlds/{worldId}");
            var body = await resp.Content.ReadAsStringAsync();
            ctx.Log($"DeleteWorld {worldId}: {(int)resp.StatusCode}");
            if (resp.IsSuccessStatusCode) return (true, "");
            return (false, VRChatApiService.TryGetApiError(body) ?? $"API error {(int)resp.StatusCode}");
        }
        catch (Exception ex) { ctx.Log($"DeleteWorld exception: {ex.Message}"); return (false, ex.Message); }
    }
}
