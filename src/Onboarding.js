// Welcome & get-started carousel (layout after Any Distance's welcome screen):
// teal glow, logo badge, Blender-rendered stage with the bunny running laps, title, dots, white Start pill.
// The phone on the stage has a transparent screen; a live native map sits behind it.
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Image, Pressable, Animated, PanResponder, StyleSheet, useWindowDimensions, Platform } from 'react-native';
import MapView, { Circle, Polyline, Marker } from 'react-native-maps';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { C, F, ANDROID_MAP_STYLE } from './theme';
import { offset, DEMO_START } from './core';
import SCREEN from '../assets/stage/screen.json';

import FRAMES from '../assets/stage/frames';
import { IconArrow } from './icons';

// Plays the Blender loop. All frames stay mounted (decoded once) and only the current one is visible,
// which avoids the flicker of swapping an Image source every frame.
function RunningStage({ size }) {
  const [f, setF] = useState(0);
  useEffect(() => { const iv = setInterval(() => setF(x => (x + 1) % FRAMES.length), 1000 / 24); return () => clearInterval(iv); }, []);
  return FRAMES.map((src, k) => (
    <Image key={k} source={src} style={[StyleSheet.absoluteFill, { width: size, height: size, opacity: k === f ? 1 : 0 }]} resizeMode="contain" fadeDuration={0} />
  ));
}

const SLIDES = [
  { a: 'Out of credits?', b: 'Get up.', p: 'Claude, OpenAI and Gemini credits are hidden all around your city.' },
  { a: 'Walk into', b: 'the zone', p: 'Pick a reward on the map. The exact spot stays secret until you get there.' },
  { a: 'Step into a', b: 'pink circle', p: 'Open the camera, scan around, find the small glowing dot. Your phone vibrates when it is on screen.' },
  { a: "Collect'em all", b: 'Common to Legendary', p: 'Fill your wallet, level up, then get back to building.' },
  { a: 'Map your city', b: 'while you hunt', p: 'Optional: flag potholes, construction and closures. No photos are stored.' },
];

// a few fake zones for the live mini-map on the stage phone
// pink reward circles, same look as the real map
const MINI = [
  { c: offset(DEMO_START, 230, 20), r: 80 },
  { c: offset(DEMO_START, 300, 250), r: 65 },
  { c: offset(DEMO_START, 260, 135), r: 55 },
];

function MiniMap() {
  const ref = useRef(null);
  useEffect(() => { // slow orbit = the screen feels alive, not a picture
    let h = 0;
    const tick = () => { h = (h + 25) % 360; ref.current?.animateCamera({ heading: h, pitch: 0, center: DEMO_START, altitude: 1500, zoom: 15.2 }, { duration: 3900 }); };
    const t0 = setTimeout(tick, 600); const iv = setInterval(tick, 4000);
    return () => { clearTimeout(t0); clearInterval(iv); };
  }, []);
  return (
    <MapView
      ref={ref} style={StyleSheet.absoluteFill} pointerEvents="none"
      initialCamera={{ center: DEMO_START, pitch: 0, heading: 0, altitude: 1500, zoom: 15.2 }}
      userInterfaceStyle="dark" mapType={Platform.OS === 'ios' ? 'mutedStandard' : 'standard'}
      customMapStyle={Platform.OS === 'android' ? ANDROID_MAP_STYLE : undefined}
      showsBuildings={false} showsPointsOfInterest={false} showsCompass={false} toolbarEnabled={false}
      scrollEnabled={false} zoomEnabled={false} rotateEnabled={false} pitchEnabled={false}
    >
      {MINI.map((z, i) => <Circle key={i} center={z.c} radius={z.r} strokeColor="rgba(255,95,162,0.95)" fillColor={i === 0 ? 'rgba(255,95,162,0.55)' : 'rgba(255,95,162,0.38)'} strokeWidth={1.5} />)}
      <Polyline coordinates={[DEMO_START, offset(DEMO_START, 130, 10), MINI[0].c]} strokeColor="#FFFFFF" strokeWidth={2.5} lineDashPattern={[3, 5]} />
      <Marker coordinate={DEMO_START} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false}>
        <View style={s.dot} />
      </Marker>
    </MapView>
  );
}

