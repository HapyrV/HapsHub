// Turns the avatar settings kept in a VRChat photo into readable text, in real units, grouped by gimmick.
// Used as it is by HapsHub's photo window and by the Eagle plugin, so it needs nothing but the catalog next to it.
(function (root) {
    'use strict';
    const catalog = () => root.PHOTO_SETTINGS_CATALOG || { params: {} };

    // ---- Number helpers ----
    const lerp = (a, b, s) => a + (b - a) * s;
    const num = (v, digits = 3) => {
        if (!isFinite(v)) return '∞';
        const a = Math.abs(v);
        if (a >= 1000) return Math.round(v).toLocaleString('en-US');
        return String(+v.toFixed(a >= 100 ? 0 : a >= 10 ? Math.min(1, digits) : a >= 1 ? Math.min(2, digits) : digits));
    };
    const signed = (v, digits = 1) => { const n = +v.toFixed(digits); return (n > 0 ? '+' : n < 0 ? '−' : '') + num(Math.abs(n), digits); };
    // Unity's own curve between two keys: [time, value, slope in, slope out].
    const curve = (keys, s) => {
        const t = s * keys[keys.length - 1][0];
        let i = 0;
        while (i < keys.length - 2 && t > keys[i + 1][0]) i++;
        const a = keys[i], b = keys[i + 1], d = b[0] - a[0], u = (t - a[0]) / d, u2 = u * u, u3 = u2 * u;
        return (2 * u3 - 3 * u2 + 1) * a[1] + (u3 - 2 * u2 + u) * d * a[3] + (3 * u2 - 2 * u3) * b[1] + (u3 - u2) * d * b[2];
    };
    const steps = (points, s) => { // Straight lines between [dial, value] points.
        let i = 0;
        while (i < points.length - 2 && s > points[i + 1][0]) i++;
        const [x0, y0] = points[i], [x1, y1] = points[i + 1];
        return lerp(y0, y1, Math.min(1, Math.max(0, (s - x0) / (x1 - x0))));
    };

    const CURVES = {
        zoom: [[0, 12, 0, 25], [0.2, 17, 28.6538, 28.6538], [0.416667, 24, 41.5385, 41.5385], [0.633333, 35, 62.8846, 62.8846], [0.833333, 50, 97.5, 97.5], [1, 70, 150, 150], [1.08333, 85, 213.499, 213.499], [1.25, 135, 401.013, 401.013], [1.36667, 200, 797.387, 797.387], [1.5, 400, 2438.44, 2438.44], [1.66667, 1200, 6496.4, 6496.4]],
        aperture: [[0, 1.4, 36, 36], [0.0166667, 2, 42, 42], [0.0333333, 2.8, 60, 60], [0.05, 4, 84, 84], [0.0666667, 5.6, 120, 120], [0.0833333, 8, 162, 162], [0.1, 11, 240, 240], [0.116667, 16, 330, 330], [0.133333, 22, 360, 360]],
        focus: [[0, 0.5, 1.23129, 1.23129], [0.416667, 3, 8.90856, 8.90856], [0.833333, 9, 18.756, 18.756], [1.16667, 18, 39.6386, 39.6386], [1.33333, 32, 120.799, 120.799], [1.66667, 100, 283.179, 283.179]],
        // The two shorter focus ranges the VRCLens add-ons can put in its place. Which one an avatar has is in the photo.
        'focus-9m': [[0, 0.5, 1.23129, 1.23129], [0.416667, 1, 2.376, 2.376], [1.25, 5, 6.4, 6.4], [1.66667, 9, 1.23129, 1.23129]],
        'focus-0.1m-9m': [[0, 0.1, 0.5, 0.5], [0.416667, 0.5, 2, 2], [0.75, 1.5, 4, 4], [1.25, 5, 6.4, 6.4], [1.66667, 9, 6.4, 6.4]],
        fisheye: [[0, 0, 0, 0], [0.25, 5.5, 46.3, 46.3], [0.5, 23.5, 98.3, 98.3], [0.75, 54.8, 152.6, 152.6], [1, 100, 208.7, 208.7]],
        blur: [[0, 0, 0, 0], [0.0166667, 64, 4020, 4020], [0.0333333, 134, 3420, 3420], [0.05, 178, 2820, 2820], [0.0666667, 228, 5100, 5100], [0.0833333, 348, 0, 0]],
        assistZone: [[0, 0, 0, 0], [0.416667, 2, 4.8, 4.8], [1.66667, 20, 0, 0]],
        assistSoft: [[0, 0, 0, 0], [0.416667, 1, 2.4, 2.4], [1.66667, 5, 0, 0]],
        assistFeather: [[0, 0, 0, 0], [0.416667, 0.005, 0.012, 0.012], [1.66667, 0.02, 0, 0]],
        feFocal: [[0, 2, 0, 7.2], [0.833333, 8, 7.2, 14.4], [1.66667, 20, 14.4, 0]],
        feDistort: [[0, 3.25, 0, 0], [0.833333, 2, -1.05, -1.05], [1.66667, 1.5, 0, 0]],
        feAngle: [[0, 0, 0, 88], [0.25, 22, 88, 196], [0.75, 120, 196, 240], [1, 180, 240, 0]],
    };

    // ---- Units ----
    const pct = s => num(s * 100, 0) + ' %';
    const pm = s => signed((s - 0.5) * 200, 0) + ' %';
    const part = most => s => num(s * most, 1) + ' %';
    const deg = most => s => num(s * most, 0) + '°';
    const pmDeg = most => s => signed((s - 0.5) * 2 * most, 0) + '°';
    const ev = most => s => signed((s - 0.5) * 2 * most, 2) + ' EV';
    const times = (a, b) => s => '×' + num(lerp(a, b, s), 2);
    const metres = m => m >= 1000 ? num(m / 1000, 1) + ' km' : m < 1 ? num(m * 100, 0) + ' cm' : num(m, 2) + ' m';
    const mm = v => num(v, 1) + ' mm';
    const satur = s => num(s <= 0.5 ? s * 200 : 100 + (s - 0.5) * 400, 0) + ' %';
    const pick = names => s => names[Math.min(names.length - 1, Math.floor(s * names.length))];
    const hue = s => ({ text: num(s * 360, 0) + '°', swatch: `hsl(${(s * 360).toFixed(0)} 90% 55%)` });
    const at = (g, name, or) => { const v = g(name); return v === undefined ? or : v; };
    const rgb = (g, base, scale = 255) => { const c = ['R', 'G', 'B'].map(k => Math.round(at(g, base + k, 0) * scale)); return `rgb(${c.join(' ')})`; };
    const channel = base => (s, g) => ({ text: String(Math.round(s * 255)), swatch: rgb(g, base) });
    const WEATHER = { fall: [1.1, 8, 0, 0.8, 1.3, -0.9, 0.03, 0.5, 0.05, -0.35, 0.08], wind: [1, 1, 0.1, 1.2, 1.2, 0.6, 0.15, 1, 0.2, 0.5, 1.2] };
    const weatherType = g => Math.round(at(g, 'ShF_WxTypeSel', 0));
    const integralFov = s => steps([[0, 73.7398], [0.25, 37.8493], [0.5, 19.4552], [0.75, 6.86726], [1, 1.14588]], s);
    const integralFocal = s => 12 / Math.tan(integralFov(s) * Math.PI / 360);
    const SENSOR = [1, 0.7692, 0.6667, 0.625, 0.5, 0.3704];

    const C = 'VRCL_Custom/', T = 'TETE_SoftFocus_', L = 'LightLimitChanger/Parameter/';
    const UNITS = {
        // VRCLens
        VRCLZoomRadial: (s, g) => {
            const full = curve(CURVES.zoom, s), scale = SENSOR[at(g, 'VRCLS_SensorSize', 0)] || 1;
            return scale === 1 ? mm(full) : { text: mm(full * scale), note: `like ${mm(full)} on full frame` };
        },
        VRCLApertureRadial: (s, g) => {
            // Only in the second depth-of-field mode does the zoom change what the dial gives.
            const dial = curve(CURVES.aperture, s);
            if (at(g, 'VRCLS_DoFMode', 0) !== 1) return 'f/' + num(dial, 1);
            return { text: 'f/' + num(dial * curve(CURVES.zoom, at(g, 'VRCLZoomRadial', 0.25)) / 50, 1), note: `dial at f/${num(dial, 1)}` };
        },
        VRCLFocusRadial: (s, g, known) => s <= 0.0005 ? 'Auto' : metres(curve(CURVES[(known.curves || {}).VRCLFocusRadial] || CURVES.focus, s)),
        VRCLExposureRadial: ev(4),
        VRCLInt_WhiteBal: s => ({ text: pm(s), note: s === 0.5 ? '' : 'of the dial; VRCLens gives no kelvin' }),
        VRCLS_SensorSize: v => v === 0 ? 'Full frame' : `Crop ×${num(1 / (SENSOR[v] || 1), 2)}`,
        VRCLS_TonemapFilter: v => ['None', 'ACES', 'EVILS', 'HLG', 'Soft clamp'][v],
        VRCLS_DoFMode: v => ['On', 'On, f-number follows the zoom', 'Off'][v],
        VRCLS_ExpMode: v => ['Auto', 'Locked', 'Manual'][v],
        VRCLS_FocusMode: v => ['Normal', 'Avatar', 'Yourself'][v],
        VRCLInt_FocusH: s => part(100)(Math.min(1, s * 1.41421)), VRCLInt_FocusV: s => part(100)(Math.min(1, s * 1.41421)),
        VRCLInt_HudH: deg(30), VRCLInt_HudV: deg(30), VRCLPeakingHueRadial: hue,
        // VRCLens add-ons
        [C + 'FarClipPlane']: s => metres(lerp(65504, 128000, s)),
        [C + 'MaxBlurSize']: s => s <= 0.0005 ? '348 samples' : num(curve(CURVES.blur, s), 0) + ' samples',
        [C + 'ManualFocusAssistZoneSize']: s => num(curve(CURVES.assistZone, s), 1) + ' of 20',
        [C + 'ManualFocusAssistZoneSoftness']: s => num(curve(CURVES.assistSoft, s), 1) + ' of 5',
        [C + 'ManualFocusAssistEdgeFeather']: s => num(curve(CURVES.assistFeather, s) * 100, 2) + ' %',
        [C + 'FisheyeLensStrength']: s => num(curve(CURVES.fisheye, s), 1) + ' %',
        [C + 'FisheyeLensEdgeSoftness']: part(20),
        [C + 'FisheyeLensCenterX']: s => signed((s - 0.5) * 100, 0) + ' % across', [C + 'FisheyeLensCenterY']: s => signed((s - 0.5) * 100, 0) + ' % up',
        [C + 'AnamorphicBokeh']: s => { const r = steps([[0, 1], [0.25, 0.83], [0.5, 0.65], [0.75, 0.47], [1, 0.3]], s); return r === 1 ? 'Round' : `${num(1 / r, 2)}:1 squeeze`; },
        [C + 'DepthFogDensity']: s => s === 0 ? 'None' : { text: pct(s), note: `half hidden ${metres(0.6931 / (s * s * s))} past the start` },
        [C + 'DepthFogStart']: s => metres(s * 500),
        [C + 'DepthFogColorR']: channel(C + 'DepthFogColor'), [C + 'DepthFogColorG']: channel(C + 'DepthFogColor'), [C + 'DepthFogColorB']: channel(C + 'DepthFogColor'),
        [C + 'FilmGrainSize']: s => num(lerp(1.5, 4, s), 1) + ' px', [C + 'FilmGrainSpeed']: s => s === 0 ? 'Still' : num(s * 120, 0) + ' fps', [C + 'FilmGrainBrightness']: pm,
        [C + 'PixelSize']: s => num(lerp(2, 64, s * s), 0) + ' px at 1080p', [C + 'PixelAspect']: s => num(Math.pow(2, 2 * s - 1), 2) + ':1',
        [C + 'PixelPosterize']: s => s <= 0.001 ? 'Off' : num(Math.max(4, 256 * Math.pow(2, -6 * s)), 0) + ' levels',
        [C + 'TiltShiftMode']: s => s > 0.5 ? 'By depth' : 'Band',
        [C + 'TiltShiftPos']: (s, g) => at(g, C + 'TiltShiftMode', 0) > 0.5 ? signed((s - 0.5) * 100, 1) + ' m' : signed((s - 0.5) * 100, 0) + ' % of the height',
        [C + 'TiltShiftWidth']: part(50),
        [C + 'TiltAngle']: (s, g) => at(g, C + 'TiltShiftMode', 0) > 0.5 ? pmDeg(45)(s) : pmDeg(90)(s),
        [C + 'VignetteRadius']: part(150),
        [C + 'ZoomBlurCenterX']: s => pct(s) + ' across', [C + 'ZoomBlurCenterY']: s => pct(s) + ' up',
        [C + 'GhostLensAngle']: deg(360), [C + 'GhostLensDistance']: part(15), [C + 'GhostLensCenterWidth']: part(40),
        [C + 'GhostLensLayers']: s => num(1 + 4 * s, 1), [C + 'GhostLensDepthSpread']: s => metres(lerp(0.1, 50, s)), [C + 'GhostLensShakeSpeed']: times(0.1, 5),
        [C + 'DollyDuration']: v => ['–', '2 s', '5 s', '10 s', '20 s', '30 s', '1 min', '5 min'][v],
        [C + 'DollyDelay']: v => ['None', '3 s', '5 s', '10 s'][v], [C + 'DollyLoop']: v => ['Off', 'Loop', 'Back and forth'][v], [C + 'DollyPath']: v => ['Fitted', 'Linear', 'Smooth'][v],
        // CraftTone
        [T + 'Exposure']: ev(3), [T + 'Saturation']: satur, [T + 'Vibrance']: s => signed((s - 0.5) * 120, 0) + ' %', [T + 'Temperature']: s => signed((s - 0.5) * 48, 0) + ' % red/blue',
        [T + 'BlackLevel']: part(25), [T + 'WhiteLevel']: part(25), [T + 'Radius']: s => part(8)(s) + ' of the height', [T + 'BlurAmount']: part(4), [T + 'GhostAmount']: part(6),
        [T + 'BlurDirection']: deg(360), [T + 'FocusOffset']: part(6), [T + 'FocusChromatic']: part(3), [T + 'FocusSize']: s => num(lerp(8, 110, s), 0) + ' % radius',
        [T + 'FocusOuterStrength']: s => num(s <= 0.5 ? s * 200 : 100 + (s - 0.5) * 1000, 0) + ' %',
        [T + 'FocusPosX']: s => pct(s) + ' across', [T + 'FocusPosY']: s => pct(s) + ' up', [T + 'FlarePosX']: s => pct(s) + ' across', [T + 'FlarePosY']: s => pct(s) + ' up',
        [T + 'FlareSize']: s => num(lerp(20, 500, s), 0) + ' % of the height', [T + 'FlareRotation']: deg(360), [T + 'FlareBrightness']: s => signed((s - 1) * 3, 2) + ' EV',
        [T + 'FlareSaturation']: part(200), [T + 'FlareTemperature']: s => signed((s - 0.5) * 48, 0) + ' % red/blue',
        [T + 'FlareType']: s => { const n = Math.min(8, Math.floor(s * 9)); return ['Star', 'Lens ghosts', 'Type 3', 'Type 4', 'Type 5', 'Type 6', 'Warm streak', 'Red/blue shift', 'Prism edge'][n]; },
        [T + 'Look']: pick(['None', 'Warm', 'Cool', 'Vivid', 'Faded', 'Near black and white']), [T + 'LightLeakShape']: s => { const n = Math.min(5, Math.floor(s * 6)); return `Shape ${n + 1}, from ${n * 60}°`; },
        [T + 'Vignette']: s => signed((s - 0.5) * 180, 0) + ' % at the corners',
        [T + 'MixRangeView']: v => ['Off', 'Set 1', 'Set 2', 'Set 3'][v],
        [T + 'Aspect']: v => ['16:9', '1:1', '4:3', '3:2', '7:5', '21:9', '65:24', '5:4', '16:10', '1.85:1', '2:1', '2.39:1', '3:1', '32:9', '√2:1'][v],
        [T + 'FinderDisplay']: v => ['Off', 'Settings (in the photo)', '2', '3', 'Graph (not in the photo)'][v],
        // ShadowField
        ShF_AreaRadius: s => s >= 0.9995 ? 'Unlimited' : '≈ ' + num(lerp(10, 46, s), 0) + ' m',
        ShF_FxSaturation: part(200), ShF_FxContrast: s => '×' + num(Math.pow(2, (s - 0.5) * 1.6), 2), ShF_FxTiltFocus: s => pct(s) + ' up',
        ShF_FxDistort: s => Math.abs(s - 0.5) < 0.001 ? 'None' : (s > 0.5 ? 'Barrel ' : 'Pincushion ') + num(Math.abs(s - 0.5) * 200, 0) + ' %',
        ShF_FxPosterize: s => s < 0.001 ? 'Off' : Math.round(lerp(12, 3, s)) + ' levels', ShF_FxHFogHeight: s => signed(lerp(-3, 9, s), 1) + ' m',
        ShF_FxLutSelect: s => { const n = ['Warm film', 'Cool film', 'Bleach bypass', 'Teal & orange'], x = s * 3, i = Math.min(2, Math.floor(x)), f = x - i; return f < 0.02 ? n[i] : f > 0.98 ? n[i + 1] : `${n[i]} + ${num(f * 100, 0)} % ${n[i + 1].toLowerCase()}`; },
        ShF_FxGrainSpeed: s => num(s < 0.5 ? lerp(1, 24, 2 * s) : lerp(24, 60, 2 * s - 1), 0) + ' fps', ShF_FxGrainSize: s => num(lerp(0.7, 2.6, s), 1) + ' px',
        ShF_WxRange: s => metres(lerp(10, 100, s)), ShF_WxSize: times(0.5, 2), ShF_WxQuality: s => num(lerp(8, 100, s) * 1310.72, 0) + ' particles',
        ShF_WxSpeed: (s, g) => { const k = lerp(0.25, 2, s), f = WEATHER.fall[weatherType(g) - 1]; return f ? { text: num(Math.abs(k * f), 2) + (f < 0 ? ' m/s up' : ' m/s'), note: '×' + num(k, 2) } : '×' + num(k, 2); },
        ShF_WxWind: (s, g) => num(8 * s * (WEATHER.wind[weatherType(g) - 1] ?? 1), 1) + ' m/s',
        // The rest
        'Ochikage/ColorR': channel('Ochikage/Color'), 'Ochikage/ColorG': channel('Ochikage/Color'), 'Ochikage/ColorB': channel('Ochikage/Color'), 'Ochikage/BluarScale': times(0.5, 4),
        [L + 'Light/LightDirection']: s => s < 0.001 ? 'Off' : num(s * 360, 0) + '°', [L + 'Color/Saturation']: pm, [L + 'Color/Gamma']: s => num(lerp(0.01, 2, s), 2),
        [L + 'Color/ColorTemperature']: pm, [L + 'Color/Hue']: pmDeg(180), [L + 'Color/Brightness']: pm,
        'VRCBreeze/Direction/Value': deg(360),
        // VirtualLens2: its ranges are values too
        'VirtualLens2 Zoom': (s, g) => { const a = at(g, 'VirtualLens2 Zoom Min', 0) || 12, b = at(g, 'VirtualLens2 Zoom Max', 0) || 300; return mm(a * Math.pow(b / a, s)); },
        'VirtualLens2 Aperture': (s, g) => { const a = at(g, 'VirtualLens2 Aperture Min', 0) || 1, b = at(g, 'VirtualLens2 Aperture Max', 0) || 22; return s === 0 ? 'No blur' : 'f/' + num(b * Math.pow(a / b, s), 1); },
        'VirtualLens2 Distance': s => s === 0 ? 'Auto' : metres(Math.exp(lerp(-0.6931, 3.689, s))),
        'VirtualLens2 Exposure': (s, g) => ev(at(g, 'VirtualLens2 Exposure Range', 0) || 3)(s),
        'VirtualLens2 PositionControl': v => ['Nothing', 'Pickup', 'Reposition'][v], 'VirtualLens2 PositionMode': v => ['In your hand', 'Dropped', 'Repositioned', 'Drone'][v],
        'VirtualLens2 AutoLeveler': v => ['Off', 'Horizontal', 'Vertical', 'Auto snap'][v], 'VirtualLens2 Stabilizer': v => ['Off', 'Weak', 'Medium', 'Strong'][v],
        'VirtualLens2 RepositionScale': v => ['×1', '×3', '×10', '×30'][v], 'VirtualLens2 AFMode': v => ['Point', 'Face', 'Selfie'][v],
        'VirtualLens2 TrackingSpeed': v => ['Immediate', 'Fast', 'Medium', 'Slow'][v], 'VirtualLens2 AFSpeed': v => ['Immediate', 'Fast', 'Medium', 'Slow'][v],
        'VirtualLens2 Grid': v => ['None', '3×3', '3×3 + diagonals', '6×4', 'Custom 1', 'Custom 2', 'Custom 3', 'Custom 4'][v], 'VirtualLens2 Peaking': v => ['Off', 'With manual focus', 'Always'][v],
        'VirtualLens2 FarPlane': v => ['×1', '×10', '×100'][v], 'VirtualLens2 DepthCleaner': v => ['Off', 'Nearest', 'Farthest'][v],
        'VirtualLens2 Resolution Y': (v, g) => `${at(g, 'VirtualLens2 Resolution X', 0) || '?'} × ${v}`,
        // Integral
        Integral_Zoom: s => mm(integralFocal(s)),
        Integral_Aperture: (s, g) => { const a = steps([[0, 0], [0.25, 0.01], [0.5, 0.025], [0.6, 0.05], [0.75, 0.3], [0.9, 2], [1, 10]], s); return a <= 0 ? 'No blur' : 'f/' + num(integralFocal(at(g, 'Integral_Zoom', 0.2)) / 1000 / (2 * a), 2); },
        Integral_Focus: s => { const d = steps([[0, 10], [0.25, 1], [0.5, 0.2], [0.75, 0.05], [1, 0]], s); return d <= 0 ? '∞' : metres(1 / d); },
        Integral_Exposure: s => { const m = steps([[0, 0], [0.5, 1], [1, 10]], s); return m <= 0 ? 'Black' : signed(Math.log2(m), 2) + ' EV'; },
        Integral_ShutterSpeed: s => { const x = steps([[0, 0.01], [0.5, 1], [1, 30]], s); return x < 0.3 ? `1/${Math.round(1 / x)} s` : num(x, 2) + ' s'; },
        Integral_Far: s => metres(steps([[0, 0.02], [0.25, 1e3], [0.5, 1e4], [0.75, 1e5], [1, 1e6]], s)),
        Integral_BokehShapeRotation: deg(360), Integral_CrossFilter_Angle: deg(360), Integral_ScreenAngle1: pmDeg(90), Integral_ScreenAngle2: pmDeg(90), Integral_ScreenAngle3: pmDeg(90),
        Integral_CrossFilter_InvNumber: s => s > 0 ? num(1 / s, 0) + ' points' : '–',
        Integral_AspectRatio: s => s <= 0 ? '16:9' : num(1 / s, 2) + ':1',
        // FishEye camera
        FishEye_SensorSize: s => mm(steps([[0, 64], [0.5, 32], [1, 16]], s)) + ' sensor', FishEye_Fov: s => mm(curve(CURVES.feFocal, s)),
        FishEye_DistortionMultiple: s => '×' + num(curve(CURVES.feDistort, s), 2), FishEye_AngleOfView_x: s => num(curve(CURVES.feAngle, s), 0) + '°', FishEye_AngleOfView_y: s => num(curve(CURVES.feAngle, s), 0) + '°',
        FishEye_Center: s => signed((s - 0.5) * 30, 1) + ' %', FishEye_Center_V: s => signed((s - 0.5) * 30, 1) + ' %', FishEye_CameraRotate: s => signed((0.5 - s) * 100, 0) + '°',
        FishEye_NearClrippingFar: s => metres(steps([[0, 1e3], [0.5, 1e4], [1, 5e5]], s)),
        // VRChat's own
        EyeHeightAsMeters: s => num(s, 2) + ' m',
    };
    // Whole families with one unit. The first that fits wins; anything left over is a plain strength in percent.
    const FAMILIES = [
        [/^TETE_SoftFocus_(Highlight|Midtone|Shadow)Brightness$/, ev(1)], [/^TETE_SoftFocus_(Highlight|Midtone|Shadow)Hue$/, pmDeg(180)], [/^TETE_SoftFocus_(Highlight|Midtone|Shadow)Saturation$/, satur],
        [/^TETE_SoftFocus_(Highlight|Midtone|Shadow)(Red|Green|Blue|Temperature)$/, s => signed((s - 0.5) * 40, 0) + ' %'],
        [/^TETE_SoftFocus_(Highlight|Midtone|Shadow)?Contrast$/, s => { const k = (s - 0.5) * 2, c = 0.5 * k + 0.5 * k * k * k; return '×' + num(1 + c * (c < 0 ? 0.5 : 0.8), 2); }],
        [/^TETE_SoftFocus_Mix\dTarget$/, hue], [/^TETE_SoftFocus_Mix\dRange$/, s => '±' + num(s < 0.5 ? 8 * Math.pow(30 / 8, s * 2) : 30 * Math.pow(3, s * 2 - 1), 0) + '°'],
        [/^TETE_SoftFocus_Mix\dHue$/, pmDeg(60)], [/^TETE_SoftFocus_Mix\dLum$/, ev(1.5)], [/^TETE_SoftFocus_Mix\dSat$/, s => Math.abs(s - 0.5) < 0.001 ? 'As it is' : s < 0.5 ? num(s * 200, 0) + ' %' : num((s - 0.5) * 400, 0) + ' % of the original'],
        [/^ShF_FxCg(Mid|Shadows|High)Hue$/, hue],
        [/^(ShF_(Exposure|Brightness|FxTemp|FxTint|FxCgBalance|FxCg\w+Lum|FxHsl\w+)|TETE_SoftFocus_Detail|VRCL_Custom\/CG(?!Vibrance)\w+|Integral_(ApertureAspect|TiltX|TiltY))$/, pm],
    ];

    // ---- Gimmicks ----
    // on(g, states): was it switched on? A gimmick that is off changed nothing in the picture, whatever its dials say.
    const flag = name => g => at(g, name, 0) > 0.5;
    const GROUPS = [
        { id: 'vrclens', name: 'VRCLens', color: '#64B4FF', match: /^VRCL(?!_Custom)|^vrclens\./, on: (g, st) => { const c = st['vrclens.camera']; return c ? !(c.length === 1 && c[0] === 'off') : at(g, 'VRCLT_Enabled', 0) > 0.5; } },
        { id: 'vrclens-addons', name: 'VRCLens add-ons', color: '#86A2BD', match: /^VRCL_Custom\//, with: 'vrclens' },
        { id: 'virtuallens2', name: 'VirtualLens2', color: '#00C8B9', match: /^VirtualLens2 /, on: flag('VirtualLens2 Enable') },
        { id: 'integral', name: 'Integral', color: '#6BC670', match: /^Integral_/, on: flag('Integral_Enable') },
        { id: 'fisheye', name: 'FishEye camera', color: '#E1A01D', match: /^FishEye_/, on: flag('FishEye_Switcher') },
        { id: 'shadowfield', name: 'ShadowField', color: '#C494FA', match: /^ShF_/, on: flag('ShF_EnableLocal') },
        { id: 'ochikage', name: 'Ochikage', color: '#F383BB', match: /^Ochikage\/|^ochikage\./, on: flag('Ochikage/Enable') },
        { id: 'crafttone', name: 'CraftTone', color: '#FF857A', match: /^TETE_/, on: flag('TETE_SoftFocus_Enable') },
        { id: 'light', name: 'Light Limit Changer', color: '#EDCC48', match: /^LightLimitChanger\// },
        { id: 'breeze', name: 'VRCBreeze', color: '#00C8B9', match: /^VRCBreeze\// },
        { id: 'vrcpos', name: 'VRCPOS', color: '#F59145', match: /^VRCPOS\// },
        { id: 'cloak', name: 'Photo Cloak', color: '#86A2BD', match: /^PhotoCloak\// },
        { id: 'avatar', name: 'Outfit and avatar', color: '#F383BB', match: /^__MA\/AutoParam\/|^EyeHeightAsMeters$/ },
        { id: 'pose', name: 'Pose and movement', color: '#6BC670', match: /^(Go\/|APS_|VRCEmote$)/, quiet: true },
        { id: 'face', name: 'Face', color: '#F59145', match: /^(EM_|CN_|SYNC_(EM|CN)_|FT(On|Off|Effects)$|EyeDilationEnable|VisemesEnable|EyeTrackingActive|LipTrackingActive|FacialExpressionsDisabled)/, quiet: true },
        { id: 'voice', name: 'Voice', color: '#64B4FF', match: /^Voice(Constraint|Muffler)/, quiet: true },
        { id: 'other', name: 'Other', color: '#7491AE', match: /./, quiet: true },
    ];

    // Values that say nothing about the picture. They stay in the photo, are counted in the view, and are listed in the report.
    const HIDDEN = [
        [/^VRCL_Custom\/Preset/, 'a stored VRCLens preset'], [/^(VRCLFeatureToggle|VRCLT_DirectStream|VirtualLens2 Control|FishEye_Preset|CN_EMOTE_PRELOCK_ENABLE)$/, 'a button press; what it changed is shown instead'],
        [/^(VRCLInterrupt|VRCLInt_IsLocal|VF[ _\d]|SYNC_(?!EM_EMOTE$|CN_)|LightLimitChanger\/System\/|VirtualLens2 (Version|TouchOverride|ExistPin|LoadPin|StorePin|ExternalPose|Zoom M|Aperture M|Exposure Range|Resolution X|QuickSelfieTrigger)|CamGripHand|VRCBreeze\/Disable\/|VRCL_Custom\/DollySpeedActive|VoiceMuffler\/(Viseme|Voice)Copy|VoiceMuffler\/MuffleToggle|Integral_Lens|FishEye_(AutoData|OuterCheck|CenterCheak|FocusCheak|setPrsetIcon|HeadMove|RightHand|ScreenHand))/, 'inner workings'],
        [/^(VRCFaceBlend[HV]|VRCLFloat[XY]|VRCLDroneV|VRCL_Custom\/Dolly(Move|Scrub|Stop|ToPin|Play)|VRCL_Custom\/(DropNext|TeleNext|TelePin|ClearPins|CGReset)|VirtualLens2 [XY]$|Integral_Drone(Right|Left|$|Horizontal)|FishEye_Drone(Ctrl_|Mode|Horizontal|Vertical|_AimCenterReset|$)|FishEye_Reset|Go\/Puppet[XY])/, 'a stick or button, only alive while it is held'],
        [/^(ShF_(\w*Reset|ParamClear|EditAreaRadius)|VRCBreeze\/Reset|Ochikage\/SetShadowtDir|TETE_SoftFocus_(FocusEditing|Reset$)|APS_ControlMode|FT(On|Off)$|Integral_Pin\d_)/, 'a stick or button, only alive while it is held'],
        [/^(FT\/|v2\/|OGB\/|OSC|\/avatar\/|TCP\/|VRCFT|bHapticsOSC_|(sippoGrab|ShF_PBSize)_(Squish|Stretch|Angle|IsPosed|IsGrabbed)$)/, 'face tracking or another live signal'],
        // Only inside the avatar's animator: no menu can set them, and VRChat lists them all the same.
        [/^(CNST_TOUCH_EMOTE_LOCK_TRIGGER_[LR]|TrackingTypeProxy|VRModeProxy|FaceEmo_Hai_|_Driver_)/, 'inner workings'],
        [/^(Is(Local|AnimatorEnabled|OnFriendsList)|PreviewMode|Viseme|Voice|Gesture(Left|Right)(Weight)?|Angular[XYZY]|Velocity(X|Y|Z|Magnitude)|Upright|Grounded|Seated|AFK|TrackingType|VRMode|MuteSelf|InStation|User(Face|Eye)Tracking|Earmuffs|AvatarVersion|Scale(Modified|Factor|FactorInverse)|EyeHeightAsPercent)$/, "VRChat's own"],
    ];
    const hiddenWhy = name => (HIDDEN.find(([re]) => re.test(name)) || [])[1] || null;

    // Settings the avatar keeps without a value of their own, followed from the button presses.
    const STATES = {
        'vrclens.camera': ['Camera', { off: 'Off', paused: 'Paused', on: 'On' }], 'vrclens.mode': ['Picture', { normal: 'Normal', '3d-parallel': '3D, side by side', '3d-cross': '3D, cross-eyed', green: 'Green screen', blue: 'Blue screen' }],
        'vrclens.stabilizer': ['Stabilizer', { on: 'On', straight: 'On, kept level', off: 'Off' }], 'vrclens.placement': ['Camera position', { hand: 'In your hand', avatar: 'Fixed to the avatar', dropped: 'Dropped in the world', drone: 'Drone', 'hand-rotate': 'Turned by hand' }],
        'vrclens.pivot': ['Pivot', { off: 'Not placed', dropped: 'Dropped' }], 'vrclens.orientation': ['Orientation', { landscape: 'Landscape', portrait: 'Portrait' }], 'vrclens.selfie': ['Quick Selfie', { off: 'Off', near: 'Near', far: 'Far' }],
        'vrclens.mount': ['Camera mount', { hand: 'Hand', head: 'Head' }], 'vrclens.movie': ['Movie Mode', { on: 'On', off: 'Off' }], 'vrclens.model': ['Camera model', { shown: 'Shown', hidden: 'Hidden' }],
        'vrclens.monitor': ['Monitor', { off: 'Off', on: 'On' }], 'vrclens.vertical-lock': ['Vertical Lock', { off: 'Off', on: 'On' }], 'vrclens.tracking': ['Tracking', { off: 'Off', me: 'Yourself', pivot: 'Pivot' }],
        'ochikage.direction': ['Shadow direction', { default: 'As it was', set: 'Set by hand' }],
    };

    // An effect with its own switch does nothing while that is off: [settings it covers, its switch].
    const SWITCHES = [
        [/^VRCL_Custom\/FisheyeLens/, C + 'FisheyeLensEnable'], [/^VRCL_Custom\/CG/, C + 'CGEnable'], [/^VRCL_Custom\/SwirlyBokeh/, C + 'SwirlyBokehEnable'], [/^VRCL_Custom\/(CA|TransverseCA|AxialCA)/, C + 'CAEnable'],
        [/^VRCL_Custom\/DepthFog/, C + 'DepthFogEnable'], [/^VRCL_Custom\/FilmGrain/, C + 'FilmGrainEnable'], [/^VRCL_Custom\/Pixel/, C + 'PixelEnable'], [/^VRCL_Custom\/Tilt/, C + 'TiltShiftEnable'],
        [/^VRCL_Custom\/Vignette/, C + 'VignetteEnable'], [/^VRCL_Custom\/ZoomBlur/, C + 'ZoomBlurEnable'], [/^VRCL_Custom\/GhostLens/, C + 'GhostLensEnable'], [/^VRCL_Custom\/ManualFocusAssist/, C + 'ManualFocusAssistEnabled'],
        [/^VRCL_Custom\/SmoothDoFEdges/, C + 'SmoothDoFEdgesEnable'], [/^VRCL_Custom\/Dolly/, C + 'DollyPlay'], [/^TETE_SoftFocus_Flare/, T + 'FlareOn'], [/^TETE_SoftFocus_(Focus(?!Offset|Radial|Chromatic)|BlurOutsideOnly)/, T + 'FocusOn'],
        [/^FishEye_(Aperture|FocusLength|Dof)/, 'FishEye_DofON'],
    ];
    // Dials that do nothing while the amount they belong to is at zero.
    const AMOUNTS = [
        [/^ShF_FxGrain(?!Amount)/, 'ShF_FxGrainAmount'], [/^ShF_FxLutSelect$/, 'ShF_FxLutAmount'], [/^ShF_FxHFogHeight$/, 'ShF_FxHFog'], [/^ShF_FxTiltFocus$/, 'ShF_FxTilt'], [/^ShF_Wx(?!Type)/, g => at(g, 'ShF_WxTypeSel', 0) || at(g, 'ShF_WxType', 0)],
        [/^TETE_SoftFocus_GrainSize$/, T + 'GrainAmount'], [/^TETE_SoftFocus_LightLeakShape$/, T + 'LightLeakAmount'], [/^TETE_SoftFocus_GhostOpacity$/, T + 'GhostAmount'],
        [/^Integral_CrossFilter_(?!Weight)/, 'Integral_CrossFilter_Weight'],
    ];

    // One press that turns several settings off at once is one line, for as long as all of them are still off.
    const CLEARED = [
        { group: 'shadowfield', names: ['ShF_Shadow', 'ShF_VolumeFogIntensity', 'ShF_VolumeShadow', 'ShF_Mono', 'ShF_Vignette'], label: 'Cleared', text: 'Shadow, fog, monochrome and vignette off' },
    ];

    const raw = v => v === true ? 1 : v === false ? 0 : v;
    const tidy = name => name.replace(/^__MA\/AutoParam\//, '').replace(/\$[0-9a-f]+$/, '').replace(/^[A-Za-z]+\d?[ _]Custom\//, '').replace(/^(VRCL(Int|S|T)?_?|VRCL_Custom\/|ShF_|TETE_SoftFocus_|Integral_|FishEye_|VirtualLens2 |VRCPOS\/|VRCBreeze\/|Ochikage\/|PhotoCloak\/|Go\/|APS_|EM_|CN_)/, '')
        .replace(/[_/]+/g, ' ').replace(/([a-z\d])([A-Z])/g, '$1 $2').trim() || name;
    // VRChat reports a space in a name as an underscore, so "VirtualLens2 Zoom" arrives as "VirtualLens2_Zoom".
    let aliases = null, aliasesOf = null;
    const canon = name => {
        const params = catalog().params;
        if (aliasesOf !== params) { aliasesOf = params; aliases = new Map(Object.keys(params).filter(n => n.includes(' ')).map(n => [n.replace(/ /g, '_'), n])); }
        return aliases.get(name) || (name.startsWith('VirtualLens2_') ? name.replace(/_/g, ' ') : name);
    };
    const canonAll = values => Object.fromEntries(Object.entries(values || {}).map(([k, v]) => [canon(k), v]));
    const groupOf = name => GROUPS.find(g => g.match.test(name)).id;
    const same = (a, b) => typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 0.0015 : a === b;

    function unitOf(name) {
        return UNITS[name] || (FAMILIES.find(([re]) => re.test(name)) || [])[1] || null;
    }

    /** One value as { text, note, swatch }. */
    function format(name, value, get, known) {
        const info = catalog().params[name] || {}, v = raw(value);
        if (typeof v !== 'number') return { text: String(value) };
        const unit = unitOf(name);
        if (unit && (typeof value !== 'boolean')) {
            const out = unit(v, get, known || {});
            if (out !== undefined && out !== null) return typeof out === 'object' ? out : { text: out };
        }
        if (info.choices && info.choices[v] !== undefined) return { text: info.choices[v] };
        if (typeof value === 'boolean' || info.kind === 'switch') return { text: v > 0.5 ? 'On' : 'Off' };
        if (info.kind === 'int' || (!info.kind && Number.isInteger(v) && Math.abs(v) > 1)) return { text: info.choices && v === 0 ? 'None' : String(v) };
        return { text: v >= -1 && v <= 1 ? pct(v) : num(v, 2) };
    }

    /** The photo's entry as groups of rows, ready to draw. Nothing is dropped quietly: `hidden` counts what isn't listed. */
    function view(data) {
        const values = canonAll(data.values), states = {}, known = { ...data.known, defaults: canonAll((data.known || {}).defaults) }, params = catalog().params;
        for (const [k, v] of Object.entries(data.states || {})) states[k] = Array.isArray(v) ? v : [v];
        const get = name => values[name] === undefined ? undefined : raw(values[name]);
        const defaultOf = name => params[name] && params[name].def !== undefined ? params[name].def : (known.defaults || {})[name];
        const groups = GROUPS.map(g => ({ id: g.id, name: g.name, color: g.color, quiet: !!g.quiet, on: true, changed: [], same: [], idle: [], unsure: [] }));
        const byId = Object.fromEntries(groups.map(g => [g.id, g])), seen = new Set(), hidden = {};
        const groupFor = name => { const i = GROUPS.findIndex(g => g.match.test(name)); seen.add(GROUPS[i].id); return groups[i]; };

        for (const [id, options] of Object.entries(states)) {
            const [label, names] = STATES[id] || [tidy(id), {}], first = Object.keys(names)[0];
            const text = options.map(o => names[o] || o), sure = options.length === 1;
            const row = { name: id, label, section: '', text: sure ? text[0] : `Unknown (${text.join(' or ')})`, def: names[first] || '', followed: true, unsure: !sure };
            (sure && options[0] === (id === 'vrclens.movie' ? 'off' : first) ? groupFor(id).same : groupFor(id).changed).push(row);
        }
        for (const [name, value] of Object.entries(values)) {
            const why = hiddenWhy(name);
            if (why) { hidden[why] = (hidden[why] || 0) + 1; continue; }
            const info = params[name] || {}, def = defaultOf(name), shown = format(name, value, get, known), group = groupFor(name);
            const row = { name, label: info.label || tidy(name), section: info.section || '', text: shown.text, note: shown.note || '', swatch: shown.swatch || '', order: info.order ?? 1e6 };
            if (def !== undefined) {
                const base = format(name, typeof value === 'boolean' ? raw(def) > 0.5 : raw(def), n => n === name ? raw(def) : get(n), known);
                row.def = base.text;
            }
            const gate = SWITCHES.find(([re, by]) => re.test(name) && by !== name), amount = AMOUNTS.find(([re]) => re.test(name)), power = amount && (typeof amount[1] === 'function' ? amount[1](get) : get(amount[1]));
            const isSame = def !== undefined && same(raw(value), raw(def));
            if (isSame) group.same.push(row);
            else if ((gate && get(gate[1]) !== undefined && get(gate[1]) <= 0.5) || (power !== undefined && power <= 0.0005)) group.idle.push(row);
            else { row.noDefault = def === undefined; group.changed.push(row); }
        }
        for (const c of CLEARED) {
            const g = byId[c.group], rows = g.changed.filter(r => c.names.includes(r.name));
            if (rows.length !== c.names.length || !c.names.every(n => same(get(n), 0))) continue;
            g.changed = g.changed.filter(r => !rows.includes(r));
            g.changed.push({ name: c.names.join('\n'), label: c.label, section: '', text: c.text, note: '', swatch: '', order: Math.min(...rows.map(r => r.order)) });
        }
        GROUPS.forEach((g, i) => {
            const by = g.with ? GROUPS.find(x => x.id === g.with) : g;
            groups[i].on = by.on ? !!by.on(get, states) : groups[i].changed.length > 0;
            // Without a known default nothing can be called changed or untouched, so outfits show what is on and other values get a fold of their own.
            const loose = groups[i].changed.filter(r => r.noDefault);
            if (loose.length) {
                const keep = r => !r.noDefault || (g.id === 'avatar' && r.text !== 'Off');
                groups[i].unsure.push(...groups[i].changed.filter(r => !keep(r)));
                groups[i].changed = groups[i].changed.filter(keep);
                if (!by.on) groups[i].on = groups[i].changed.length > 0;
            }
            // In the order of the menu, but each part of it in one piece, and what belongs to no part first.
            for (const list of ['changed', 'same', 'idle', 'unsure']) {
                const rows = groups[i][list], first = {};
                for (const r of rows) first[r.section] = r.section ? Math.min(first[r.section] ?? Infinity, r.order ?? -1) : -2;
                rows.sort((a, b) => first[a.section] - first[b.section] || (a.section < b.section ? -1 : a.section > b.section ? 1 : 0) || (a.order ?? -1) - (b.order ?? -1));
            }
        });
        const present = groups.filter(g => seen.has(g.id));
        const using = present.filter(g => g.on && !g.quiet);
        // VRChat's list can't hold both a value and others below its name (Go/Dash and Go/Dash/Right/FistWeight). Either side may be the one left out, and that is no failure.
        const names = Object.keys(values), crowded = n => names.some(x => x.startsWith(n + '/') || n.startsWith(x + '/')), called = n => (params[n] || {}).label ? `${GROUPS.find(g => g.match.test(n)).name}: ${[params[n].section, params[n].label].filter(Boolean).join(' · ')}` : tidy(n);
        const absent = (known.missing || []).map(canon).filter(n => values[n] === undefined);
        return { avatar: data.avatar || {}, taken: data.taken || '', read: data.read || 'none', missing: absent.filter(n => !crowded(n)).map(called), unlisted: absent.filter(crowded).map(called), used: using.map(g => ({ id: g.id, name: g.name, color: g.color })), groups: using.concat(present.filter(g => g.on && g.quiet), present.filter(g => !g.on)), hidden };
    }

    // ---- Drawing ----
    const escText = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    /** The whole panel as HTML. `t(key, fallback)` translates the frame; setting names stay as they are in the avatar's menu. */
    function render(data, options = {}) {
        const t = options.t || ((key, fallback) => fallback), fill = (text, v) => text.replace(/\{(\w+)\}/g, (_, k) => v[k]);
        const v = view(data), e = escText;
        if (v.read === 'none') return `<div class="ps-panel"><p class="ps-note">${e(t('hub.photo_settings.none', 'VRChat sent no settings for this photo. Is OSC turned on in VRChat?'))}</p></div>`;
        const row = (r, showDefault) => `<div class="ps-row" title="${e(r.name)}"><span class="ps-label">${e(r.label)}</span><span class="ps-value${r.unsure ? ' ps-unsure' : ''}">${r.swatch ? `<i class="ps-swatch" style="background:${e(r.swatch)}"></i>` : ''}${e(r.text)}`
            + `${r.note ? `<small>${e(r.note)}</small>` : ''}${showDefault && r.def && r.def !== r.text ? `<small>${e(fill(t('hub.photo_settings.default', 'default {value}'), { value: r.def }))}</small>` : ''}</span></div>`;
        const rows = (list, showDefault) => {
            let section = null, html = '';
            for (const r of list) { if (r.section !== section) { section = r.section; if (section) html += `<div class="ps-section">${e(section)}</div>`; } html += row(r, showDefault); }
            return html;
        };
        const fold = (label, list, showDefault) => list.length ? `<details class="ps-fold"><summary>${e(fill(label, { count: list.length }))}</summary>${rows(list, showDefault)}</details>` : '';
        const card = g => `<section class="ps-group${g.on ? '' : ' ps-off'}" style="--ps:${g.color}"><header><i></i><b>${e(g.name)}</b><span>${e(g.on ? fill(t('hub.photo_settings.changed', '{count} changed'), { count: g.changed.length }) : t('hub.photo_settings.off', 'off'))}</span></header>`
            + (g.on ? rows(g.changed, true) : fold(t('hub.photo_settings.set_not_used', '{count} set, but not used'), g.changed, true))
            + (g.on ? fold(t('hub.photo_settings.set_not_used', '{count} set, but not used'), g.idle, true) : '')
            + fold(t('hub.photo_settings.at_default', '{count} at default'), g.on ? g.same : g.same.concat(g.idle), false)
            + fold(t('hub.photo_settings.no_default', '{count} with no known default'), g.unsure, false) + '</section>';
        const off = v.groups.filter(g => !g.on), on = v.groups.filter(g => g.on), count = Object.values(v.hidden).reduce((a, b) => a + b, 0);
        return `<div class="ps-panel">`
            + (v.read === 'partial' ? `<p class="ps-note">${e(t('hub.photo_settings.partial', 'HapsHub only heard part of the settings, so some may be missing.'))}</p>` : '')
            + (v.missing.length ? `<p class="ps-note ps-warn" title="${e(v.missing.join('\n'))}">${e(fill(t('hub.photo_settings.missing', "VRChat did not send some of this avatar's settings ({count}): {names}"), { count: v.missing.length, names: v.missing.slice(0, 3).join(', ') + (v.missing.length > 3 ? '…' : '') }))}</p>` : '')
            + `<div class="ps-used">${v.used.map(g => `<span style="--ps:${g.color}">${e(g.name)}</span>`).join('') || `<em>${e(t('hub.photo_settings.nothing_used', 'No gimmicks were on'))}</em>`}</div>`
            + on.map(card).join('')
            + (off.length ? `<details class="ps-fold ps-unused"><summary>${e(fill(t('hub.photo_settings.unused', 'Not used: {names}'), { names: off.map(g => g.name).join(', ') }))}</summary>${off.map(card).join('')}</details>` : '')
            + (v.unlisted.length ? `<p class="ps-note">${e(fill(t('hub.photo_settings.unlisted', 'Not known, because VRChat cannot list it: {names}'), { names: v.unlisted.join(', ') }))}</p>` : '')
            + (count ? `<p class="ps-note">${e(fill(t('hub.photo_settings.hidden', '{count} technical values are kept in the photo but not listed.'), { count }))}</p>` : '')
            + `</div>`;
    }

    const api = { view, render, format, unitOf, hiddenWhy, groupOf, canon, tidy, curve, CURVES, GROUPS, STATES, UNITS, SWITCHES, AMOUNTS, CLEARED };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    root.PhotoSettings = api;
})(typeof window !== 'undefined' ? window : globalThis);
