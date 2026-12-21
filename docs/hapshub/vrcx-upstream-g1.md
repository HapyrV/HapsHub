# G1: VRCX upstream commits (reviewed 2026-11-10)

HapsHub's VRCX reference was at `30e0009` (2026-11-07). The four commits that followed are reviewed below. HapsHub is
not built on VRCX's Vue code, so "ported" means the same behaviour was added to HapsHub's own code.

| Commit | What it does in VRCX | HapsHub |
| --- | --- | --- |
| `fc3a89a` Missing name fallback | Avatar, group and world dialogs show the ID (and the author's or owner's ID) when the name is missing, instead of a blank. | **Ported**: the avatar, group and world dialogs and their top-bar labels fall back to the ID; author and owner fall back to their IDs. |
| `8397c5f` Refresh notifications backoff | Only one notification refresh runs at a time, and after a 429 refreshes pause for 2 minutes. | **Ported**: `NotificationsController.GetNotificationsAsync` shares a running refresh, skips refreshes for 2 minutes after a 429, and keeps the shown list instead of replacing it with an empty one. |
| `267cb69` Empty session segments in Game Log | The Game Log's session view keeps sessions with no events, with the expand arrow hidden. | **Skipped**: HapsHub has no Game Log session view to change. |
| `f6b3714` Fix filter skip being removed | Follow-up to `267cb69`: with no filter, returns the segments as they are. | **Skipped**: same reason as `267cb69`. |

## Newer commits (after the round-6 list was written)

Seven more landed on 2026-11-10. Not ported in round 6; noted for the next round:

- `232ec8e` like/dislike button in the world dialog: a new VRChat API call. Worth adding to HapsHub's world dialog.
- `f877f0d`, `555f9cb`, `2929696` instance creation and instance tooltips: compare with HapsHub's create-instance flow.
- `0f748c7` (database variables after a dev hot reload), `3df81b1` and `76d8af2` (VRChat Store page moved to Tools):
  VRCX-only, nothing to port.

## Reviewed again 2026-11-18 (VRCX up to `e819c4e`, 30 commits after `30e0009`)

Not ported yet: each needs a signed-in VRChat session to check against the real API, which an unattended run can't do.
Worth porting, in this order:

| Commit | What it does in VRCX | Why it matters for HapsHub |
| --- | --- | --- |
| `232ec8e`, `a68c053` | Like/dislike button in the world dialog (new VRChat API call). | Fits HapsHub's world dialog. |
| `18f1b55`, `2e7cb09` | Instance info is fetched correctly when world/group dialogs open; better instance cache. | Check HapsHub's dialogs for the same bug. |
| `e819c4e` | Recent invite badge in the friends list. | Small, useful in the friends sidebar. |
| `de1633f` | Opt-in alarm when a queue is ready. | Useful with group instances that queue. |
| `f877f0d`, `555f9cb`, `2929696`, `a805e9c`, `27e9acf` | Free instance naming, create-instance changes, instance tooltips, flag title, category icon. | Compare with HapsHub's create-instance flow. |
| `2a6bf92` | Bio translation fix. | Check HapsHub's bio translate. |

Nothing to port: `0f748c7`, `3df81b1`, `76d8af2` (VRCX store/dev-only), `933e199`, `5a02fd2` (VRCX build), `46a6e70`,
`8b06f6c`, `615bc89`, `a7e7dd1`, `fd9fff9`, `bfd9108`, `2f458f3` (VRCX-internal refactors and types), `03891bb`
(VRCX translations), `20fe696` (VRCX version).

## Reviewed 2026-11-19 (VRCX master still `e819c4e`)

No new VRCX commits since 2026-11-18. The two that need no sign-in to test are ported (HapsHub `07be03aa`) as one
plugin, "From VRCX" (`hub.vrcx-extras`), each off until turned on, as in VRCX:

- `de1633f` queue alarm (Settings > Sounds): when VRChat says a queued instance has a place for you, HapsHub shows a
  message naming the world; with the alarm on it also chimes and flashes the taskbar button.
- `e819c4e` invite clock (Settings > Sidebar): a clock beside friends you invited, or asked for an invite, in the last
  hour.

Not needed: `2a6bf92` (HapsHub translates the bio text as shown, so VRCX's bug doesn't apply).

Still waiting for a signed-in check: `232ec8e`, `a68c053` (like/dislike), `18f1b55`, `2e7cb09` (instance info),
`f877f0d`, `555f9cb`, `2929696`, `a805e9c`, `27e9acf` (create-instance).

## Reviewed 2026-12-21 (VRCX `e819c4e4..d3a4de58`)

Ported, but **not yet checked against VRChat's API with a signed-in session** (tested with played-in answers only):

- `356fe97`, `d3a4de5`, `232ec8e` (with `a68c053`), `c3c56e1`, `340e217`, `b948a39`, `8bccac4`, `0ab4729`/`b695918`:
  Explore Instances, world like/dislike, AI tags and disclosure, age verification switch, people hidden from the friends
  timeline, recent searches, repeating queue alarm, and the mutual sharing prompt.

Not ported:

| Commit | Why |
| --- | --- |
| `216db46` groups sort/search | HapsHub's list view already sorts (visibility too) and searches. |
| `8be7d6c` bio notifications | HapsHub marks bio events deprecated because of a VRChat API change. |
| `138b8a8` store buying | Spends credits; the VRCNext store tab is view-only. |
| `3d23b88` custom alarm sound and filters | Only the repeat was added. |
| `0fd1bd0` relaunch arguments | Crash rejoin keeps VR/desktop mode, but does not read the old command line. |
| `9e5ce13` | VRCX store fix; HapsHub's search reads the live friends list. |

Still to compare with HapsHub: `cccebf4`, `8ed5915`/`8895f06` (group nameplate upload), `181719c`/`86dccbd`/`d4a842b`
(group moderation), `3db5941` (screenshot metadata), `6260153` (avatar tags dialog), `71e5dce` (inventory),
`c81158d` (dialog instances), and the older `18f1b55`, `2e7cb09`, `f877f0d`, `555f9cb`, `2929696`, `a805e9c`, `27e9acf`.

The rest looked VRCX-internal from titles and size (types, Cef, tests, layout); those diffs were not read in full.
