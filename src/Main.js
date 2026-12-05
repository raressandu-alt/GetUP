// Main experience: black map with pink reward circles -> zone -> camera hunt -> reveal. Plus wallet, privacy, street reports.
import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { View, Text, Pressable, StyleSheet, Modal, ScrollView, Switch, Share, Linking, Animated, Platform, Image, TextInput } from 'react-native';
import MapView, { Circle, Polyline } from 'react-native-maps';
import * as Location from 'expo-location';
import { HapticsManager } from './haptics';
import { createZoneTracker } from './zone';
import { IconLocate, IconFlag, IconGear, IconClose, IconArrow, IconCamera } from './icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, F, ANDROID_MAP_STYLE } from './theme';
import {
  PROVIDERS, RARITY, RAR, CATS, CAT, DEMO_START, dist, bearing, offset, fmtDist, makeZones, fetchPOIs, level, levelXp, save,
} from './core';
import Hunt from './Hunt';
import SpinningCoin from './Coin';

const BUILD = 'map-nomarkers-4';   // shown on the map so we can tell which update the phone runs

// small target in the middle of a pink circle (map) / provider dot (lists)
const Target = ({ sel }) => (
  <View style={{ width: 26, height: 26, alignItems: 'center', justifyContent: 'center' }}>
    <View style={{ width: sel ? 22 : 18, height: sel ? 22 : 18, borderRadius: 11, borderWidth: 2, borderColor: '#fff', backgroundColor: 'rgba(10,11,13,0.85)', alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: sel ? C.acc : '#fff' }} />
    </View>
  </View>
);
const Orb = ({ z, size = 36 }) => {
  const p = PROVIDERS[z.provider], r = RAR[z.rarity];
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: 'rgba(255,95,162,0.25)', borderWidth: 2, borderColor: C.acc, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: size * 0.36, height: size * 0.36, borderRadius: size, backgroundColor: p.color, borderWidth: 2, borderColor: r.color }} />
    </View>
  );
};

// Shows the error on screen (instead of a blank screen) so it can be reported.
class Boundary extends React.Component {
  state = { err: null };
  static getDerivedStateFromError(err) { return { err }; }
  componentDidCatch(err, info) { console.error('Hunt crashed', err, info?.componentStack); }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <View style={{ flex: 1, backgroundColor: C.ink, padding: 28, justifyContent: 'center' }}>
        <Text style={{ color: C.text, fontFamily: F.d8, fontSize: 24 }}>The camera screen hit an error</Text>
        <Text selectable style={{ color: C.acc, fontFamily: F.m5, fontSize: 12, marginTop: 12 }}>{String(this.state.err?.message || this.state.err)}</Text>
        <Pressable onPress={this.props.onExit} style={{ marginTop: 24, height: 54, borderRadius: 16, backgroundColor: C.acc, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: C.ink, fontFamily: F.d8, fontSize: 17 }}>Back to the map</Text>
        </Pressable>
      </View>
    );
  }
}

function Sheet({ children, onClose }) {
  const ins = useSafeAreaInsets();
  return (
    <Modal transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.backdrop} onPress={onClose} />
      <View style={[s.modal, { paddingBottom: ins.bottom + 18 }]}>
        <View style={s.grab} />
        <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingBottom: 8 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator>{children}</ScrollView>
      </View>
    </Modal>
  );
}
const Btn = ({ title, onPress, go, ghost, disabled, style, icon }) => (
  <Pressable disabled={disabled} onPress={onPress} style={({ pressed }) => [s.btn, go && s.btnGo, ghost && s.btnGhost, disabled && { opacity: 0.4 }, pressed && { transform: [{ scale: 0.98 }] }, style]}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>{icon}<Text style={[s.btnT, go && { color: C.ink }]}>{title}</Text></View>
  </Pressable>
);

