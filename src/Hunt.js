// Camera hunt (Expo Go, no native AR):
//   1. scan around for a small glowing dot (aim = compass + gyro, zoom = pinch / buttons)
//   2. dot on screen -> slow vibration; centred -> a bit faster
//   3. hold it in the centre -> the bunny is "placed" on that spot (medium vibration)
//   4. tap the bunny -> it hops, strong vibration, reward card
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, PanResponder, useWindowDimensions, AppState, Linking, Animated, Image, Platform } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Location from 'expo-location';
import { DeviceMotion } from 'expo-sensors';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, F } from './theme';
import { PROVIDERS, RAR, angDiff, bearing, dist, clamp, lerp, cardinal, toDeg } from './core';
import { HapticsManager } from './haptics';
import { IconClose, IconPlus, IconMinus, IconFlag } from './icons';

const FOV = 62;          // horizontal field of view at 1x (degrees)
const BUNNY = require('../assets/bunny.png');

export default function Hunt({ zone, getPos, onExit, onFound, onReport, footage = null }) {
  const { width: W, height: Hh } = useWindowDimensions();
  const ins = useSafeAreaInsets();
  const [perm, requestPerm] = useCameraPermissions();
  const [active, setActive] = useState(AppState.currentState === 'active');
  const [phase, setPhase] = useState('search'); // search | placed | done
  const [f, setF] = useState({ x: -999, y: -999, onScreen: false, lock: 0, hint: 'Point your phone down at the street', heading: 0, zoom: 1, weak: false });
  const [hintText, setHintText] = useState(null);
  const [canHint, setCanHint] = useState(false);
  const [sensor, setSensor] = useState(true);
  const st = useRef({ heading: Math.random() * 360, pitch: 0, zoom: 1, lock: 0, lastPulse: 0, gotHeading: false, gotPitch: false, pinch: null, last: null, acc: null, phase: 'search' }).current;
  const cam = useRef(null);
  const [sent, setSent] = useState(0);
  const [upErr, setUpErr] = useState(false);
  const pop = useRef(new Animated.Value(0)).current;
  const hop = useRef(new Animated.Value(0)).current;
  const p = PROVIDERS[zone.provider], r = RAR[zone.rarity];

  const streetElev = -18 - (zone.fallbackBearing % 10);
  const targetBearing = () => {
    const pos = getPos();
    return pos && dist(pos, zone.exact) > 8 ? bearing(pos, zone.exact) : zone.fallbackBearing;
  };

  // app lifecycle: release the camera in background, resume on foreground
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => setActive(s === 'active'));
    return () => sub.remove();
  }, []);

  // camera permission: ask once if we can
  useEffect(() => { if (perm && !perm.granted && perm.canAskAgain) requestPerm(); }, [perm?.status]);

  // sensors (paused when backgrounded)
  useEffect(() => {
    if (!active) return;
    let headSub, motionSub, alive = true;
    (async () => {
      try {
        headSub = await Location.watchHeadingAsync(h => {
          const v = h.trueHeading >= 0 ? h.trueHeading : h.magHeading;
          st.acc = h.accuracy;
          if (!st.gotHeading) { st.heading = v; st.gotHeading = true; }
          else st.heading = (st.heading + angDiff(v, st.heading) * 0.35 + 360) % 360;
        });
      } catch {}
      try {
        if (await DeviceMotion.isAvailableAsync()) {
          await DeviceMotion.requestPermissionsAsync?.();
          DeviceMotion.setUpdateInterval(33);
          motionSub = DeviceMotion.addListener(e => {
            if (!e.rotation) return;
            const pit = toDeg(e.rotation.beta) - 90; // phone upright = 0 deg
            st.pitch = st.gotPitch ? lerp(st.pitch, clamp(pit, -80, 80), 0.3) : pit; st.gotPitch = true;
          });
        }
      } catch {}
      setTimeout(() => { if (alive && !st.gotHeading) setSensor(false); }, 1500);
    })();
    const t = setTimeout(() => setCanHint(true), 15000);
    return () => { alive = false; headSub?.remove?.(); motionSub?.remove?.(); clearTimeout(t); };
  }, [active]);

  // street footage: one silent frame every 2 s -> laptop server (only when the user turned it on)
  useEffect(() => {
    if (!footage || !active || !perm?.granted) return;
    let busy = false;
    const iv = setInterval(async () => {
      if (busy || !cam.current) return;
      const pos = getPos();
      if (!pos) return;
      busy = true;
      try {
        const pic = await cam.current.takePictureAsync({ quality: 0.45, shutterSound: false });
        const fd = new FormData();
        fd.append('file', { uri: pic.uri, name: 'frame.jpg', type: 'image/jpeg' });
        fd.append('meta', JSON.stringify({
          device_id: footage.deviceId, session_id: footage.sessionId, ts: Date.now(),
          lat: pos.latitude, lng: pos.longitude, acc: footage.getAcc?.() ?? null,
          heading: Math.round(st.heading * 10) / 10, pitch: Math.round(st.pitch * 10) / 10, zone_id: zone.id,
        }));
        const r = await fetch(footage.url.replace(/\/$/, '') + '/v1/frames', { method: 'POST', body: fd });
        if (r.ok) { setSent(n => n + 1); setUpErr(false); } else setUpErr(true);
      } catch { setUpErr(true); }
      finally { busy = false; }
    }, 2000);
    return () => clearInterval(iv);
  }, [footage?.url, footage?.sessionId, active, perm?.granted]);

  // frame loop
  useEffect(() => {
    if (!active) return;
    let raf, lastT = Date.now();
    const loop = () => {
      const now = Date.now(), dt = Math.min(64, now - lastT); lastT = now;
      const fovH = FOV / st.zoom, fovV = fovH * Hh / W;
      const dh = angDiff(targetBearing(), st.heading), dv = streetElev - st.pitch;
      const err = Math.hypot(dh, dv);
      const catchErr = Math.hypot(dh, dv * 0.45); // tilt matters less than direction
      const x = W / 2 + (dh / fovH) * W, y = Hh / 2 - (dv / fovV) * Hh;
      const onScreen = x > 0 && x < W && y > 0 && y < Hh;
      const centered = catchErr < Math.max(5, fovH * 0.14); // inside the centre ring

      if (st.phase === 'search') {
        st.lock = centered ? st.lock + dt / 900 : Math.max(0, st.lock - dt / 1200);
        // slow pulse while the dot is visible, a little faster when centred
        if (onScreen && now - st.lastPulse > (centered ? 650 : 1400)) { st.lastPulse = now; HapticsManager.dotPulse(centered ? 1 : 0.2); }
        if (st.lock >= 1) {
          st.phase = 'placed'; setPhase('placed');
          HapticsManager.objectPlaced();
          Animated.spring(pop, { toValue: 1, friction: 5, useNativeDriver: true }).start();
        }
      }
      // weak tracking: compass accuracy unknown/poor (iOS: degrees, Android: 0-3 level)
      const weak = st.gotHeading && st.acc != null && (Platform.OS === 'ios' ? (st.acc < 0 || st.acc > 25) : st.acc <= 1);
      let hint = 'Point your phone down at the street and turn slowly';
      if (st.phase === 'placed') hint = 'Tap the bunny';
      else if (st.lock > 0.05) hint = 'Hold steady...';
      else if (onScreen) hint = 'There it is. Put the dot inside the circle.';
      else if (st.gotPitch && st.pitch > -8) hint = 'Tilt your phone down, toward the street';
      const pos = getPos();
      if (pos && dist(pos, zone.center) > zone.radius + 10) hint = 'You are leaving the zone';
      const vis = clamp(1.15 - Math.hypot(x - W / 2, y - Hh / 2) / (W * 0.55), 0.12, 1);
      setF({ x, y, vis, onScreen, lock: clamp(st.lock, 0, 1), hint, heading: st.heading, zoom: st.zoom, weak });
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [W, Hh, active]);

  const tapBunny = () => {
    if (st.phase !== 'placed') return;
    st.phase = 'done'; setPhase('done');
    HapticsManager.objectInteract();
    Animated.sequence([
      Animated.timing(hop, { toValue: 1, duration: 220, useNativeDriver: true }),
      Animated.timing(hop, { toValue: 0, duration: 220, useNativeDriver: true }),
      Animated.timing(hop, { toValue: 1, duration: 200, useNativeDriver: true }),
      Animated.timing(hop, { toValue: 0, duration: 200, useNativeDriver: true }),
    ]).start(() => onFound({ sensor: st.gotHeading }));
  };

  const setZoom = z => { st.zoom = clamp(z, 1, 6); };
  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: () => { st.last = null; st.pinch = null; },
    onPanResponderMove: (e, g) => {
      const t = e.nativeEvent.touches;
      if (t.length >= 2) {
        const d = Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY);
        if (!st.pinch) st.pinch = { d, z: st.zoom }; else setZoom(st.pinch.z * d / st.pinch.d);
        return;
      }
      if (st.gotHeading) return; // real compass aims
      const last = st.last || { dx: 0, dy: 0 }, k = 0.18 / st.zoom;
      st.heading = (st.heading - (g.dx - last.dx) * k + 360) % 360;
      if (!st.gotPitch) st.pitch = clamp(st.pitch + (g.dy - last.dy) * k, -60, 60);
      st.last = { dx: g.dx, dy: g.dy };
    },
    onPanResponderRelease: () => { st.pinch = null; st.last = null; },
  })).current;

  // ---- permission denied: clear message, no crash
  if (perm && !perm.granted && !perm.canAskAgain) {
    return (
      <View style={[s.root, s.center, { padding: 28 }]}>
        <Text style={s.h}>Camera access is off</Text>
        <Text style={s.body}>GETUP! needs the camera to find the glowing dot around you. The camera is live only, nothing is recorded.</Text>
        <Pressable style={s.btnGo} onPress={() => Linking.openSettings()}><Text style={s.btnGoT}>Open Settings</Text></Pressable>
        <Pressable style={s.btnGhost} onPress={onExit}><Text style={s.btnGhostT}>Back to the map</Text></Pressable>
      </View>
    );
  }

  const tape = [];
  for (let d = -60; d <= 60; d += 15) {
    const a = Math.round((f.heading + d) / 15) * 15, n = ((a % 360) + 360) % 360;
    tape.push({ off: angDiff(a, f.heading) * 3, lab: n % 45 === 0 ? cardinal(n) : String(n), c: n % 90 === 0 });
  }
  const bunnySize = 120 + f.zoom * 24;

  return (
    <View style={s.root} {...pan.panHandlers}>
      {perm?.granted && active ? (
        <CameraView ref={cam} style={[StyleSheet.absoluteFill, { transform: [{ scale: f.zoom }] }]} facing="back" />
      ) : (
        <LinearGradient colors={['#0B3D44', '#2C6E73', '#121416']} locations={[0, 0.5, 0.5]} style={StyleSheet.absoluteFill} />
      )}

      {/* the small glowing dot */}
      {phase === 'search' && (
        <View pointerEvents="none" style={[s.dotWrap, { opacity: f.vis ?? 1, transform: [{ translateX: f.x - 28 }, { translateY: f.y - 28 }] }]}>
          <View style={s.dotGlow} /><View style={s.dot} />
        </View>
      )}
      {/* placed bunny, anchored to the dot's direction */}
      {phase !== 'search' && (
        <Animated.View style={{ position: 'absolute', left: f.x - bunnySize / 2, top: f.y - bunnySize * 0.85, width: bunnySize, height: bunnySize,
          transform: [{ scale: pop }, { translateY: hop.interpolate({ inputRange: [0, 1], outputRange: [0, -40] }) }] }}>
          <Pressable onPress={tapBunny} style={{ flex: 1 }}>
            <Image source={BUNNY} style={{ width: '100%', height: '100%' }} resizeMode="contain" />
          </Pressable>
        </Animated.View>
      )}

      <View style={[s.top, { top: ins.top + 8 }]}>
        <Pressable style={s.ib} onPress={onExit}><IconClose size={20} /></Pressable>
        <View style={s.compass}>
          {tape.map((t, k) => <Text key={k} style={[s.tape, { left: '50%', transform: [{ translateX: t.off - 14 }] }, t.c && { color: C.acc }]}>{t.lab}</Text>)}
          <View style={s.caret} />
        </View>
      </View>
      {footage && (
        <View style={[s.rec, { top: ins.top + 88 }]} pointerEvents="none">
          <View style={[s.recDot, upErr && { backgroundColor: '#FFB020' }]} />
          <Text style={s.recT}>{upErr ? 'Laptop not reachable' : `Saving street footage to laptop - ${sent}`}</Text>
        </View>
      )}
      <Text style={[s.meta, { top: ins.top + 62 }]} numberOfLines={2}>{r.label.toUpperCase()} - {p.name.toUpperCase()} - hidden {zone.spot.text}</Text>

      {phase === 'search' && (
        <View pointerEvents="none" style={s.reticle}>
          <View style={s.retRing} />
          <View style={[s.retLock, { opacity: f.lock > 0 ? 1 : 0, transform: [{ scale: 1.15 - f.lock * 0.15 }] }]} />
        </View>
      )}
      <View style={s.hintWrap} pointerEvents="none"><Text style={s.hint}>{f.hint}</Text></View>
      {(f.weak || !sensor) && (
        <View style={[s.hintWrap, { top: '66%' }]} pointerEvents="none">
          <Text style={[s.hint, s.warn]}>{sensor ? 'Weak tracking. Move your phone slowly, point it at a bright, detailed area.' : 'No compass here. Drag to look, pinch to zoom.'}</Text>
        </View>
      )}

      <View style={[s.bottom, { bottom: ins.bottom + 16 }]}>
        <Pressable disabled={!canHint} style={[s.chip, !canHint && { opacity: 0.4 }]} onPress={() => setHintText(`${cardinal(targetBearing())}, on the street, look down`)}>
          <Text style={s.chipT}>{hintText || 'Hint'}</Text>
        </Pressable>
        <View style={s.zoomer}>
          <Pressable style={s.zb} onPress={() => setZoom(st.zoom / 1.4)}><IconMinus size={18} /></Pressable>
          <Text style={s.zl}>{f.zoom.toFixed(1)}x</Text>
          <Pressable style={s.zb} onPress={() => setZoom(st.zoom * 1.4)}><IconPlus size={18} /></Pressable>
        </View>
        <Pressable style={[s.chip, { flexDirection: 'row', gap: 6, alignItems: 'center' }]} onPress={onReport}><IconFlag size={15} /><Text style={s.chipT}>Report</Text></Pressable>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000', overflow: 'hidden' },
  center: { alignItems: 'center', justifyContent: 'center' },
  h: { color: C.text, fontFamily: F.d8, fontSize: 28, textAlign: 'center' },
  body: { color: '#C9CDD3', fontFamily: F.d5, fontSize: 16, lineHeight: 22, textAlign: 'center', marginVertical: 14 },
  btnGo: { alignSelf: 'stretch', height: 54, borderRadius: 16, backgroundColor: C.acc, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  btnGoT: { color: C.ink, fontFamily: F.d8, fontSize: 17 },
  btnGhost: { alignSelf: 'stretch', height: 54, alignItems: 'center', justifyContent: 'center' },
  btnGhostT: { color: C.text, fontFamily: F.d7, fontSize: 16 },
  dotWrap: { position: 'absolute', left: 0, top: 0, width: 56, height: 56, alignItems: 'center', justifyContent: 'center' },
  dotGlow: { position: 'absolute', width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(255,95,162,0.28)', shadowColor: C.acc, shadowOpacity: 1, shadowRadius: 14 },
  dot: { width: 13, height: 13, borderRadius: 7, backgroundColor: '#FFE3F0', shadowColor: C.acc, shadowOpacity: 1, shadowRadius: 8, borderWidth: 2, borderColor: C.acc },
  top: { position: 'absolute', left: 12, right: 12, flexDirection: 'row', gap: 10, alignItems: 'center' },
  ib: { width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.15)' },
  compass: { flex: 1, height: 34, borderRadius: 10, backgroundColor: 'rgba(0,0,0,0.55)', overflow: 'hidden', borderWidth: 1, borderColor: 'rgba(255,255,255,0.15)' },
  tape: { position: 'absolute', top: 9, width: 28, textAlign: 'center', color: '#ddd', fontFamily: F.m7, fontSize: 11 },
  caret: { position: 'absolute', left: '50%', top: 0, bottom: 0, width: 2, marginLeft: -1, backgroundColor: C.acc },
  rec: { position: 'absolute', alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(0,0,0,0.6)', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  recDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#FF3B5C' },
  recT: { color: '#fff', fontFamily: F.m7, fontSize: 10 },
  meta: { position: 'absolute', left: 16, right: 16, textAlign: 'center', color: 'rgba(255,255,255,0.8)', fontFamily: F.m5, fontSize: 11, textShadowColor: '#000', textShadowRadius: 3 },
  reticle: { position: 'absolute', left: '50%', top: '50%', width: 100, height: 100, marginLeft: -50, marginTop: -50, alignItems: 'center', justifyContent: 'center' },
  retRing: { position: 'absolute', width: 90, height: 90, borderRadius: 45, borderWidth: 1.5, borderStyle: 'dashed', borderColor: 'rgba(255,255,255,0.55)' },
  retLock: { position: 'absolute', width: 90, height: 90, borderRadius: 45, borderWidth: 4, borderColor: C.acc },
  hintWrap: { position: 'absolute', top: '58%', left: 20, right: 20, alignItems: 'center' },
  hint: { color: '#fff', fontFamily: F.d8, fontSize: 15, backgroundColor: 'rgba(0,0,0,0.6)', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, overflow: 'hidden', textAlign: 'center' },
  warn: { fontSize: 12, backgroundColor: 'rgba(255,176,32,0.9)', color: '#111' },
  bottom: { position: 'absolute', left: 12, right: 12, flexDirection: 'row', alignItems: 'center', gap: 10 },
  chip: { backgroundColor: 'rgba(0,0,0,0.6)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)', borderRadius: 999, paddingVertical: 11, paddingHorizontal: 14 },
  chipT: { color: '#fff', fontFamily: F.d8, fontSize: 13 },
  zoomer: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: 'rgba(0,0,0,0.6)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)', borderRadius: 999, padding: 4 },
  zb: { width: 38, height: 38, borderRadius: 19, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  zl: { color: '#fff', fontFamily: F.m7, fontSize: 14 },
});
