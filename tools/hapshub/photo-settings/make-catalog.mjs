// Makes everything the photo settings view needs from the avatars' Unity exports (ClaudeJobsPhotoSettings.Export):
//   frontend/core/photo-settings/catalog.js   menu name, place, default and choices of every setting (no outfits, no avatar ids)
//   <out>/photo-settings-avatars.json         per avatar: what is only true for that one. Goes in HapsHub's data folder
//   <out>/control-report.json                 every menu control and how its setting reaches the photo
// It stops when a control is not accounted for, so nothing can be missed quietly.
//   node make-catalog.mjs <out folder> <export.json> [more exports]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const root = path.resolve(import.meta.dirname, '../../..');
const PS = createRequire(import.meta.url)(path.join(root, 'frontend/core/photo-settings/photo-settings.js'));
const RULES = JSON.parse(fs.readFileSync(path.join(root, 'Hub/Data/avatar-states.json'), 'utf8'));
const [out, ...files] = process.argv.slice(2);
const avatars = files.map(f => JSON.parse(fs.readFileSync(f, 'utf8')));
const problems = [];

// ---- What the buttons without a value of their own do ----
// Names: values the button changes, which are in the photo. '@id': followed by HapsHub from the presses. '!': nothing to keep, or not readable.
const V = 'VirtualLens2 ';
const COMMANDS = {
    VRCLFeatureToggle: {
        11: 'VRCLS_DoFMode', 12: 'VRCLS_ExpMode', 13: 'VRCLS_FocusMode', 14: '@vrclens.stabilizer', 15: '@vrclens.mode', 16: '@vrclens.mode', 17: '@vrclens.mode',
        108: 'VRCLExposureRadial', 109: 'VRCLExposureRadial', 110: 'VRCLExposureRadial', 113: 'VRCLInt_WhiteBal', 114: 'VRCLInt_WhiteBal', 115: 'VRCLInt_WhiteBal', 119: 'VRCLFocusRadial',
        127: 'VRCLInt_LookAtMe', 128: 'VRCLInt_LookAtMe', 129: 'VRCLInt_LookAtMe', 130: 'VRCLInt_LookAtMe', 131: 'VRCLInt_LookAtMe', 132: 'VRCLInt_LookAtMe',
        192: 'VRCLApertureRadial', 193: 'VRCLApertureRadial', 198: 'VRCLInt_TrackSmooth', 199: 'VRCLInt_DroneSpeed',
        212: '@vrclens.placement', 213: '@vrclens.placement', 214: '@vrclens.pivot', 221: '@vrclens.selfie', 222: '@vrclens.orientation', 223: '@vrclens.mount', 224: '@vrclens.movie', 225: '@vrclens.model', 226: '@vrclens.monitor',
        240: '@vrclens.vertical-lock', 241: '@vrclens.tracking', 242: '@vrclens.tracking', 250: '@vrclens.placement', 251: '@vrclens.placement', 252: '@vrclens.placement', 253: '@vrclens.pivot',
        254: '@vrclens.camera',
    },
    'VirtualLens2 Control': {
        102: V + 'PositionControl', 103: V + 'PositionMode', 191: V + 'PositionMode', 104: V + 'AutoLeveler', 105: V + 'AutoLeveler', 106: V + 'AutoLeveler', 107: V + 'AutoLeveler',
        158: V + 'Stabilizer', 159: V + 'Stabilizer', 160: V + 'Stabilizer', 161: V + 'Stabilizer', 110: '!pin', 111: '!pin', 112: '!pin', 113: '!pin',
        114: V + 'RepositionScale', 115: V + 'RepositionScale', 116: V + 'RepositionScale', 117: V + 'RepositionScale', 118: V + 'AFMode', 119: V + 'AFMode', 120: V + 'AFMode',
        122: V + 'TrackingSpeed', 123: V + 'TrackingSpeed', 124: V + 'TrackingSpeed', 125: V + 'TrackingSpeed', 126: V + 'AFSpeed', 127: V + 'AFSpeed', 128: V + 'AFSpeed', 129: V + 'AFSpeed',
        134: V + 'Grid', 135: V + 'Grid', 136: V + 'Grid', 137: V + 'Grid', 138: V + 'Peaking', 139: V + 'Peaking', 140: V + 'Peaking', 142: V + 'FarPlane', 143: V + 'FarPlane', 144: V + 'FarPlane',
        170: V + 'DepthCleaner', 171: V + 'DepthCleaner', 172: V + 'DepthCleaner', 166: V + 'Resolution Y', 167: V + 'Resolution Y', 168: V + 'Resolution Y', 169: V + 'Resolution Y',
    },
};
const WHY = {
    pin: 'Moves the camera to a stored place. Where the camera is cannot be read by anything outside VRChat.',
    move: 'Moves the camera while it is held. Where the camera is cannot be read by anything outside VRChat.',
    once: 'Does something once and leaves no setting.',
};
// What following a button can't tell.
const LIMITS = {
    'vrclens.placement': 'That it is dropped, on the drone or in your hand is known. Where it is, is not.',
    'vrclens.pivot': 'That it is placed is known. Where it is, is not.',
    'ochikage.direction': 'That you set the direction is known. The direction itself is not.',
};
const UNLISTED = "Known once you switch it while HapsHub is running. Before that it is not, because VRChat's list can't hold both a value and others below its name, and leaves one out.";
// Other buttons and sticks, by the value they set. 'reset': it only puts back settings that are read anyway.
const PRESSES = [
    [/^VRCLT_DirectStream$/, '@vrclens.movie'], [/^Ochikage\/SetShadowtDir$/, '@ochikage.direction'],
    [/^VRCL_Custom\/(CGReset|Preset\w*(Load|Reset))$|^ShF_(\w*Reset|ParamClear)$|^TETE_SoftFocus_Reset$|^LightLimitChanger\/System\/(PresetIndex|DynamicPreset\/Mode)$|^FishEye_(Preset|Reset)$|^FT(On|Off)$/, 'reset'],
    [/^VRCL_Custom\/PresetSlot\d+Save$|^FishEye_(setPrsetIcon|AutoData)|^VRCBreeze\/Reset$|^LightLimitChanger\/System\/SaveSlot$/, '!once'],
    [/^VRCL_Custom\/(DropNext|ClearPins)$/, 'VRCL_Custom/DropPin1'], [/^VRCL_Custom\/(TeleNext|TelePin|DollyToPin|DollyStop|DollyMove\w*|DollyScrub|DollyPlay)$/, '!move'],
    [/^(VRCFaceBlend[HV]|VRCLFloat[XY]|VRCLDroneV|VirtualLens2 [XY]|Integral_Drone(Right|Left|Horizontal)?|FishEye_Drone(Ctrl_\w*|Mode|Horizontal\w*|Vertical\w*|_AimCenterReset)?|FishEye_HeadMove|FishEye_(Right|Screen)Hand\w*|Integral_Pin\d_\w+)$/, '!move'],
    [/^Go\/Puppet[XY]$|^APS_ControlMode$|^CN_EMOTE_PRELOCK_ENABLE$/, '!once'],
];