export default function Main({ data, setData, startDemo, privacyOpen, setPrivacyOpen }) {
  const ins = useSafeAreaInsets();
  const map = useRef(null);
  const [dbg, setDbg] = useState({ t: 0, m: 0, p: 0 });   // diagnostics: touches / camera moves / pan events
  const mapReady = useRef(false);
  const follow = useRef(true);          // camera follows you until you drag the map
  const centerOn = (p, first = false) => {
    if (!p || !mapReady.current) return;
    map.current?.animateCamera(first ? { center: p, pitch: 0, heading: 0, altitude: 1400, zoom: 15.6 } : { center: p }, { duration: first ? 1200 : 600 });
  };
  const [pos, setPos] = useState(null);
  const [acc, setAcc] = useState(null);
  const [demo, setDemo] = useState(startDemo);
  const [driving, setDriving] = useState(false);
  const [genZones, setZones] = useState([]);
  const [testZone, setTestZone] = useState(null);
  const zones = useMemo(() => (testZone ? [testZone, ...genZones] : genZones), [genZones, testZone]);
  const [selId, setSelId] = useState(null);
  const [hunt, setHunt] = useState(null);
  const [reveal, setReveal] = useState(null);
  const [modal, setModal] = useState(null); // 'wallet' | 'report'
  const [toast, setToast] = useState(null);
  const [freezeMarkers, setFreezeMarkers] = useState(false);
  const tracker = useRef(createZoneTracker()).current;
  const [insideId, setInsideId] = useState(null);
  const huntRef = useRef(null);
  useEffect(() => { huntRef.current = hunt; }, [hunt]);
  const posRef = useRef(null), genRef = useRef(null), walkRef = useRef(null), poisRef = useRef([]);
  const collected = useMemo(() => new Set(data.collected), [data.collected]);
  const sel = zones.find(z => z.id === selId) || null;

  const say = useCallback((msg) => { setToast(msg); clearTimeout(say.t); say.t = setTimeout(() => setToast(null), 2600); }, []);
  const patch = useCallback((p) => setData(d => { const n = { ...d, ...p }; Object.keys(p).forEach(k => save(k, n[k])); return n; }), [setData]);

  // --- test circle centred on you (for testing the camera hunt anywhere)
  const dropTestZone = useCallback((p) => {
    if (!p) return;
    const fb = Math.random() * 360;
    setTestZone({
      id: `test-${Date.now()}`, provider: 'claude', rarity: 'rare', amount: 500, poi: 'your location', test: true,
      center: p, radius: 40, exact: offset(p, 15, fb), fallbackBearing: fb,
      spot: { text: 'right around you' }, elev: 3,
    });
  }, []);

  // --- zones regenerate when you move > 450 m
  const regen = useCallback(async (p) => {
    genRef.current = p;
    setZones(makeZones(p, poisRef.current));
    try {
      const pois = await fetchPOIs(p);
      if (pois.length && genRef.current === p) { poisRef.current = pois; setZones(makeZones(p, pois)); }
    } catch {}
  }, []);

  const updatePos = useCallback((p, accuracy = 10, speed = null, sim = false) => {
    const prev = posRef.current;
    posRef.current = p; setPos(p); setAcc(accuracy);
    if (prev) { const d = dist(prev, p); if (d > 1 && d < 60) setData(dd => { const e = dd.explored + d; save('explored', Math.round(e)); return { ...dd, explored: e }; }); }
    setDriving(!sim && speed != null && speed > 7); // ~25 km/h → probably in a vehicle
    if (!genRef.current || dist(genRef.current, p) > 450) regen(p);
    if (!prev) dropTestZone(p);
    if (!prev) centerOn(p, true);
  }, [regen, setData, dropTestZone]);

  // --- GPS
  useEffect(() => {
    if (demo) { updatePos(posRef.current || DEMO_START, 5, 0, true); return; }
    let sub, alive = true;
    (async () => {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') { say('Location off. Demo mode on'); setDemo(true); return; }
      sub = await Location.watchPositionAsync({ accuracy: Location.Accuracy.BestForNavigation, distanceInterval: 2, timeInterval: 1500 },
        l => alive && updatePos({ latitude: l.coords.latitude, longitude: l.coords.longitude }, l.coords.accuracy, l.coords.speed));
    })();
    return () => { alive = false; sub?.remove(); };
  }, [demo]);

  // --- geofence: hysteresis (enter at R, leave at R+10 m) + cooldown live in zone.js
  useEffect(() => { HapticsManager.setEnabled(data.vibrations !== false); }, [data.vibrations]);
  useEffect(() => {
    if (!pos) return;
    const { inside, events } = tracker.update(pos, zones.filter(z => !collected.has(z.id)));
    for (const e of events) {
      if (e.type === 'enter') {
        HapticsManager.zoneEnter(); say("You're in the pink circle. Open the camera."); setSelId(e.zone.id);
      } else {
        HapticsManager.zoneExit();
        if (huntRef.current && huntRef.current.id === e.zone.id) { setHunt(null); say('You left the zone. Camera closed.'); }
        else say('You left the zone.');
      }
    }
    setInsideId(inside?.id || null);
  }, [pos, zones, collected]);

  // markers: render live briefly, then freeze for performance
  useEffect(() => { setFreezeMarkers(false); const t = setTimeout(() => setFreezeMarkers(true), 700); return () => clearTimeout(t); }, [zones, selId, data.collected, data.obs]);

  const select = (id) => {
    setSelId(id); HapticsManager.select();
    const z = zones.find(q => q.id === id);
    if (z && pos) {
      map.current?.fitToCoordinates([pos, z.center], { edgePadding: { top: 160, bottom: 200, left: 70, right: 70 }, animated: true });
    }
  };
  const walkTo = (target) => {
    clearInterval(walkRef.current);
    walkRef.current = setInterval(() => {
      const p = posRef.current, d = dist(p, target);
      if (d < 3) { clearInterval(walkRef.current); return; }
      const n = offset(p, Math.min(d, 12), bearing(p, target));
      updatePos(n, 5, 1.4, true);
      map.current?.animateCamera({ center: n }, { duration: 60 });
    }, 60);
  };
  useEffect(() => () => clearInterval(walkRef.current), []);

  const found = (meta) => {
    const z = hunt; setHunt(null);
    const p = PROVIDERS[z.provider], r = RAR[z.rarity];
    const wallet = { ...data.wallet, [z.provider]: +(data.wallet[z.provider] + z.amount).toFixed(2) };
    const history = [{ zone_id: z.id, provider: z.provider, amount: z.amount, rarity: z.rarity, at: new Date().toISOString(), gps_accuracy_m: acc ? Math.round(acc) : null, demo, sensor: meta.sensor }, ...data.history].slice(0, 200);
    patch({ wallet, history, collected: [...data.collected, z.id], xp: data.xp + r.xp });
    setSelId(null); setReveal({ z, p, r, bal: wallet[z.provider] });
  };

  const submitObs = (category, severity) => {
    const o = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, category, severity,
      lat: +pos.latitude.toFixed(5), lng: +pos.longitude.toFixed(5), gps_accuracy_m: acc ? Math.round(acc) : null,
      observed_at: new Date().toISOString(), source: 'getup-app/0.1', demo, consent: { commercial: data.consent.commercial },
    };
    patch({ obs: [...data.obs, o], xp: data.xp + 15 });
    if (data.footage && data.serverUrl) fetch(data.serverUrl.replace(/\/$/, '') + '/v1/observations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...o, device_id: data.deviceId }) }).catch(() => {});
    HapticsManager.success();
    setModal(null); say(`${CAT[category].label} logged. +15 XP`);
  };
  const openReport = () => {
    if (!data.consent.observe) { setPrivacyOpen('report'); return; }
    if (!pos) { say('Need your location first'); return; }
    setModal('report');
  };

  // ---------- render ----------
  const near = pos ? zones.filter(z => !collected.has(z.id)).map(z => ({ z, d: dist(pos, z.center) })).sort((a, b) => a.d - b.d) : [];
  const lvl = level(data.xp);

  return (
    <View style={{ flex: 1, backgroundColor: C.ink }}>
      <View style={StyleSheet.absoluteFill} onTouchStart={() => setDbg(d => ({ ...d, t: d.t + 1 }))}>
      <MapView
        ref={map} style={StyleSheet.absoluteFill}
        onRegionChange={() => setDbg(d => ({ ...d, m: d.m + 1 }))}
        initialCamera={{ center: DEMO_START, pitch: 0, heading: 0, altitude: 1600, zoom: 15.3 }}
        userInterfaceStyle="dark" mapType={Platform.OS === 'ios' ? 'mutedStandard' : 'standard'}
        customMapStyle={Platform.OS === 'android' ? ANDROID_MAP_STYLE : undefined}
        showsBuildings={false} showsPointsOfInterest={false} showsCompass={false} toolbarEnabled={false} pitchEnabled={false} rotateEnabled
        onMapReady={() => { mapReady.current = true; if (posRef.current) centerOn(posRef.current, true); }}
        onPanDrag={() => setDbg(d => ({ ...d, p: d.p + 1 }))} // also keeps the native pan recogniser enabled
        scrollEnabled zoomEnabled zoomTapEnabled
        onPress={e => {
          const c = e.nativeEvent.coordinate;
          const hit = zones.filter(z => !collected.has(z.id)).map(z => ({ z, d: dist(c, z.center) })).filter(x => x.d <= x.z.radius).sort((a, b) => a.d - b.d)[0];
          if (demo) { clearInterval(walkRef.current); updatePos(c, 5, 0, true); }
          else if (hit) select(hit.z.id);
          else if (selId) setSelId(null);
        }}
      >
        {zones.filter(z => !collected.has(z.id)).map(z => {
          const r = RAR[z.rarity], on = z.id === selId;
          return (
            <React.Fragment key={z.id}>
              <Circle center={z.center} radius={z.radius} strokeColor={on ? '#FF8CC0' : 'rgba(255,95,162,0.9)'} fillColor={on ? 'rgba(255,95,162,0.55)' : 'rgba(255,95,162,0.38)'} strokeWidth={on ? 2.5 : 1.5} />
              {/* target ring drawn by the map itself (custom marker views swallow pan gestures on iOS new-arch) */}
              <Circle center={z.center} radius={on ? 9 : 7} strokeColor="#FFFFFF" strokeWidth={2.5} fillColor="rgba(10,11,13,0.85)" zIndex={50} />
              <Circle center={z.center} radius={2.5} strokeWidth={0} fillColor={on ? C.acc : '#FFFFFF'} zIndex={51} />
            </React.Fragment>
          );
        })}
        {sel && pos && <Polyline coordinates={[pos, sel.center]} strokeColor={C.acc} strokeWidth={3.5} lineDashPattern={[2, 8]} />}
        {data.obs.map(o => <Circle key={o.id} center={{ latitude: o.lat, longitude: o.lng }} radius={4} strokeColor={C.ink} strokeWidth={1.5} fillColor={C.warn} zIndex={60} />)}
        {pos && <Circle center={pos} radius={Math.max(5, acc || 10)} strokeWidth={0} fillColor="rgba(255,95,162,0.12)" />}
        {pos && <Circle center={pos} radius={6} strokeColor={C.ink} strokeWidth={3} fillColor={C.acc} zIndex={100} />}
      </MapView>
      </View>
      <Text style={[s.build, { bottom: ins.bottom + 4 }]} pointerEvents="none">build {BUILD} | touch {dbg.t} | move {dbg.m} | pan {dbg.p}</Text>

      {/* top bar */}
      <View style={[s.topbar, { top: ins.top + 6 }]} pointerEvents="box-none">
        <View style={[s.brand, { flexDirection: 'row', alignItems: 'center', gap: 8 }]}>
          <Image source={require('../assets/logo.png')} style={{ width: 30, height: 20 }} resizeMode="contain" />
          <Image source={require('../assets/wordmark.png')} style={{ width: 106, height: 16 }} resizeMode="contain" />
        </View>
        <Pressable style={s.pill} onPress={() => setModal('wallet')}>
          <View style={s.lvl}><Text style={s.lvlT}>LV {lvl}</Text></View>
          <Text style={s.pillT}>{data.history.length ? `${Math.round(data.wallet.claude).toLocaleString()} cr / $${(data.wallet.openai + data.wallet.gemini).toFixed(2)}` : 'Wallet'}</Text>
        </Pressable>
      </View>
      {demo && <View style={[s.demo, { top: ins.top + 60 }]}><Text style={s.demoT}>DEMO - tap the map to teleport</Text></View>}
      <View style={[s.fabs, { top: ins.top + 64 }]}>
        <Pressable style={s.fab} onPress={() => { follow.current = true; if (pos) map.current?.animateCamera({ center: pos, pitch: 0, heading: 0, altitude: 1100, zoom: 16 }, { duration: 800 }); }}><IconLocate /></Pressable>
        <Pressable style={s.fab} onPress={openReport}><IconFlag /></Pressable>
        <Pressable style={s.fab} onPress={() => setModal('settings')}><IconGear /></Pressable>
      </View>
      {toast && <View style={[s.toast, { top: ins.top + 110 }]} pointerEvents="none"><Text style={s.toastT}>{toast}</Text></View>}

      {/* one button: live inside a pink circle, unavailable outside */}
      {(() => {
        const zone = zones.find(z => z.id === insideId && !collected.has(z.id));
        const ready = !!zone && !driving && !!pos;
        return (
          <View style={[s.cta, { bottom: ins.bottom + 22 }]} pointerEvents="box-none">
            {!pos && <Text style={s.ctaNote}>Finding you...</Text>}
            {pos && driving && <Text style={s.ctaNote}>Hunts pause while you're in a vehicle</Text>}
            <Pressable
              disabled={!ready}
              onPress={() => { HapticsManager.select(); setHunt(zone); }}
              style={({ pressed }) => [s.ctaBtn, !ready && s.ctaOff, pressed && { transform: [{ scale: 0.97 }] }]}
            >
              <Text style={[s.ctaT, !ready && s.ctaTOff]}>Start searching!</Text>
            </Pressable>
          </View>
        );
      })()}

      {hunt && (
        <View style={[StyleSheet.absoluteFill, { zIndex: 100, elevation: 100, backgroundColor: '#000' }]}>
          <Boundary onExit={() => setHunt(null)}>
            <Hunt zone={hunt} getPos={() => posRef.current} onExit={() => setHunt(null)} onFound={found} onReport={openReport}
              footage={data.footage ? { url: data.serverUrl, deviceId: data.deviceId, sessionId: `${data.deviceId}-${hunt.id}`.slice(0, 60), getAcc: () => acc } : null} />
          </Boundary>
        </View>
      )}

      {reveal && <Reveal {...reveal} onClose={() => setReveal(null)} onWallet={() => { setReveal(null); setModal('wallet'); }} />}

      {modal === 'wallet' && <Sheet onClose={() => setModal(null)}><Wallet data={data} /><Btn ghost title="Close" onPress={() => setModal(null)} /></Sheet>}
      {modal === 'settings' && <Sheet onClose={() => setModal(null)}>
        <Text style={s.h3}>Settings</Text>
        <View style={s.toggle}><View style={{ flex: 1 }}><Text style={s.togT}>Vibrations</Text><Text style={s.fine}>Zone enter / exit, the glowing dot, finds</Text></View>
          <Switch value={data.vibrations !== false} onValueChange={v => { patch({ vibrations: v }); HapticsManager.setEnabled(v); if (v) HapticsManager.objectPlaced(); }} trackColor={{ true: C.acc }} /></View>
        <View style={s.toggle}><View style={{ flex: 1 }}><Text style={s.togT}>Save street footage to my laptop</Text><Text style={s.fine}>While the camera is open, a frame every 2 s goes to your laptop server. People, cars and plates are blurred there before saving.</Text></View>
          <Switch value={!!data.footage} onValueChange={v => patch({ footage: v })} trackColor={{ true: C.acc }} /></View>
        <View style={[s.toggle, { flexDirection: 'column', alignItems: 'stretch', gap: 6 }]}>
          <Text style={s.togT}>Laptop server</Text>
          <TextInput value={data.serverUrl} onChangeText={v => patch({ serverUrl: v.trim() })} autoCapitalize="none" autoCorrect={false} keyboardType="url"
            style={{ color: C.text, fontFamily: F.m5, fontSize: 14, backgroundColor: C.ink, borderRadius: 10, padding: 10, borderWidth: 1, borderColor: C.line }} />
          <Pressable onPress={async () => {
            try { const r = await fetch(data.serverUrl.replace(/\/$/, '') + '/v1/health'); const j = await r.json(); say(`Laptop OK - ${j.frames} frames saved`); }
            catch { say('Laptop not reachable. Same Wi-Fi? Server running?'); }
          }}><Text style={{ color: C.acc, fontFamily: F.d7 }}>Test connection</Text></Pressable>
        </View>
        <Btn go title="Put a test circle here" onPress={() => { dropTestZone(posRef.current); setModal(null); say('Test circle placed on you. Start searching!'); }} />
        <Btn title="Show welcome screens again" onPress={() => { setModal(null); setTimeout(() => patch({ onboarded: false }), 300); }} />
        <Btn title="Privacy & street data" onPress={() => { setModal(null); setTimeout(() => setPrivacyOpen(true), 300); }} />
        <Btn ghost title="Close" onPress={() => setModal(null)} />
      </Sheet>}
      {modal === 'report' && <Sheet onClose={() => setModal(null)}><Report onSubmit={submitObs} onCancel={() => setModal(null)} /></Sheet>}
      {privacyOpen && <Sheet onClose={() => setPrivacyOpen(false)}>
        <Privacy data={data} patch={patch} fromReport={privacyOpen === 'report'} onDone={(c) => { setPrivacyOpen(false); say('Preferences saved'); if (privacyOpen === 'report' && c.observe) setTimeout(() => setModal('report'), 400); }} />
      </Sheet>}
    </View>
  );
}

// ---------- sub-views ----------
function Reveal({ z, p, r, bal, onClose, onWallet }) {
  const ins = useSafeAreaInsets();
  const pop = useRef(new Animated.Value(0)).current;
  const bits = useRef(Array.from({ length: 36 }, () => ({ v: new Animated.Value(0), x: (Math.random() - 0.5) * 420, y: -Math.random() * 520 - 80, c: [p.color, r.color, C.acc, C.acc2, '#fff'][Math.floor(Math.random() * 5)] }))).current;
  useEffect(() => {
    Animated.spring(pop, { toValue: 1, friction: 5, useNativeDriver: true }).start();
    Animated.stagger(12, bits.map(b => Animated.timing(b.v, { toValue: 1, duration: 1600, useNativeDriver: true }))).start();
  }, []);
  return (
    <Modal transparent animationType="fade" onRequestClose={onClose}>
      <View style={s.reveal}>
        {bits.map((b, k) => (
          <Animated.View key={k} style={{
            position: 'absolute', top: '42%', left: '50%', width: 8, height: 4, backgroundColor: b.c,
            opacity: b.v.interpolate({ inputRange: [0, 0.8, 1], outputRange: [1, 1, 0] }),
            transform: [{ translateX: b.v.interpolate({ inputRange: [0, 1], outputRange: [0, b.x] }) },
              { translateY: b.v.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, b.y, b.y + 500] }) },
              { rotate: b.v.interpolate({ inputRange: [0, 1], outputRange: ['0deg', `${720 * Math.random()}deg`] }) }],
          }} />
        ))}
        <Animated.View style={{ width: '88%', alignItems: 'center', transform: [{ scale: pop }], paddingBottom: ins.bottom }}>
          <SpinningCoin size={150} />
          <Text style={s.found}>YOU{'\n'}FOUND IT!</Text>
          <Text style={[s.rar, { color: r.color, marginTop: 8 }]}>{r.label} reward · +{r.xp} XP</Text>
          <Text style={s.revealAmt}>{p.fmt(z.amount)}</Text>
          <Text style={s.muted}>{p.org} · {p.name} {p.kind}</Text>
          <View style={s.claim}><Text style={s.claimT}><Text style={{ color: '#fff', fontFamily: F.d8 }}>Wallet: </Text>{p.fmt(bal)} {p.name}{'\n'}
            <Text style={{ color: '#fff', fontFamily: F.d8 }}>Claiming: </Text>credits are held in your GETUP! wallet. Redemption to your {p.name} account comes with provider partnerships. Prototype values.</Text></View>
          <Btn go title="Back to the map" onPress={onClose} style={{ alignSelf: 'stretch' }} />
          <Btn ghost title="Open wallet" onPress={onWallet} style={{ alignSelf: 'stretch' }} />
        </Animated.View>
      </View>
    </Modal>
  );
}

