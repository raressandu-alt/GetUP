import React, { useEffect, useState } from 'react';
import { View, Modal, Pressable, Text, StyleSheet } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useFonts, BricolageGrotesque_500Medium, BricolageGrotesque_700Bold, BricolageGrotesque_800ExtraBold } from '@expo-google-fonts/bricolage-grotesque';
import { JetBrainsMono_500Medium, JetBrainsMono_700Bold } from '@expo-google-fonts/jetbrains-mono';
import Onboarding from './src/Onboarding';
import Main, { Privacy } from './src/Main';
import { loadAll, save } from './src/core';
import { C, F } from './src/theme';

// App-wide: show errors on screen instead of a blank white page.
class Boundary extends React.Component {
  state = { err: null };
  static getDerivedStateFromError(err) { return { err }; }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <View style={{ flex: 1, backgroundColor: '#0A0B0D', padding: 28, justifyContent: 'center' }}>
        <Text style={{ color: '#F3F4EF', fontSize: 24, fontWeight: '800' }}>Something went wrong</Text>
        <Text selectable style={{ color: '#FF5FA2', fontSize: 12, marginTop: 12 }}>{String(this.state.err?.message || this.state.err)}</Text>
        <Pressable onPress={() => { this.setState({ err: null }); this.props.onReset?.(); }} style={{ marginTop: 24, height: 54, borderRadius: 16, backgroundColor: '#FF5FA2', alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: '#0A0B0D', fontSize: 17, fontWeight: '800' }}>Back to the map</Text>
        </Pressable>
      </View>
    );
  }
}

export default function App() {
  const [fonts] = useFonts({ BricolageGrotesque_500Medium, BricolageGrotesque_700Bold, BricolageGrotesque_800ExtraBold, JetBrainsMono_500Medium, JetBrainsMono_700Bold });
  const [data, setData] = useState(null);
  const [demo, setDemo] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [safety, setSafety] = useState(false);
  const [showIntro, setShowIntro] = useState(true); // welcome screens on every launch
  useEffect(() => { loadAll().then(setData); }, []);
  if (!fonts || !data) return <View style={{ flex: 1, backgroundColor: '#07181B' }} />;

  const patch = p => setData(d => { const n = { ...d, ...p }; Object.keys(p).forEach(k => save(k, n[k])); return n; });
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Boundary onReset={() => setShowIntro(false)}>
      {showIntro || !data.onboarded ? (
        <>
          <Onboarding
            onDone={d => { setDemo(d); setShowIntro(false); patch({ onboarded: true }); }}
            returning={data.onboarded}
            onPrivacy={() => setPrivacyOpen(true)} onSafety={() => setSafety(true)} />
          {privacyOpen && <Modal transparent animationType="slide" onRequestClose={() => setPrivacyOpen(false)}>
            <Pressable style={s.back} onPress={() => setPrivacyOpen(false)} />
            <View style={s.card}><Privacy data={data} patch={patch} onDone={() => setPrivacyOpen(false)} /></View>
          </Modal>}
        </>
      ) : (
        <Main data={data} setData={setData} startDemo={demo} privacyOpen={privacyOpen} setPrivacyOpen={setPrivacyOpen} />
      )}
      </Boundary>
      {safety && <Modal transparent animationType="slide" onRequestClose={() => setSafety(false)}>
        <Pressable style={s.back} onPress={() => setSafety(false)} />
        <View style={s.card}>
          <Text style={s.h}>Safety rules</Text>
          {['Rewards are only placed where anyone can stand: sidewalks, parks, plazas.', 'Never trespass, climb anything, or enter private property.', 'Look up from your screen when crossing streets.', 'Hunts pause at vehicle speed. Never hunt while driving.'].map(t => <Text key={t} style={s.li}>• {t}</Text>)}
          <Pressable style={s.btn} onPress={() => setSafety(false)}><Text style={s.btnT}>Got it</Text></Pressable>
        </View>
      </Modal>}
    </SafeAreaProvider>
  );
}
const s = StyleSheet.create({
  back: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.55)' },
  card: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: C.panel, borderTopLeftRadius: 26, borderTopRightRadius: 26, padding: 20, paddingBottom: 40 },
  h: { color: C.text, fontFamily: F.d8, fontSize: 24, marginBottom: 6 },
  li: { color: '#C9CDD3', fontFamily: F.d5, fontSize: 15, lineHeight: 21, marginTop: 6 },
  btn: { height: 54, borderRadius: 16, backgroundColor: C.acc, alignItems: 'center', justifyContent: 'center', marginTop: 16 },
  btnT: { color: C.ink, fontFamily: F.d8, fontSize: 17 },
});