// ---- Names ----
const DULL = /^(Next|More|M|P|Extra\.\.\.|Custom|Favorites|Option|Options|Settings|Advanced|Controller|Effects|Display Settings|Parameter|Detail|Special2?|Setting|Advanced Settings|Image Control|Transform Control|Filter|More Effects|Utility|Camera\+|Drone\+|Other|Color Settings|Lighting Settings|FT|FT Controls|ShadowField|Integral|VirtualLens2|FishEyeCam|VRCBreeze|VRCPOS|Ochikage|Photo Cloak|AvatarPoseSystem|VoiceMuffler|FaceEmo|)$/;
const RENAME = { 'Show∕Hide': 'Shown', Enable: 'Enabled', 'ON ∕ OFF': 'Enabled', R: 'Red', G: 'Green', B: 'Blue', X: 'Across', Y: 'Up', 'Range Check (not in photo)': 'Range check', SceenSize: 'Screen size', 'Player Visibility': 'Player visibility' };
const LABELS = {
    VRCLInt_HudH: ['HUD position across', 'Display'], VRCLInt_HudV: ['HUD position up', 'Display'], VRCLInt_FocusH: ['Focus point across', 'Focus'], VRCLInt_FocusV: ['Focus point up', 'Focus'],
    VRCLT_Overlay: ['HUD shown', 'Display'], VRCLT_Zebra: ['Focus peaking', 'Focus Peaking'], VRCLS_DoFMode: ['Depth of field', 'Aperture'], VRCLS_ExpMode: ['Exposure mode', 'Exposure'], VRCLS_FocusMode: ['Autofocus on', 'Focus'],
    VRCLInt_WhiteBal: ['White balance', 'Exposure'], VRCLInt_QuickSelf: ['Quick Selfie distance', ''], VRCLInt_LookAtMe: ['Track Self aims at (face to feet)', 'Tracking'], VRCLInt_DroneSpeed: ['Drone speed', 'Drone'], VRCLInt_TrackSmooth: ['Tracking smoothing', 'Tracking'],
    VRCLApertureRadial: ['Aperture', 'Aperture'], VRCLExposureRadial: ['Exposure', 'Exposure'], VRCLFocusRadial: ['Focus distance', 'Focus'], VRCLZoomRadial: ['Zoom', ''], VRCLT_Enabled: ['Menu switch', ''],
    TETE_SoftFocus_FinderDisplay: ['Display on the picture', ''], TETE_SoftFocus_FocusOn: ['Enabled', 'Focus'], ShF_WxTypeSel: ['Type', 'Weather · Particles'], ShF_WxType: ['Type dial', 'Weather · Particles'], ShF_EnableSync: ['On for others', ''], ShF_LightSize: ['Light size', ''],
    'Ochikage/IsWorld': ['Fixed in the world', ''], 'Ochikage/BluarScale': ['Blur', ''], 'VRCBreeze/WorldActive': ['Wind of the world', ''], 'VRCBreeze/Indoors_Hit': ['Indoors', ''],
    [V + 'AltMesh']: ['Other camera model', ''], [V + 'PositionControl']: ['Being moved by', 'Position'], [V + 'PositionMode']: ['Position', 'Position'], [V + 'AutoLeveler']: ['Auto leveler', 'Position'], [V + 'Stabilizer']: ['Stabilizer', 'Position'],
    [V + 'RepositionScale']: ['Reposition scale', 'Position'], [V + 'DroneQuickTurn']: ['Drone quick turn', 'Position'], [V + 'DroneZoom']: ['Drone zoom', 'Position'], [V + 'AFMode']: ['Autofocus on', 'Focus'], [V + 'AFSpeed']: ['Focusing speed', 'Focus'],
    [V + 'TrackingSpeed']: ['Tracking speed', 'Focus'], [V + 'FocusLock']: ['Focus lock', 'Focus'], [V + 'Grid']: ['Grid', 'Display'], [V + 'Peaking']: ['Peaking', 'Display'], [V + 'FarPlane']: ['Far plane', ''], [V + 'DepthCleaner']: ['Depth cleaner', ''], [V + 'Resolution Y']: ['Resolution', ''],
    TETE_SoftFocus_MixRangeView: ['Range check (not in the photo)', 'Color Mixer'], Integral_AspectRatio: ['Aspect ratio', ''], VRCEmote: ['Emote', ''], VRCLT_ElecLevel: ['Horizon line', 'Display'], VRCLT_Thirds: ['Grid', 'Display'], VRCLPeakingHueRadial: ['Color', 'Focus Peaking'],
    Integral_Fix: ['Fixed in place', ''], Integral_ForceFix: ['Held in place', ''], Integral_FocusMode: ['Focus mode', 'Focus'], Integral_Focus: ['Focus distance', 'Focus'], Integral_Mode: ['Shutter', 'Shoot'], Integral_ShutterSpeed: ['Shutter speed', 'Shoot'], Integral_ShutterSpeedAdd: ['Shutter speed fine tuning', 'Shoot'],
    FishEye_Auto: ['Auto mode', ''], FishEye_Pro: ['Manual mode', ''], FishEye_LookatHead: ['Looks at your head', ''], FishEye_ColorAdjust: ['Color adjust', ''], FishEye_DroneRotateMode_ON: ['Drone rotates only', 'Drone'], FishEye_NoMove: ['Held still', 'Drone'], FishEye_DroneSpeed: ['Drone speed', 'Drone'], FishEye_Drone_SetArm: ['Arm mode set', 'Drone'],
    SYNC_EM_EMOTE: ['Expression', ''], EM_EMOTE_PATTERN: ['Expression set', ''], SYNC_CN_FORCE_BLINK_DISABLE: ['Blinking off', ''], SYNC_CN_EMOTE_OVERRIDE_ENABLE: ['Emote override', ''],
    FishEye_Switcher: ['Enabled', ''], 'VRCBreeze/Gust': ['Gustiness', ''], FTEffects: ['Face tracking effects', ''], TETE_SoftFocus_PresetType: ['Stored preset', ''],
};
const DEFAULTS = { VRCLInt_DroneSpeed: 0.25, VRCLInt_TrackSmooth: 0.5 }; // Set by the camera itself when the avatar loads.
const FROM_START = /^(VirtualLens2 |VRCBreeze\/Direction\/Value$)/;       // These gimmicks put in their own start values too.