function Wallet({ data }) {
  const l = level(data.xp), a = levelXp(l), b = levelXp(l + 1);
  return (
    <View>
      <Text style={s.h3}>Your wallet</Text>
      <Text style={s.muted}>Level {l} explorer · {data.xp} XP</Text>
      <View style={s.xpbar}><View style={{ height: '100%', width: `${Math.round((data.xp - a) / (b - a) * 100)}%`, backgroundColor: C.acc }} /></View>
      <Text style={s.fine}>{b - data.xp} XP to level {l + 1}</Text>
      <View style={s.grid3}>{Object.entries(PROVIDERS).map(([k, p]) => (
        <View key={k} style={s.tile}><Text style={[s.tileI, { color: p.color }]}>{p.name}</Text><Text style={s.tileB}>{p.fmt(data.wallet[k])}</Text></View>))}</View>
      <View style={s.grid3}>
        <View style={s.tile}><Text style={s.tileI}>Finds</Text><Text style={s.tileB}>{data.history.length}</Text></View>
        <View style={s.tile}><Text style={s.tileI}>Explored</Text><Text style={s.tileB}>{fmtDist(data.explored)}</Text></View>
        <View style={s.tile}><Text style={s.tileI}>Reports</Text><Text style={s.tileB}>{data.obs.length}</Text></View>
      </View>
      <Btn disabled title="Redeem to provider account (soon)" />
      {data.history.length ? data.history.slice(0, 12).map((h, k) => (
        <View key={k} style={s.hist}><Text style={s.histT}>{RAR[h.rarity].label} · {PROVIDERS[h.provider].fmt(h.amount)} {PROVIDERS[h.provider].name}</Text><Text style={s.histD}>{new Date(h.at).toLocaleDateString()}</Text></View>
      )) : <Text style={[s.muted, { marginTop: 10 }]}>No finds yet. Pick a reward on the map and get up.</Text>}
    </View>
  );
}

