// Turns the button logic exported from Unity (ClaudeJobsPhotoSettings.Export) into Hub/Data/avatar-states.json: the settings
// an avatar keeps without a value of their own, as small rules HapsHub follows. Also writes the replay log for the self-test.
//   node make-states.mjs <export.json> [more exports]
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '../../..');

// Which state means what. A state left out here stops the script, so nothing is missed quietly.
const MACHINES = {
  'vrclens.camera': { layer: 'vCNT_Base', values: { off: /^LensDisabled$/, paused: /^LensTempDisabled?$/, on: /^(LensEnabled|LensEnableReset|LensTempDisableDelay|LensTempEnable.*)$/ } },
  'vrclens.mode': { layer: 'vCNT_SBS3D', values: { normal: /Disabled?$/, '3d-parallel': /^SBSParallel/, '3d-cross': /^SBSCross/, green: /^GreenBG(Init)?$/, blue: /^BlueBG(Init)?$/ } },
  'vrclens.stabilizer': { layer: 'vCNT_OIS', values: { on: /^OISEnabled?$/, straight: /^OISLevel(ed)?$/, off: /^OISDisabled?$/ } },
  'vrclens.placement': { layer: 'vCNT_Drop', values: { hand: /^(OnHand|Pickup \[r\]|DroneReset.*)$/, avatar: /^AvatarFix(ed)?$/, dropped: /^Dropp?e?d?$/, drone: /^(SoftDropped|HardDropDelay|HDTempDelay|HDTemp)$/, 'hand-rotate': /^HandRotat(e|ing)$/ } },
  'vrclens.pivot': { layer: 'vCNT_PivotDrop', values: { off: /^(OnHand|PivotReset)$/, dropped: /^Dropp?e?d?$/ } },
  'vrclens.orientation': { layer: 'vCNT_Orientation', values: { landscape: /Landscape$/, portrait: /Portrait$/ } },
  'vrclens.selfie': { layer: 'vCNT_QuickSelfie', values: { off: /^(Idle|Reset)$/, near: /^QS(Push|Hold)1$/, far: /^QS(Push2_?|Hold2)$/ } },
  'vrclens.mount': { layer: 'vCNT_AttachSwap', values: { hand: /^(InitDefault|VRCam|VRSwitch|InitVR)$/, head: /^(DesktopCam|DesktopSwitch|InitDesktop)$/ } },
  'vrclens.movie': { layer: 'vCNT_DirectStream', needs: ['VRCLT_DirectStream'], values: { on: /^DSEnabled?$/, off: /^(DSDisabled?|DSDisabledDesktop|PhotoAutoTrig)$/ } },
  'vrclens.model': { layer: 'vCNT_StealthLens', values: { shown: /^HideDisabled?$/, hidden: /^HideEnabled?$/ } },
  'vrclens.monitor': { layer: 'vCNP_Monitor', values: { off: /^MonDisabled?$/, on: /^MonEnabled?$/ } },
  'vrclens.vertical-lock': { layer: 'vCNT_TrackVertical', values: { off: /^VerticalEnabled?$/, on: /^VerticalDisabled?$/ } },
  'vrclens.tracking': { layer: 'vCNT_DroneTrack', values: { off: /^Track(ing)?None$/, me: /^Track(ing)?Self$/, pivot: /^Track(ing)?World$/ } },
  // Keeps nothing worth showing, but it tells the others when the drone moves.
  'vrclens.drone': { layer: 'vCNP_Drone', helper: true },
};
const FIXED = { VRCLInt_IsLocal: 1 };      // Always true for the person wearing the avatar.
const PULSE = ['VRCLInterrupt'];           // A signal between the machines. VRChat doesn't report it, and it always falls back to 0.
const OPS = { Equals: '=', NotEqual: '!=', Greater: '>', Less: '<', If: 'on', IfNot: 'off' };
const test = (op, v, x) => op === '=' ? v === x : op === '!=' ? v !== x : op === '>' ? v > x : op === '<' ? v < x : op === 'on' ? v > 0.5 : v <= 0.5;

