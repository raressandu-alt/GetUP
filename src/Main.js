// Main experience: native 3D map → reward zone → hunt → reveal. Plus wallet, privacy, street reports.
import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { View, Text, Pressable, StyleSheet, Modal, ScrollView, Switch, Share, Linking, Animated, Platform, Image } from 'react-native';
import MapView, { Marker, Circle, Polyline } from 'react-native-maps';
import * as Location from 'expo-location';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, F, ANDROID_MAP_STYLE } from './theme';
import {
  PROVIDERS, RARITY, RAR, CATS, CAT, DEMO_START, dist, bearing, offset, fmtDist, makeZones, fetchPOIs, level, levelXp, save,
} from './core';
import Hunt from './Hunt';

const Orb = ({ z, size = 36, sel }) => {
  const p = PROVIDERS[z.provider], r = RAR[z.rarity];
  return (
    <View style={{ width: size + 14, height: size + 14, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{
        width: size, height: size, borderRadius: size / 2, backgroundColor: p.color, alignItems: 'center', justifyContent: 'center',
        borderWidth: sel ? 3 : 2, borderColor: sel ? C.acc : r.color, shadowColor: r.color, shadowOpacity: 0.9, shadowRadius: 8, shadowOffset: { width: 0, height: 0 },
      }}>
        <Text style={{ fontSize: size * 0.48, color: '#111', fontFamily: F.d8 }}>{p.glyph}</Text>
      </View>
    </View>
  );
};

function Sheet({ children, onClose }) {
  const ins = useSafeAreaInsets();
  return (
    <Modal transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.backdrop} onPress={onClose} />
      <View style={[s.modal, { paddingBottom: ins.bottom + 18 }]}>
        <View style={s.grab} />
        <ScrollView showsVerticalScrollIndicator={false}>{children}</ScrollView>
      </View>
    </Modal>
  );
}
const Btn = ({ title, onPress, go, ghost, disabled, style }) => (
  <Pressable disabled={disabled} onPress={onPress} style={({ pressed }) => [s.btn, go && s.btnGo, ghost && s.btnGhost, disabled && { opacity: 0.4 }, pressed && { transform: [{ scale: 0.98 }] }, style]}>
    <Text style={[s.btnT, go && { color: C.ink }]}>{title}</Text>
  </Pressable>
);