function Report({ onSubmit, onCancel }) {
  const [cat, setCat] = useState(null), [sev, setSev] = useState(2);
  return (
    <View>
      <Text style={s.h3}>What do you see?</Text>
      <Text style={s.muted}>Saved: the label, your location and the time. No photo.</Text>
      <View style={s.cats}>{CATS.map(c => (
        <Pressable key={c.id} onPress={() => { setCat(c.id); HapticsManager.select(); }} style={[s.cat, cat === c.id && s.on]}>
          <Text style={s.catT}>{c.label}</Text>
        </Pressable>))}</View>
      <View style={s.seg}><Text style={s.muted}>Severity</Text>{['Low', 'Medium', 'High'].map((t, k) => (
        <Pressable key={t} onPress={() => setSev(k + 1)} style={[s.segB, sev === k + 1 && s.on]}><Text style={s.segT}>{t}</Text></Pressable>))}</View>
      <Btn go disabled={!cat} title="Submit observation" onPress={() => onSubmit(cat, sev)} />
      <Btn ghost title="Cancel" onPress={onCancel} />
    </View>
  );
}

export function Privacy({ data, patch, fromReport, onDone }) {
  const [obs, setObs] = useState(data.consent.observe), [com, setCom] = useState(data.consent.commercial);
  const Li = ({ b, t }) => <Text style={s.li}>• <Text style={{ color: '#fff', fontFamily: F.d8 }}>{b}</Text> {t}</Text>;
  return (
    <View>
      <Text style={s.h3}>Help map your city</Text>
      <Text style={s.muted}>Optional. Off by default. Change it anytime.</Text>
      <Li b="What:" t="street conditions you choose to report (potholes, construction, closures, obstacles, flooding). Each report is a label, a location and a time." />
      <Li b="Camera:" t="live only during a hunt, and you always see it. Nothing is recorded unless you turn on 'Save street footage to my laptop' in Settings: then a frame every 2 s goes to your own laptop server, which blurs people, cars and plates before saving." />
      <Li b="Why:" t="a fresher, structured map of how streets change, useful for navigation, robotics and autonomous mobility." />
      <Li b="Commercial use" t="is a separate opt-in: anonymized, aggregated observations may be licensed to mapping, robotics or autonomous-driving companies. Never faces, plates or private spaces." />
      <Li b="Retention:" t="stored on this phone until you delete it. No server yet." />
      <View style={s.toggle}><View style={{ flex: 1 }}><Text style={s.togT}>Contribute street observations</Text><Text style={s.fine}>+15 XP per report</Text></View><Switch value={obs} onValueChange={v => { setObs(v); if (!v) setCom(false); }} trackColor={{ true: C.acc }} /></View>
      <View style={s.toggle}><View style={{ flex: 1 }}><Text style={s.togT}>Allow anonymized commercial licensing</Text><Text style={s.fine}>Optional. Reports are useful without it.</Text></View><Switch value={com} disabled={!obs} onValueChange={setCom} trackColor={{ true: C.acc }} /></View>
      <Btn go title={fromReport ? 'Save & report' : 'Save'} onPress={() => { const c = { observe: obs, commercial: obs && com, decided: true, at: new Date().toISOString() }; patch({ consent: c }); onDone(c); }} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Btn style={{ flex: 1 }} title="Export GeoJSON" onPress={() => Share.share({ message: JSON.stringify({ type: 'FeatureCollection', features: data.obs.map(o => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [o.lng, o.lat] }, properties: o })) }, null, 1) })} />
        <Btn style={{ flex: 1 }} title="Delete my data" onPress={() => { patch({ obs: [] }); onDone(data.consent); }} />
      </View>
      <Text style={[s.fine, { marginTop: 10 }]}>Safety: rewards are only in public spaces. Never trespass, climb, walk into traffic, or hunt while driving.</Text>
    </View>
  );
}