function compile(id, spec, data) {
  const m = data.machines.find(x => x.layer.startsWith(spec.layer));
  if (!m) return null;
  const move = t => {
    const when = [];
    for (const [p, mode, x] of t.c) {
      const op = OPS[mode]; if (!op) throw new Error(`${id}: ${mode}?`);
      if (p in FIXED) { if (!test(op, FIXED[p], x)) return null; continue; }
      when.push(op === 'on' || op === 'off' ? [p, op] : [p, op, x]);
    }
    return { to: t.to, when, ...(t.exit >= 0 ? { wait: t.exit } : {}) };
  };
  const moves = m.states.map(s => s.tr.map(move).filter(Boolean)), any = m.any.map(move).filter(Boolean);
  const seen = [m.start]; for (const i of seen) for (const t of [...moves[i], ...any]) if (!seen.includes(t.to)) seen.push(t.to);
  const at = new Map(seen.map((s, i) => [s, i]));
  const renum = t => ({ ...t, to: at.get(t.to) });
  const states = seen.map(i => {
    const s = m.states[i], hit = spec.helper ? [''] : Object.entries(spec.values).filter(([, re]) => re.test(s.n)).map(e => e[0]);
    if (hit.length !== 1) throw new Error(`${id}: state "${s.n}" fits ${hit.length} values`);
    const writes = Object.fromEntries(s.drivers.flat().filter(d => PULSE.includes(d.n)).map(d => [d.n, d.v]));
    return { ...(spec.helper ? {} : { value: hit[0] }), ...(Object.keys(writes).length ? { writes } : {}), moves: moves[i].map(renum) };
  });
  return { id, needs: spec.needs ?? ['VRCLFeatureToggle'], ...(spec.helper ? { helper: true } : {}), states, ...(any.length ? { any: any.map(renum) } : {}) };
}

const files = process.argv.slice(2), exports_ = files.map(f => JSON.parse(fs.readFileSync(f, 'utf8')));
const sets = exports_.map(d => Object.entries(MACHINES).map(([id, spec]) => compile(id, spec, d)));
sets.forEach((s, n) => s.forEach((m, i) => {
  const id = Object.keys(MACHINES)[i];
  if (!m) console.log(`${exports_[n].avatar}: no ${id}`);
  else if (JSON.stringify(m) !== JSON.stringify(sets[0][i])) console.log(`${exports_[n].avatar}: ${id} DIFFERS from ${exports_[0].avatar}`);
}));
// The one button that only turns a direction loose in the world: that it was used can be told, where it points can't.
const extra = [{ id: 'ochikage.direction', needs: ['Ochikage/SetShadowtDir'], states: [
  { value: 'default', moves: [{ to: 1, when: [['Ochikage/SetShadowtDir', 'on']] }] }, { value: 'set', moves: [] }] }];
const line = a => a.map(x => '    ' + JSON.stringify(x)).join(',\n');
fs.writeFileSync(path.join(root, 'Hub/Data/avatar-states.json'), `{\n  "pulses": ${JSON.stringify(PULSE)},\n  "machines": [\n${line([...sets[0].filter(Boolean), ...extra])}\n  ]\n}\n`);

// Replay log: only what the rules look at, and the value each machine really had after each press.
const used = new Set(); JSON.stringify([sets[0], extra], (k, v) => { if (k === 'when') v.forEach(c => used.add(c[0])); return v; });
const logs = exports_.map(d => {
  const real = Object.entries(MACHINES).filter(([, s]) => !s.helper).map(([id, spec]) => ({ id, spec, i: d.machines.findIndex(m => m.layer.startsWith(spec.layer)) })).filter(x => x.i >= 0);
  const name = st => Object.fromEntries(real.map(({ id, spec, i }) => [id, Object.entries(spec.values).find(([, re]) => re.test(st[i]))?.[0] ?? '?']));
  const pick = o => Object.fromEntries(Object.entries(o).filter(([k]) => used.has(k)));
  // The export sets VRMode to 1 itself: it's VRChat's own value, so it isn't in the avatar's list.
  return { start: { VRMode: 1, ...pick(d.log.startVals) }, ops: d.log.ops.map(o => ({ press: o.c, ticks: o.ticks.map(pick), after: name(o.st) })) };
});
const out = path.join(root, 'tools/hapshub/hub-selftest/avatar-states-replay.json');
fs.writeFileSync(out, JSON.stringify(logs));
console.log(`rules ${fs.statSync(path.join(root, 'Hub/Data/avatar-states.json')).size} B, replay ${fs.statSync(out).size} B, watched: ${[...used].join(', ')}`);