export default function Main({ data, setData, startDemo, privacyOpen, setPrivacyOpen }) {
  const ins = useSafeAreaInsets();
  const map = useRef(null);
  const [pos, setPos] = useState(null);
  const [acc, setAcc] = useState(null);
  const [demo, setDemo] = useState(startDemo);
  const [driving, setDriving] = useState(false);
  const [zones, setZones] = useState([]);
  const [selId, setSelId] = useState(null);
  const [hunt, setHunt] = useState(null);
  const [reveal, setReveal] = useState(null);
  const [modal, setModal] = useState(null); // 'wallet' | 'report'
  const [toast, setToast] = useState(null);
  const [freezeMarkers, setFreezeMarkers] = useState(false);
  const posRef = useRef(null), genRef = useRef(null), inZoneRef = useRef(null), walkRef = useRef(null), poisRef = useRef([]);
  const collected = useMemo(() => new Set(data.collected), [data.collected]);
  const sel = zones.find(z => z.id === selId) || null;

  const say = useCallback((msg) => { setToast(msg); clearTimeout(say.t); say.t = setTimeout(() => setToast(null), 2600); }, []);
  const patch = useCallback((p) => setData(d => { const n = { ...d, ...p }; Object.keys(p).forEach(k => save(k, n[k])); return n; }), [setData]);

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
    if (!prev) map.current?.animateCamera({ center: p, pitch: 50, heading: 0, altitude: 900, zoom: 16.2 }, { duration: 1600 });
  }, [regen, setData]);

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

  // --- geofence
  useEffect(() => {
    if (!pos) return;
    const inside = zones.find(z => !collected.has(z.id) && dist(pos, z.center) <= z.radius);
    const id = inside?.id || null;
    if (id && id !== inZoneRef.current) {
      say("You're close. Start looking.");
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      setSelId(id);
    }
    inZoneRef.current = id;
  }, [pos, zones, collected]);

  // markers: render live briefly, then freeze for performance
  useEffect(() => { setFreezeMarkers(false); const t = setTimeout(() => setFreezeMarkers(true), 700); return () => clearTimeout(t); }, [zones, selId, data.collected, data.obs]);

  const select = (id) => {
    setSelId(id); Haptics.selectionAsync();
    const z = zones.find(q => q.id === id);
    if (z && pos) {
      map.current?.fitToCoordinates([pos, z.center], { edgePadding: { top: 140, bottom: 360, left: 70, right: 70 }, animated: true });
      setTimeout(() => map.current?.animateCamera({ pitch: 45, heading: bearing(pos, z.center) }, { duration: 900 }), 650);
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
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setModal(null); say(`${CAT[category].label} logged · +15 XP`);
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
      <MapView
        ref={map} style={StyleSheet.absoluteFill}
        initialCamera={{ center: DEMO_START, pitch: 50, heading: 0, altitude: 1200, zoom: 15.5 }}
        userInterfaceStyle="dark" customMapStyle={Platform.OS === 'android' ? ANDROID_MAP_STYLE : undefined}
        showsBuildings showsPointsOfInterest={false} showsCompass={false} toolbarEnabled={false} pitchEnabled rotateEnabled
        onPress={e => {
          if (e.nativeEvent.action === 'marker-press') return;
          if (demo) { clearInterval(walkRef.current); updatePos(e.nativeEvent.coordinate, 5, 0, true); }
          else if (selId) setSelId(null);
        }}
      >
        {zones.filter(z => !collected.has(z.id)).map(z => {
          const r = RAR[z.rarity], on = z.id === selId;
          return (
            <React.Fragment key={z.id}>
              <Circle center={z.center} radius={z.radius} strokeColor={r.color + (on ? 'F0' : '80')} fillColor={r.color + (on ? '30' : '12')} strokeWidth={on ? 2 : 1} lineDashPattern={[4, 6]} />
              <Marker coordinate={z.center} anchor={{ x: 0.5, y: 0.5 }} onPress={() => select(z.id)} tracksViewChanges={!freezeMarkers} zIndex={on ? 999 : RARITY.indexOf(r)}>
                <Orb z={z} sel={on} size={on ? 42 : 34} />
              </Marker>
            </React.Fragment>
          );
        })}
        {sel && pos && <Polyline coordinates={[pos, sel.center]} strokeColor={C.acc} strokeWidth={3.5} lineDashPattern={[2, 8]} />}
        {data.obs.map(o => (
          <Marker key={o.id} coordinate={{ latitude: o.lat, longitude: o.lng }} title={CAT[o.category]?.label} description={new Date(o.observed_at).toLocaleString()} tracksViewChanges={!freezeMarkers}>
            <View style={s.obsPin}><Text style={{ fontSize: 12 }}>{CAT[o.category]?.icon}</Text></View>
          </Marker>
        ))}
        {pos && <Circle center={pos} radius={Math.max(5, acc || 10)} strokeWidth={0} fillColor="rgba(255,95,162,0.12)" />}
        {pos && <Marker coordinate={pos} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false} zIndex={1000}><View style={s.me} /></Marker>}
      </MapView>

      {/* top bar */}
      <View style={[s.topbar, { top: ins.top + 6 }]} pointerEvents="box-none">
        <View style={s.brand}><Text style={s.brandT}>get<Text style={{ color: C.acc }}>up!</Text></Text></View>
        <Pressable style={s.pill} onPress={() => setModal('wallet')}>
          <View style={s.lvl}><Text style={s.lvlT}>LV {lvl}</Text></View>
          <Text style={s.pillT}>{data.history.length ? `✳ ${Math.round(data.wallet.claude).toLocaleString()} · $${(data.wallet.openai + data.wallet.gemini).toFixed(2)}` : 'Wallet'}</Text>
        </Pressable>
      </View>
      {demo && <View style={[s.demo, { top: ins.top + 60 }]}><Text style={s.demoT}>DEMO · tap the map to teleport</Text></View>}
      <View style={[s.fabs, { top: ins.top + 64 }]}>
        <Pressable style={s.fab} onPress={() => pos && map.current?.animateCamera({ center: pos, pitch: 50, heading: 0, altitude: 900, zoom: 16.2 }, { duration: 800 })}><Text style={s.fabT}>◎</Text></Pressable>
        <Pressable style={s.fab} onPress={openReport}><Text style={s.fabT}>⚑</Text></Pressable>
        <Pressable style={s.fab} onPress={() => setPrivacyOpen(true)}><Text style={s.fabT}>⛨</Text></Pressable>
      </View>
      {toast && <View style={[s.toast, { top: ins.top + 110 }]} pointerEvents="none"><Text style={s.toastT}>{toast}</Text></View>}

      {/* bottom sheet */}
      <View style={[s.sheet, { paddingBottom: ins.bottom + 14 }]}>
        <View style={s.grab} />
        {!pos ? (
          <>
            <Text style={s.h2}>Finding you…</Text>
            <Text style={s.muted}>Waiting for GPS.</Text>
            <Btn ghost title="Use demo mode" onPress={() => setDemo(true)} />
          </>
        ) : sel && !collected.has(sel.id) ? (() => {
          const p = PROVIDERS[sel.provider], r = RAR[sel.rarity], d = dist(pos, sel.center), inside = d <= sel.radius;
          const toZone = Math.max(0, d - sel.radius);
          return (
            <>
              <View style={s.cardHead}>
                <Orb z={sel} size={50} />
                <View style={{ flex: 1 }}>
                  <Text style={[s.rar, { color: r.color }]}>{r.label} · {p.name}</Text>
                  <Text style={s.amt}>{p.fmt(sel.amount)}</Text>
                  <Text style={[s.muted, { marginTop: 0, fontSize: 13 }]}>{p.org} {p.kind}</Text>
                </View>
                <Pressable style={s.x} onPress={() => setSelId(null)}><Text style={{ color: '#fff' }}>✕</Text></Pressable>
              </View>
              <View style={s.stats}>
                <View style={s.stat}><Text style={s.statB}>{inside ? 'IN' : fmtDist(toZone)}</Text><Text style={s.statS}>{inside ? 'search zone' : 'to the zone'}</Text></View>
                <View style={s.stat}><Text style={s.statB}>{inside ? 0 : Math.max(1, Math.round(toZone / 80))} min</Text><Text style={s.statS}>walk</Text></View>
                <View style={s.stat}><Text style={s.statB}>{sel.radius} m</Text><Text style={s.statS}>search radius</Text></View>
              </View>
              <Text style={s.spot}>{sel.poi ? `Near ${sel.poi}. ` : ''}Hidden {sel.spot.text}. The exact spot appears only in the zone.</Text>
              {driving ? <View style={s.danger}><Text style={s.dangerT}>You're moving fast. Hunts pause in vehicles. Never hunt while driving.</Text></View>
                : inside ? <Btn go title="You're close. Start looking →" onPress={() => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium); setHunt(sel); }} />
                : demo ? <Btn go title="Walk me there (demo)" onPress={() => walkTo(sel.center)} />
                : <Btn go title="Walking route ↗" onPress={() => Linking.openURL(Platform.OS === 'ios'
                    ? `http://maps.apple.com/?daddr=${sel.center.latitude},${sel.center.longitude}&dirflg=w`
                    : `https://www.google.com/maps/dir/?api=1&destination=${sel.center.latitude},${sel.center.longitude}&travelmode=walking`)} />}
            </>
          );
        })() : (
          <>
            <Text style={s.h2}>Out of credits? <Text style={{ color: C.acc }}>Get up.</Text></Text>
            <Text style={s.muted}>{near.filter(n => n.d < 1000).length} rewards hidden within 1 km of you.</Text>
            {near.slice(0, 3).map(({ z, d }) => {
              const p = PROVIDERS[z.provider], r = RAR[z.rarity];
              return (
                <Pressable key={z.id} style={s.row} onPress={() => select(z.id)}>
                  <Orb z={z} size={32} />
                  <View style={{ flex: 1 }}>
                    <Text style={s.rowT}>{p.fmt(z.amount)} <Text style={{ color: r.color, fontSize: 12 }}>· {r.label}</Text></Text>
                    <Text style={s.rowS} numberOfLines={1}>{p.name} {p.kind}{z.poi ? ` · near ${z.poi}` : ''}</Text>
                  </View>
                  <Text style={s.rowD}>{fmtDist(d)}</Text>
                </Pressable>
              );
            })}
          </>
        )}
      </View>

      {hunt && <Modal animationType="fade" onRequestClose={() => setHunt(null)}>
        <Hunt zone={hunt} getPos={() => posRef.current} onExit={() => setHunt(null)} onFound={found} onReport={openReport} />
      </Modal>}

      {reveal && <Reveal {...reveal} onClose={() => setReveal(null)} onWallet={() => { setReveal(null); setModal('wallet'); }} />}

      {modal === 'wallet' && <Sheet onClose={() => setModal(null)}><Wallet data={data} /><Btn ghost title="Close" onPress={() => setModal(null)} /></Sheet>}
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
          <Image source={require('../assets/bunny.png')} style={{ width: 130, height: 150 }} resizeMode="contain" />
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
        <View key={k} style={s.tile}><Text style={[s.tileI, { color: p.color }]}>{p.glyph} {p.name}</Text><Text style={s.tileB}>{p.fmt(data.wallet[k])}</Text></View>))}</View>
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
        <Pressable key={c.id} onPress={() => { setCat(c.id); Haptics.selectionAsync(); }} style={[s.cat, cat === c.id && s.on]}>
          <Text style={{ fontSize: 22 }}>{c.icon}</Text><Text style={s.catT}>{c.label}</Text>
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
      <Li b="Camera:" t="live only during a hunt, and you always see it. No photo or video is recorded or uploaded." />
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