const s = StyleSheet.create({
  topbar: { position: 'absolute', left: 12, right: 12, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  brand: { backgroundColor: 'rgba(10,11,13,0.85)', borderRadius: 14, borderWidth: 1, borderColor: C.line, paddingHorizontal: 14, paddingVertical: 4 },
  brandT: { color: C.text, fontFamily: F.d8, fontSize: 25, letterSpacing: -1 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(10,11,13,0.85)', borderRadius: 999, borderWidth: 1, borderColor: C.line, padding: 6, paddingRight: 14 },
  pillT: { color: C.text, fontFamily: F.d7, fontSize: 14 },
  lvl: { backgroundColor: C.acc, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
  lvlT: { color: C.ink, fontFamily: F.m7, fontSize: 11 },
  demo: { position: 'absolute', left: 12, backgroundColor: C.warn, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5 },
  demoT: { color: '#111', fontFamily: F.m7, fontSize: 10 },
  fabs: { position: 'absolute', right: 12, gap: 10 },
  fab: { width: 46, height: 46, borderRadius: 14, backgroundColor: 'rgba(10,11,13,0.88)', borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center' },
  fabT: { color: C.text, fontSize: 19 },
  toast: { position: 'absolute', alignSelf: 'center', backgroundColor: C.acc, borderRadius: 14, paddingHorizontal: 18, paddingVertical: 12, maxWidth: '88%' },
  toastT: { color: C.ink, fontFamily: F.d8, fontSize: 15, textAlign: 'center' },
  build: { position: 'absolute', left: 10, color: '#fff', backgroundColor: 'rgba(0,0,0,0.6)', paddingHorizontal: 6, fontFamily: F.m7, fontSize: 11 },
  cta: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  ctaBtn: { minWidth: 280, paddingHorizontal: 44, height: 64, borderRadius: 32, backgroundColor: C.acc, alignItems: 'center', justifyContent: 'center', shadowColor: C.acc, shadowOpacity: 0.55, shadowRadius: 18, shadowOffset: { width: 0, height: 6 }, elevation: 8 },
  ctaOff: { backgroundColor: '#3A3D44', shadowOpacity: 0, elevation: 0 },
  ctaT: { color: '#fff', fontFamily: F.d8, fontSize: 24, letterSpacing: -0.5 },
  ctaTOff: { color: 'rgba(255,255,255,0.35)' },
  ctaNote: { color: C.muted, fontFamily: F.d7, fontSize: 13, marginBottom: 10, backgroundColor: 'rgba(10,11,13,0.8)', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, overflow: 'hidden' },
  sheet: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: C.panel, borderTopLeftRadius: 26, borderTopRightRadius: 26, borderWidth: 1, borderColor: C.line, paddingHorizontal: 18, paddingTop: 10 },
  grab: { width: 40, height: 5, borderRadius: 3, backgroundColor: C.line, alignSelf: 'center', marginBottom: 12 },
  h2: { color: C.text, fontFamily: F.d8, fontSize: 27, letterSpacing: -0.8 },
  h3: { color: C.text, fontFamily: F.d8, fontSize: 24, letterSpacing: -0.6 },
  muted: { color: C.muted, fontFamily: F.d5, fontSize: 15, marginTop: 4, marginBottom: 10 },
  fine: { color: C.muted, fontFamily: F.d5, fontSize: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 8, borderRadius: 16, backgroundColor: C.panel2, borderWidth: 1, borderColor: C.line, marginBottom: 8 },
  rowT: { color: C.text, fontFamily: F.d8, fontSize: 16 },
  rowS: { color: C.muted, fontFamily: F.d5, fontSize: 12 },
  rowD: { color: C.acc, fontFamily: F.m7, fontSize: 13, marginRight: 6 },
  cardHead: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  rar: { fontFamily: F.m7, fontSize: 11, letterSpacing: 1.4, textTransform: 'uppercase' },
  amt: { color: C.text, fontFamily: F.d8, fontSize: 30, letterSpacing: -1 },
  x: { width: 36, height: 36, borderRadius: 18, backgroundColor: C.panel2, alignItems: 'center', justifyContent: 'center', alignSelf: 'flex-start' },
  stats: { flexDirection: 'row', gap: 8, marginTop: 12, marginBottom: 8 },
  stat: { flex: 1, backgroundColor: C.panel2, borderRadius: 14, padding: 10, borderWidth: 1, borderColor: C.line },
  statB: { color: C.text, fontFamily: F.m7, fontSize: 16 },
  statS: { color: C.muted, fontFamily: F.d5, fontSize: 11 },
  spot: { color: '#C9CDD3', fontFamily: F.d5, fontSize: 14, marginVertical: 6, lineHeight: 19 },
  btn: { height: 54, borderRadius: 16, backgroundColor: C.panel2, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  btnGo: { backgroundColor: C.acc, borderColor: C.acc },
  btnGhost: { backgroundColor: 'transparent' },
  btnT: { color: C.text, fontFamily: F.d8, fontSize: 17 },
  danger: { backgroundColor: 'rgba(255,77,46,0.12)', borderColor: 'rgba(255,77,46,0.4)', borderWidth: 1, borderRadius: 14, padding: 12, marginTop: 8 },
  dangerT: { color: '#FFB4A6', fontFamily: F.d7, fontSize: 14 },
  me: { width: 18, height: 18, borderRadius: 9, backgroundColor: C.acc, borderWidth: 3, borderColor: C.ink, shadowColor: C.acc, shadowOpacity: 0.9, shadowRadius: 8 },
  obsPin: { width: 24, height: 24, borderRadius: 7, backgroundColor: C.warn, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: C.ink },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.55)' },
  modal: { position: 'absolute', left: 0, right: 0, bottom: 0, maxHeight: '88%', backgroundColor: C.panel, borderTopLeftRadius: 26, borderTopRightRadius: 26, paddingHorizontal: 18, paddingTop: 10, borderWidth: 1, borderColor: C.line },
  xpbar: { height: 8, borderRadius: 4, backgroundColor: C.panel2, overflow: 'hidden', marginBottom: 4 },
  grid3: { flexDirection: 'row', gap: 8, marginTop: 10 },
  tile: { flex: 1, backgroundColor: C.panel2, borderRadius: 14, padding: 10, borderWidth: 1, borderColor: C.line },
  tileI: { color: C.muted, fontFamily: F.d7, fontSize: 12 },
  tileB: { color: C.text, fontFamily: F.m7, fontSize: 16, marginTop: 4 },
  hist: { flexDirection: 'row', justifyContent: 'space-between', backgroundColor: C.panel2, borderRadius: 10, padding: 10, marginTop: 6 },
  histT: { color: C.text, fontFamily: F.d5, fontSize: 13 },
  histD: { color: C.muted, fontFamily: F.m5, fontSize: 12 },
  cats: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 10 },
  cat: { width: '31.5%', backgroundColor: C.panel2, borderRadius: 14, borderWidth: 1, borderColor: C.line, paddingVertical: 12, alignItems: 'center', gap: 4 },
  catT: { color: '#C9CDD3', fontFamily: F.d7, fontSize: 11 },
  on: { borderColor: C.acc, backgroundColor: 'rgba(255,95,162,0.14)' },
  seg: { flexDirection: 'row', gap: 6, alignItems: 'center' },
  segB: { flex: 1, backgroundColor: C.panel2, borderRadius: 10, borderWidth: 1, borderColor: C.line, padding: 9, alignItems: 'center' },
  segT: { color: C.text, fontFamily: F.d7, fontSize: 13 },
  li: { color: '#C9CDD3', fontFamily: F.d5, fontSize: 14, lineHeight: 20, marginTop: 6 },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.panel2, borderRadius: 14, borderWidth: 1, borderColor: C.line, padding: 12, marginTop: 8 },
  togT: { color: C.text, fontFamily: F.d7, fontSize: 14 },
  reveal: { flex: 1, backgroundColor: 'rgba(5,8,10,0.94)', alignItems: 'center', justifyContent: 'center' },
  found: { color: C.acc, fontFamily: F.d8, fontSize: 50, lineHeight: 48, letterSpacing: -2, textAlign: 'center', marginTop: 6 },
  revealAmt: { color: C.text, fontFamily: F.d8, fontSize: 44, letterSpacing: -1.5, marginTop: 6 },
  claim: { backgroundColor: C.panel, borderRadius: 16, borderWidth: 1, borderColor: C.line, padding: 12, marginVertical: 10, alignSelf: 'stretch' },
  claimT: { color: '#C9CDD3', fontFamily: F.d5, fontSize: 13, lineHeight: 19 },
});
