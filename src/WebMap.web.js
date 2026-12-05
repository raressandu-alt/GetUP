// Laptop preview: same map page in an iframe.
import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import { View } from 'react-native';
import { mapHtml } from './mapHtml';

const WebMap = forwardRef(function WebMap({ style, initialCenter, state, onPress, onReady, onDrag }, ref) {
  const fr = useRef(null); const ready = useRef(false); const st = useRef(state); st.current = state;
  const html = useMemo(() => mapHtml(initialCenter), []);
  const post = m => fr.current?.contentWindow?.postMessage(JSON.stringify(m), '*');
  useEffect(() => { if (ready.current) post({ type: 'state', ...state }); }, [state]);
  useEffect(() => {
    const h = e => {
      if (e.source !== fr.current?.contentWindow) return;
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.type === 'ready') { ready.current = true; post({ type: 'state', ...st.current }); onReady?.(); }
      else if (m.type === 'press') onPress?.({ latitude: m.latitude, longitude: m.longitude }, m.zoneId);
      else if (m.type === 'drag') onDrag?.();
    };
    window.addEventListener('message', h); return () => window.removeEventListener('message', h);
  }, [onPress, onReady, onDrag]);
  useImperativeHandle(ref, () => ({
    animateCamera: (cam, o = {}) => cam.center && post({ type: 'camera', center: cam.center, zoom: cam.zoom, duration: o.duration }),
    fitToCoordinates: (coords, o = {}) => post({ type: 'fit', coords, padding: o.edgePadding }),
  }));
  return <View style={style}><iframe ref={fr} srcDoc={html} style={{ border: 0, width: '100%', height: '100%' }} /></View>;
});
export default WebMap;
