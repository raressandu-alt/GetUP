// Codex reward coin: Blender-rendered spin loop (blender/coin.py). All frames stay mounted
// (decoded once); only the current one is visible -> smooth, no flicker.
import React, { useEffect, useState } from 'react';
import { Image, View, StyleSheet } from 'react-native';
import FRAMES from '../assets/coin/frames';

export default function SpinningCoin({ size = 160, fps = 24 }) {
  const [f, setF] = useState(0);
  useEffect(() => { const iv = setInterval(() => setF(x => (x + 1) % FRAMES.length), 1000 / fps); return () => clearInterval(iv); }, [fps]);
  return (
    <View style={{ width: size, height: size }}>
      {FRAMES.map((src, k) => (
        <Image key={k} source={src} fadeDuration={0} resizeMode="contain"
          style={[StyleSheet.absoluteFill, { width: size, height: size, opacity: k === f ? 1 : 0 }]} />
      ))}
    </View>
  );
}
