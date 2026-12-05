// Main map = MapLibre in a WebView (see mapHtml.js). Same imperative API the screen used before.
import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import { WebView } from 'react-native-webview';
import { mapHtml } from './mapHtml';

const WebMap = forwardRef(function WebMap({ style, initialCenter, state, onPress, onReady, onDrag }, ref) {
  const wv = useRef(null);
  const ready = useRef(false);
  const html = useMemo(() => mapHtml(initialCenter), []);   // load once
  const post = m => wv.current?.postMessage(JSON.stringify(m));
  useEffect(() => { if (ready.current) post({ type: 'state', ...state }); }, [state]);
  useImperativeHandle(ref, () => ({
    animateCamera: (cam, o = {}) => cam.center && post({ type: 'camera', center: cam.center, zoom: cam.zoom, duration: o.duration }),
    fitToCoordinates: (coords, o = {}) => post({ type: 'fit', coords, padding: o.edgePadding }),
  }));
  return (
    <WebView
      ref={wv} style={[{ backgroundColor: '#000' }, style]} originWhitelist={['*']} source={{ html, baseUrl: 'https://getup.local/' }}
      scrollEnabled={false} bounces={false} overScrollMode="never" javaScriptEnabled domStorageEnabled
      setSupportMultipleWindows={false} allowsInlineMediaPlayback
      onMessage={e => {
        let m; try { m = JSON.parse(e.nativeEvent.data); } catch { return; }
        if (m.type === 'ready') { ready.current = true; post({ type: 'state', ...state }); onReady?.(); }
        else if (m.type === 'press') onPress?.({ latitude: m.latitude, longitude: m.longitude }, m.zoneId);
        else if (m.type === 'drag') onDrag?.();
      }}
    />
  );
});
export default WebMap;
