// Camera hunt: find the hidden symbol by aiming (compass + gyro) and zooming.
// Hot/cold = Taptic Engine pulses that get faster & stronger as you close in.
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, PanResponder, useWindowDimensions } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Location from 'expo-location';
import { DeviceMotion } from 'expo-sensors';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, F } from './theme';
import { PROVIDERS, RAR, angDiff, bearing, dist, clamp, lerp, cardinal, toDeg } from './core';

const FOV = 62; // horizontal field of view at 1× (degrees)

export default function Hunt({ zone, getPos, onExit, onFound, onReport }) {
  const { width: W, height: Hh } = useWindowDimensions();
  const ins = useSafeAreaInsets();
  const [perm, requestPerm] = useCameraPermissions();
  const [f, setF] = useState({ heat: 0, x: -999, y: -999, vis: 0, lock: 0, hint: 'Sweep around slowly', heading: 0, zoom: 1 });
  const [hintText, setHintText] = useState(null);
  const [canHint, setCanHint] = useState(false);
  const [sensor, setSensor] = useState(true);
  const st = useRef({ heading: Math.random() * 360, pitch: 0, zoom: 1, lock: 0, lastPulse: 0, done: false, gotHeading: false, gotPitch: false, pinch: null, last: null });
  const p = PROVIDERS[zone.provider], r = RAR[zone.rarity];

  const targetBearing = () => {
    const pos = getPos();
    return pos && dist(pos, zone.exact) > 8 ? bearing(pos, zone.exact) : zone.fallbackBearing;
  };

  // sensors
  useEffect(() => {
    let headSub, motionSub, alive = true;
    (async () => {
      if (!perm?.granted) await requestPerm();
      try {
        headSub = await Location.watchHeadingAsync(h => {
          const v = h.trueHeading >= 0 ? h.trueHeading : h.magHeading;
          const s = st.current;
          if (!s.gotHeading) { s.heading = v; s.gotHeading = true; }
          else s.heading = (s.heading + angDiff(v, s.heading) * 0.35 + 360) % 360;
        });
      } catch {}
      try {
        if (await DeviceMotion.isAvailableAsync()) {
          await DeviceMotion.requestPermissionsAsync?.();
          DeviceMotion.setUpdateInterval(33);
          motionSub = DeviceMotion.addListener(e => {
            if (!e.rotation) return;
            const s = st.current, pit = toDeg(e.rotation.beta) - 90; // upright phone → 0°
            s.pitch = s.gotPitch ? lerp(s.pitch, clamp(pit, -80, 80), 0.3) : pit; s.gotPitch = true;
          });
        }
      } catch {}
      setTimeout(() => { if (alive && !st.current.gotHeading) setSensor(false); }, 1500);
    })();
    const t = setTimeout(() => setCanHint(true), 15000);
    return () => { alive = false; headSub?.remove?.(); motionSub?.remove?.(); clearTimeout(t); };
  }, []);

  // game loop
  useEffect(() => {
    let raf, lastT = Date.now();
    const loop = () => {
      const now = Date.now(), dt = Math.min(64, now - lastT); lastT = now;
      const s = st.current;
      const fovH = FOV / s.zoom, fovV = fovH * Hh / W;
      const dh = angDiff(targetBearing(), s.heading), dv = zone.elev - s.pitch;
      const err = Math.hypot(dh, dv);
      const x = W / 2 + (dh / fovH) * W, y = Hh / 2 - (dv / fovV) * Hh;
      const vis = clamp((s.zoom - 1.8) / 2.5, 0, 1) * clamp(1 - err / (fovH * 0.8), 0, 1);
      const aim = clamp(1 - err / 75, 0, 1) ** 1.6;
      const heat = aim * (0.55 + 0.45 * clamp((s.zoom - 1) / 4, 0, 1) * clamp(1 - err / 20, 0, 1));
      const centered = err < Math.max(1.6, fovH * 0.13), zoomed = s.zoom >= 3.5;
      s.lock = centered && zoomed ? s.lock + dt / 1300 : Math.max(0, s.lock - dt / 500);

      if (heat > 0.12 && now - s.lastPulse > lerp(1300, 110, heat)) {
        s.lastPulse = now;
        Haptics.impactAsync(heat > 0.7 ? Haptics.ImpactFeedbackStyle.Heavy : heat > 0.4 ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light);
      }
      let hint = 'Cold. Sweep around slowly.';
      if (s.lock > 0.05) hint = 'Hold steady…';
      else if (centered && !zoomed) hint = 'Right there. Zoom in to confirm.';
      else if (heat > 0.7) hint = 'Burning hot! Zoom in.';
      else if (heat > 0.4) hint = 'Hot. Keep turning this way.';
      else if (heat > 0.15) hint = 'Warmer…';
      const pos = getPos();
      if (pos && dist(pos, zone.center) > zone.radius * 1.6) hint = 'You left the zone. Head back.';

      setF({ heat, x, y, vis, lock: clamp(s.lock, 0, 1), hint, heading: s.heading, zoom: s.zoom });
      if (s.lock >= 1 && !s.done) {
        s.done = true;
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        onFound({ sensor: s.gotHeading });
        return;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [W, Hh]);

  const setZoom = z => { st.current.zoom = clamp(z, 1, 8); };
  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: () => { st.current.last = null; st.current.pinch = null; },
    onPanResponderMove: (e, g) => {
      const s = st.current, t = e.nativeEvent.touches;
      if (t.length >= 2) {
        const d = Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY);
        if (!s.pinch) s.pinch = { d, z: s.zoom }; else setZoom(s.pinch.z * d / s.pinch.d);
        return;
      }
      if (s.gotHeading) return; // real compass drives aiming
      const last = s.last || { dx: 0, dy: 0 }, k = 0.18 / s.zoom;
      s.heading = (s.heading - (g.dx - last.dx) * k + 360) % 360;
      if (!s.gotPitch) s.pitch = clamp(s.pitch + (g.dy - last.dy) * k, -60, 60);
      s.last = { dx: g.dx, dy: g.dy };
    },
    onPanResponderRelease: () => { st.current.pinch = null; st.current.last = null; },
  })).current;

  const heatCol = f.heat < 0.35 ? '59,130,246' : f.heat < 0.7 ? '255,138,0' : '255,77,46';
  const tape = [];
  for (let d = -60; d <= 60; d += 15) {
    const a = Math.round((f.heading + d) / 15) * 15, n = ((a % 360) + 360) % 360;
    tape.push({ off: angDiff(a, f.heading) * 3, lab: n % 45 === 0 ? cardinal(n) : String(n), c: n % 90 === 0 });
  }

  return (
    <View style={s.root} {...pan.panHandlers}>
      {perm?.granted ? (
        <CameraView style={[StyleSheet.absoluteFill, { transform: [{ scale: f.zoom }] }]} facing="back" />
      ) : (
        <LinearGradient colors={['#0B3D44', '#2C6E73', '#121416']} locations={[0, 0.5, 0.5]} style={StyleSheet.absoluteFill} />
      )}
      {/* hidden symbol */}
      <View pointerEvents="none" style={[s.sym, { opacity: f.vis, transform: [{ translateX: f.x - 35 }, { translateY: f.y - 35 }, { scale: 0.55 + f.zoom * 0.12 }] }]}>
        <View style={[s.symRing, { borderColor: p.color, shadowColor: p.color }]} />
        <View style={[s.symCore, { backgroundColor: p.color, shadowColor: p.color }]}><Text style={s.symG}>{p.glyph}</Text></View>
      </View>
      {/* heat vignette */}
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderWidth: 30 + f.heat * 40, borderColor: `rgba(${heatCol},${(0.08 + f.heat * 0.35).toFixed(2)})` }]} />

      <View style={[s.top, { top: ins.top + 8 }]}>
        <Pressable style={s.ib} onPress={onExit}><Text style={s.ibT}>✕</Text></Pressable>
        <View style={s.compass}>
          {tape.map((t, k) => <Text key={k} style={[s.tape, { left: '50%', transform: [{ translateX: t.off - 14 }] }, t.c && { color: C.acc }]}>{t.lab}</Text>)}
          <View style={s.caret} />
        </View>
      </View>
      <Text style={[s.meta, { top: ins.top + 62 }]} numberOfLines={2}>{r.label.toUpperCase()} · {p.name.toUpperCase()} · hidden {zone.spot.text}</Text>

      <View style={s.heat}><LinearGradient colors={[C.hot, '#FF8A00', '#A855F7', C.cold]} style={[s.heatFill, { height: `${(f.heat * 100).toFixed(0)}%` }]} /></View>
      <View style={s.heatLabels}><Text style={s.hl}>HOT</Text><Text style={s.hl}>COLD</Text></View>

      <View pointerEvents="none" style={s.reticle}>
        <View style={s.retRing} />
        <View style={[s.retLock, { borderColor: C.acc, opacity: f.lock > 0 ? 1 : 0, transform: [{ scale: 1.15 - f.lock * 0.15 }] }]} />
        <Text style={s.lockPct}>{f.lock > 0.02 ? `${Math.round(f.lock * 100)}%` : ''}</Text>
      </View>
      <View style={s.hintWrap}><Text style={s.hint}>{f.hint}</Text></View>
      {!sensor && <View style={[s.hintWrap, { top: '64%' }]}><Text style={[s.hint, { fontSize: 12 }]}>No compass here. Drag to look, pinch to zoom.</Text></View>}

      <View style={[s.bottom, { bottom: ins.bottom + 16 }]}>
        <Pressable disabled={!canHint} style={[s.chip, !canHint && { opacity: 0.4 }]} onPress={() => setHintText(`${cardinal(targetBearing())} · ${zone.elev > 8 ? 'look up' : zone.elev < -4 ? 'look down' : 'eye level'}`)}>
          <Text style={s.chipT}>{hintText || 'Hint'}</Text>
        </Pressable>
        <View style={s.zoomer}>
          <Pressable style={s.zb} onPress={() => setZoom(st.current.zoom / 1.4)}><Text style={s.zbT}>−</Text></Pressable>
          <Text style={s.zl}>{f.zoom.toFixed(1)}×</Text>
          <Pressable style={s.zb} onPress={() => setZoom(st.current.zoom * 1.4)}><Text style={s.zbT}>+</Text></Pressable>
        </View>
        <Pressable style={s.chip} onPress={onReport}><Text style={s.chipT}>⚑ Report</Text></Pressable>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  root: { ...StyleSheet.absoluteFillObject, backgroundColor: '#000', zIndex: 50, overflow: 'hidden' },
  sym: { position: 'absolute', left: 0, top: 0, width: 70, height: 70 },
  symRing: { position: 'absolute', inset: 0, borderRadius: 35, borderWidth: 2, borderStyle: 'dashed', shadowOpacity: 1, shadowRadius: 14 },
  symCore: { position: 'absolute', left: 14, top: 14, right: 14, bottom: 14, borderRadius: 30, alignItems: 'center', justifyContent: 'center', shadowOpacity: 1, shadowRadius: 18 },
  symG: { fontSize: 22, fontFamily: F.d8, color: '#111' },
  top: { position: 'absolute', left: 12, right: 12, flexDirection: 'row', gap: 10, alignItems: 'center' },
  ib: { width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.15)' },
  ibT: { color: '#fff', fontSize: 18 },
  compass: { flex: 1, height: 34, borderRadius: 10, backgroundColor: 'rgba(0,0,0,0.55)', overflow: 'hidden', borderWidth: 1, borderColor: 'rgba(255,255,255,0.15)' },
  tape: { position: 'absolute', top: 9, width: 28, textAlign: 'center', color: '#ddd', fontFamily: F.m7, fontSize: 11 },
  caret: { position: 'absolute', left: '50%', top: 0, bottom: 0, width: 2, marginLeft: -1, backgroundColor: C.acc },
  meta: { position: 'absolute', left: 16, right: 16, textAlign: 'center', color: 'rgba(255,255,255,0.8)', fontFamily: F.m5, fontSize: 11, textShadowColor: '#000', textShadowRadius: 3 },
  heat: { position: 'absolute', left: 14, top: '30%', height: '36%', width: 10, borderRadius: 5, backgroundColor: 'rgba(255,255,255,0.12)', overflow: 'hidden', justifyContent: 'flex-end' },
  heatFill: { width: '100%' },
  heatLabels: { position: 'absolute', left: 30, top: '30%', height: '36%', justifyContent: 'space-between' },
  hl: { color: 'rgba(255,255,255,0.6)', fontFamily: F.m7, fontSize: 9 },
  reticle: { position: 'absolute', left: '50%', top: '50%', width: 96, height: 96, marginLeft: -48, marginTop: -48, alignItems: 'center', justifyContent: 'center' },
  retRing: { position: 'absolute', width: 80, height: 80, borderRadius: 40, borderWidth: 1.5, borderStyle: 'dashed', borderColor: 'rgba(255,255,255,0.5)' },
  retLock: { position: 'absolute', width: 80, height: 80, borderRadius: 40, borderWidth: 5 },
  lockPct: { color: C.acc, fontFamily: F.m7, fontSize: 13 },
  hintWrap: { position: 'absolute', top: '58%', left: 0, right: 0, alignItems: 'center' },
  hint: { color: '#fff', fontFamily: F.d8, fontSize: 15, backgroundColor: 'rgba(0,0,0,0.6)', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, overflow: 'hidden' },
  bottom: { position: 'absolute', left: 12, right: 12, flexDirection: 'row', alignItems: 'center', gap: 10 },
  chip: { backgroundColor: 'rgba(0,0,0,0.6)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)', borderRadius: 999, paddingVertical: 11, paddingHorizontal: 14 },
  chipT: { color: '#fff', fontFamily: F.d8, fontSize: 13 },
  zoomer: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: 'rgba(0,0,0,0.6)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)', borderRadius: 999, padding: 4 },
  zb: { width: 38, height: 38, borderRadius: 19, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  zbT: { color: '#fff', fontSize: 22, fontFamily: F.d8, marginTop: -2 },
  zl: { color: '#fff', fontFamily: F.m7, fontSize: 14 },
});
