namespace HapsHub.Core;

/// <summary>Every HapsHub module, in start order. Adding a feature means adding one line here.</summary>
public static class HubModules
{
    public static UpstreamWatchModule UpstreamWatch { get; } = new();
    public static SteamBranchModule SteamBranch { get; } = new();
    public static VrcxHistoryModule VrcxHistory { get; } = new();
    public static HubCalendarModule Calendar { get; } = new();
    public static HubHistoryModule History { get; } = new();
    public static CrashRejoinModule CrashRejoin { get; } = new();
    public static OverlayEventsModule OverlayEvents { get; } = new();
    public static PhotoMetadataModule PhotoMetadata { get; } = new();
    public static PhotoSettingsModule PhotoSettings { get; } = new();
    public static YoutubeTunnelModule YoutubeTunnel { get; } = new();
    public static AppEmbedsModule AppEmbeds { get; } = new();
    public static HubPerformanceModule Performance { get; } = new();
    public static HubPluginsModule Plugins { get; } = new();
    public static HubVrctModule Vrct { get; } = new();
    public static HubHapsplorerModule Hapsplorer { get; } = new();
    public static VrcxExtrasModule VrcxExtras { get; } = new();

    public static IReadOnlyList<IHubModule> All() => new IHubModule[]
    {
        new HubProxyModule(),
        new ForwardingModule(),
        UpstreamWatch,
        SteamBranch,
        new HubUiModule(),
        VrcxHistory,
        Calendar,
        History,
        CrashRejoin,
        OverlayEvents,
        PhotoMetadata,
        PhotoSettings,
        YoutubeTunnel,
        AppEmbeds,
        Performance,
        Plugins,
        Vrct,
        Hapsplorer,
        VrcxExtras,
    };
}