const clean = s => s.replace(/<[^>]*>/g, '').replace(/∕/g, '/').replace(/\s+/g, ' ').trim();
const subsOf = c => (c.subs || []).map(s => s.n ?? s).filter(Boolean);
const paramsOf = c => [...new Set([c.n, ...subsOf(c)].filter(Boolean))];
const isPage = c => c.k === 'SubMenu';
const isPuppet = c => /Puppet$/.test(c.k);

function describe(name, param, uses, order) {
    const info = { order };
    // Favourites and other shortcuts lead to the same setting, and a dial says more than a button that jumps to one of its values.
    const dial = uses.find(u => isPuppet(u.c) && subsOf(u.c).includes(name)), pool = dial && param.t === 'Float' ? uses.filter(u => isPuppet(u.c)) : uses;
    const best = pool.filter(u => !/\/Favorites\//.test(u.c.p))[0] || pool[0];
    const parts = best ? best.c.p.split('/').slice(1).map(clean) : [];
    const settings = uses.filter(u => u.c.n === name && !isPage(u.c)), values = [...new Set(settings.map(u => u.c.v))];
    const several = !dial && param.t !== 'Bool' && values.length > 1;
    let label = parts.pop() || '';
    if (several || /^(Value|Set|Zoom)$/.test(label) && several) label = parts.pop() || label;
    if (/^(Value|Set)$/.test(label)) label = parts.pop() || label;
    const section = parts.slice(1).filter(p => !DULL.test(p) && p !== label);
    info.label = RENAME[label] || label.replace(/ \[NOT Saved\]$/, '');
    info.label = info.label.charAt(0).toUpperCase() + info.label.slice(1);
    info.section = section.slice(-2).join(' · ');
    if (LABELS[name]) [info.label, info.section] = LABELS[name];
    if (!info.label) delete info.label;
    if (!info.section) delete info.section;
    if (param.t === 'Bool' || (!dial && values.length === 1 && values[0] === 1 && settings.every(u => u.c.k === 'Toggle'))) info.kind = 'switch';
    else if (/^VirtualLens2 (AltMesh|FocusLock|Drone(QuickTurn|Zoom))$/.test(name)) info.kind = 'switch';
    else if (param.t === 'Int') info.kind = 'int';
    if (several) {
        const choices = {};
        for (const u of settings) { const n = clean(u.c.p.split('/').pop()); if (n && !choices[u.c.v]) choices[u.c.v] = n; }
        if (Object.keys(choices).length) info.choices = choices;
    }
    const start = param.start;
    info.def = +(DEFAULTS[name] ?? (FROM_START.test(name) && start !== undefined ? start : param.d)).toFixed(5);
    return info;
}

// ---- Catalog ----
const catalog = {}, seen = {};
avatars.forEach((a, n) => {
    a.params = new Map(a.parameters.map(p => [p.n, { ...p, start: a.log.startVals[p.n] }]));
    a.uses = new Map();
    a.controls.forEach((c, i) => paramsOf(c).forEach(p => { if (!a.uses.has(p)) a.uses.set(p, []); a.uses.get(p).push({ c, i }); }));
    for (const p of a.uses.keys()) if (!a.params.has(p)) problems.push(`${a.avatar}: "${p}" is set by the menu but is not one of the avatar's values, so VRChat never reports it`);
    a.own = {};
    for (const [name, param] of a.params) {
        if (PS.hiddenWhy(name)) continue;
        const uses = a.uses.get(name) || [], info = describe(name, param, uses, uses.length ? uses[0].i + n * 10000 : 9000 + n * 10000);
        const outfit = PS.groupOf(name) === 'avatar', other = PS.groupOf(name) === 'other';
        if (other && uses.length) problems.push(`${a.avatar}: "${name}" is in the menu but belongs to no gimmick`);
        if (!uses.length && !LABELS[name] && !outfit) problems.push(`${a.avatar}: "${name}" has no control and no name; hide it or name it`);
        if (outfit) { a.own[name] = info.def; continue; }
        const before = catalog[name];
        if (!before) { catalog[name] = info; seen[name] = a.avatar; continue; }
        if (Math.abs(before.def - info.def) > 1e-4) { a.own[name] = info.def; console.log(`${name}: default ${before.def} on ${seen[name]}, ${info.def} on ${a.avatar}`); }
        for (const [v, text] of Object.entries(info.choices || {})) (before.choices ??= {})[v] ??= text;
    }
});
// Followed by its number everywhere, so the order in the menu is all that is needed.
Object.entries(catalog).sort((a, b) => a[1].order - b[1].order).forEach(([, info], i) => { info.order = i; });

// ---- Facts of one avatar ----
const CURVE_OPTIONS = { VRCLFocusRadial: ['focus', 'focus-9m', 'focus-0.1m-9m'] };
const own = {};
for (const a of avatars) {
    const entry = { name: a.avatar, expect: [...a.params.keys()].filter(n => !PS.hiddenWhy(n)) };
    if (Object.keys(a.own).length) entry.defaults = a.own;
    for (const [param, options] of Object.entries(CURVE_OPTIONS)) {
        const c = a.curves[param]; if (!c) continue;
        const got = Object.values(c.props)[0], fit = options.find(o => c.xs.every((x, i) => Math.abs(PS.curve(PS.CURVES[o], x) - got[i]) < 0.02 * Math.max(1, got[i])));
        if (!fit) problems.push(`${a.avatar}: ${param} follows none of the known curves`);
        else if (fit !== options[0]) entry.curves = { ...entry.curves, [param]: fit };
    }
    own[a.blueprint] = entry;
}

// ---- Report: every control ----
const followed = new Map(RULES.machines.filter(m => !m.helper).map(m => [m.id, m]));
const inRules = (id, param, value) => JSON.stringify(followed.get(id)).includes(`["${param}","=",${value}]`) || JSON.stringify(followed.get(id)).includes(`["${param}","on"]`) || JSON.stringify(followed.get(id)).includes(`["${param}","!="`);
const nameOf = p => { const i = catalog[p]; return i ? [i.section === i.label ? '' : i.section, i.label].filter(Boolean).join(' · ') : PS.tidy(p); };
const report = avatars.map(a => {
    const moved = new Map(); // What each press really changed in Unity's random press log.
    for (const op of a.log.ops) { if (!moved.has(op.c)) moved.set(op.c, new Set()); for (const t of op.ticks) Object.keys(t).forEach(k => moved.get(op.c).add(k)); }
    for (const p of a.press) { if (!moved.has(p.c)) moved.set(p.c, new Set()); [...p.during, ...p.after].forEach(k => moved.get(p.c).add(k)); }
    const rows = [], all = [...a.params.keys()], crowded = n => all.some(x => x.startsWith(n + '/') || n.startsWith(x + '/'));
    for (const c of a.controls) {
        const names = paramsOf(c), where = c.p.split('/').slice(1).map(clean).filter(Boolean).join(' › '), row = { where, kind: c.k, value: c.v };
        if (isPage(c) || !names.length) { row.how = 'page'; row.note = names.length ? `Opens a page (sets ${names.join(', ')} while it is open)` : 'Opens a page'; rows.push(row); continue; }
        const shown = names.filter(n => !PS.hiddenWhy(n)), hidden = names.filter(n => PS.hiddenWhy(n));
        const command = COMMANDS[c.n]?.[c.v], press = command ?? (PRESSES.find(([re]) => names.some(n => re.test(n))) || [])[1];
        if (COMMANDS[c.n] && command === undefined) { problems.push(`${a.avatar}: button ${c.n}=${c.v} (${where}) is not accounted for`); continue; }
        if (shown.length && !(press && !isPuppet(c))) { row.how = 'tracked'; row.note = shown.map(nameOf).join(', '); }
        else if (press === undefined) {
            if (hidden.every(n => /^VRCL_Custom\/Preset/.test(n))) { row.how = 'nothing'; row.note = WHY.once; }
            else problems.push(`${a.avatar}: ${where} sets ${names.join(', ')}, which is hidden (${PS.hiddenWhy(hidden[0])}) and not accounted for`);
        }
        else if (press.startsWith('@')) {
            row.how = 'followed'; row.note = PS.STATES[press.slice(1)]?.[0] ?? press;
            if (LIMITS[press.slice(1)]) row.limit = LIMITS[press.slice(1)];
            if (!followed.has(press.slice(1)) || (c.v !== 254 && !inRules(press.slice(1), c.n, c.v))) problems.push(`${a.avatar}: ${where} should be followed as ${press}, but its rules never look at ${c.n}=${c.v}`);
        }
        else if (press.startsWith('!')) { row.how = press === '!once' ? 'nothing' : 'not-readable'; row.note = WHY[press.slice(1)]; }
        else if (press === 'reset') { row.how = 'tracked'; row.note = 'Changes other settings, and those are read'; }
        else {
            row.how = 'tracked'; row.note = `Changes ${nameOf(press)}, which is read`;
            if (!a.params.has(press)) problems.push(`${a.avatar}: ${where} should end up in ${press}, which the avatar does not have`);
            row.seen = !!moved.get(c.p)?.has(press);
        }
        if (row.how === 'tracked' && shown.some(crowded)) row.limit = UNLISTED;
        rows.push(row);
    }
    return { avatar: a.avatar, controls: a.controls.length, rows };
});
report.forEach((r, i) => { if (r.rows.length !== avatars[i].controls.length) problems.push(`${r.avatar}: ${avatars[i].controls.length} controls but ${r.rows.length} rows`); });

if (problems.length) { console.error(`${problems.length} not accounted for:\n` + [...new Set(problems)].slice(0, 80).join('\n')); process.exit(1); }
const lines = Object.entries(catalog).sort((a, b) => a[1].order - b[1].order).map(([n, i]) => `        ${JSON.stringify(n)}: ${JSON.stringify(i)},`);
fs.writeFileSync(path.join(root, 'frontend/core/photo-settings/catalog.js'), `// Made by tools/hapshub/photo-settings/make-catalog.mjs. Don't edit by hand.\n(function (root) {\n    const catalog = { params: {\n${lines.join('\n')}\n    } };\n    if (typeof module !== 'undefined' && module.exports) module.exports = catalog;\n    root.PHOTO_SETTINGS_CATALOG = catalog;\n})(typeof window !== 'undefined' ? window : globalThis);\n`);
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'photo-settings-avatars.json'), JSON.stringify(own, null, 1));
fs.writeFileSync(path.join(out, 'control-report.json'), JSON.stringify(report));
for (const r of report) {
    const n = {}; r.rows.forEach(x => { n[x.how] = (n[x.how] || 0) + 1; });
    const unseen = r.rows.filter(x => x.seen === false).map(x => x.where.split(' › ').slice(-2).join(' › ') + ' → ' + x.note);
    console.log(r.avatar, r.controls, JSON.stringify(n), `\n  never seen changing in Unity (already at that value?): ${[...new Set(unseen)].join('; ') || 'none'}`);
}
console.log(`catalog: ${lines.length} settings`);