export default function Onboarding({ onDone, onPrivacy, onSafety, returning = false }) {
  const { width, height } = useWindowDimensions();
  const ins = useSafeAreaInsets();
  const [i, setI] = useState(0);
  const text = useRef(new Animated.Value(1)).current;
  const iRef = useRef(0);

  const go = n => {
    n = Math.max(0, Math.min(SLIDES.length - 1, n));
    if (n === iRef.current) return;
    Haptics.selectionAsync();
    Animated.parallel([
      Animated.sequence([
        Animated.timing(text, { toValue: 0, duration: 120, useNativeDriver: true }),
        Animated.timing(text, { toValue: 1, duration: 320, useNativeDriver: true }),
      ]),
    ]).start();
    setTimeout(() => { iRef.current = n; setI(n); }, 120);
  };
  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => !returning && Math.abs(g.dx) > 16 && Math.abs(g.dx) > Math.abs(g.dy),
    onPanResponderRelease: (_, g) => { if (g.dx < -40) go(iRef.current + 1); else if (g.dx > 40) go(iRef.current - 1); },
  })).current;

  // stage = square render; size it to the space left after the copy block
  const stage = Math.min(width, height - ins.top - 420, 520);
  const [tl, tr, br, bl] = SCREEN.corners;
  const hole = {
    left: stage * Math.min(tl[0], bl[0]) - 1, top: stage * tl[1] - 1,
    width: stage * (Math.max(tr[0], br[0]) - Math.min(tl[0], bl[0])) + 2, height: stage * (bl[1] - tl[1]) + 2,
  };
  hole.borderRadius = (SCREEN.radius || 0.1) * hole.width;
  const u = hole.width / 100; // 1 unit = 1% of the screen width
  const sl = SLIDES[i], last = i === SLIDES.length - 1;
  const textStyle = { opacity: text, transform: [{ translateY: text.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }] };

  return (
    <View style={s.root} {...pan.panHandlers}>
      <LinearGradient colors={['#FF2E86', '#C2125F', '#3A0A20', '#000']} locations={[0, 0.28, 0.56, 0.72]} style={StyleSheet.absoluteFill} />
      <LinearGradient colors={['rgba(255,170,210,0.55)', 'transparent']} start={{ x: 1, y: 0 }} end={{ x: 0.35, y: 0.38 }} style={StyleSheet.absoluteFill} />
      <LinearGradient colors={['rgba(123,92,255,0.35)', 'transparent']} start={{ x: 0, y: 0.05 }} end={{ x: 0.5, y: 0.3 }} style={StyleSheet.absoluteFill} />

      <View style={[s.top, { paddingTop: ins.top + 8 }]}>
        <Pressable onPress={() => onDone(true)} hitSlop={12}><Text style={s.link}>Demo mode</Text></Pressable>
        <View style={s.badge}><Image source={require('../assets/logo-white.png')} style={{ width: 30, height: 20 }} resizeMode="contain" /></View>
        <View style={{ width: 88 }} />
      </View>

      <View style={{ width: stage, height: stage, alignSelf: 'center' }}>
        <View style={[s.hole, hole]}>
          <MiniMap />
          {/* phone UI, laid out in % of the screen so it always fits the rendered phone */}
          <View pointerEvents="none" style={{ position: 'absolute', left: 6 * u, right: 6 * u, top: 15 * u, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 * u, backgroundColor: 'rgba(10,11,13,0.85)', borderRadius: 4 * u, paddingHorizontal: 3 * u, paddingVertical: 1.5 * u }}>
              <Image source={require('../assets/logo.png')} style={{ width: 9 * u, height: 6 * u }} resizeMode="contain" />
              <Image source={require('../assets/wordmark-white.png')} style={{ width: 30 * u, height: 4.6 * u }} resizeMode="contain" />
            </View>
            <View style={{ backgroundColor: C.acc, borderRadius: 9 * u, paddingHorizontal: 3 * u, paddingVertical: 1 * u }}>
              <Text style={{ color: C.ink, fontFamily: F.m7, fontSize: 5 * u }}>LV 3</Text>
            </View>
          </View>
          <View pointerEvents="none" style={{ position: 'absolute', left: 5 * u, right: 5 * u, bottom: 6 * u, backgroundColor: 'rgba(19,21,25,0.94)', borderRadius: 7 * u, padding: 5 * u, borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)' }}>
            <Text style={{ color: '#4CC3FF', fontFamily: F.m7, fontSize: 4.6 * u, letterSpacing: 0.4 * u }}>RARE - CLAUDE</Text>
            <Text style={{ color: '#fff', fontFamily: F.d8, fontSize: 11 * u, marginTop: 0.5 * u }}>500 credits</Text>
            <Text style={{ color: '#8D939C', fontFamily: F.d5, fontSize: 5 * u }}>You are inside the circle</Text>
            <View style={{ marginTop: 4 * u, backgroundColor: C.acc, borderRadius: 10 * u, paddingVertical: 3.2 * u, alignItems: 'center' }}>
              <Text style={{ color: '#fff', fontFamily: F.d8, fontSize: 7 * u }}>Start searching!</Text>
            </View>
          </View>
        </View>
        <RunningStage size={stage} />
      </View>

      <View style={[s.copy, { paddingBottom: ins.bottom + 14 }]}>
        <Animated.View style={textStyle}>
          <Text style={s.h1}>{sl.a}{'\n'}<Text style={i === 0 || i === 3 ? { color: C.acc } : null}>{sl.b}</Text></Text>
          <Text style={s.p}>{sl.p}</Text>
        </Animated.View>
        <View style={[s.dots, returning && { opacity: 0 }]} pointerEvents={returning ? 'none' : 'auto'}>
          {SLIDES.map((_, k) => <Pressable key={k} onPress={() => go(k)} hitSlop={8}><View style={[s.dotI, k === i && s.dotOn]} /></Pressable>)}
        </View>
        <Pressable onPress={() => (returning || last ? onDone(false) : go(i + 1))} style={({ pressed }) => [s.start, pressed && { transform: [{ scale: 0.96 }] }]}>
          <Text style={s.startT}>{last && !returning ? 'Get up' : 'Start'}</Text><IconArrow color={C.ink} size={24} sw={2.6} />
        </Pressable>
        {last ? <Pressable onPress={() => onDone(true)} hitSlop={8}><Text style={s.small}>No GPS? Try demo mode</Text></Pressable> : <View style={{ height: 22 }} />}
        <View style={s.legal}>
          <Pressable onPress={onPrivacy}><Text style={s.legalT}>Privacy</Text></Pressable>
          <View style={s.sep} />
          <Pressable onPress={onSafety}><Text style={s.legalT}>Safety rules</Text></Pressable>
        </View>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 22 },
  link: { color: '#fff', fontFamily: F.d7, fontSize: 16, width: 88 },
  badge: { width: 46, height: 72, borderWidth: 3, borderColor: '#fff', borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  badgeT: { color: '#fff', fontFamily: F.d8, fontSize: 28, letterSpacing: -1 },
  hole: { position: 'absolute', overflow: 'hidden', borderRadius: 14, backgroundColor: '#0A0C0E' },
  dot: { width: 14, height: 14, borderRadius: 7, backgroundColor: C.acc, borderWidth: 3, borderColor: C.ink },
  copy: { flex: 1, justifyContent: 'flex-end', alignItems: 'center', paddingHorizontal: 26 },
  h1: { color: '#fff', fontFamily: F.d8, fontSize: 42, lineHeight: 44, letterSpacing: -1.4, textAlign: 'center' },
  p: { color: '#E4E6E2', fontFamily: F.d5, fontSize: 17, lineHeight: 23, textAlign: 'center', marginTop: 12, maxWidth: 340, alignSelf: 'center', minHeight: 46 },
  dots: { flexDirection: 'row', gap: 10, marginTop: 20, marginBottom: 22 },
  dotI: { width: 9, height: 9, borderRadius: 5, backgroundColor: 'rgba(255,255,255,0.35)' },
  dotOn: { backgroundColor: '#fff', width: 22 },
  start: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#fff', paddingVertical: 13, paddingHorizontal: 30, borderRadius: 999 },
  startT: { color: C.ink, fontFamily: F.d8, fontSize: 21 },
  arrow: { color: C.ink, fontFamily: F.d8, fontSize: 24, marginTop: -2 },
  small: { color: 'rgba(255,255,255,0.6)', fontFamily: F.d7, fontSize: 13, marginTop: 6, height: 22 },
  legal: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 10 },
  legalT: { color: '#fff', fontFamily: F.d7, fontSize: 14 },
  sep: { width: 1, height: 14, backgroundColor: 'rgba(255,255,255,0.3)' },
});
