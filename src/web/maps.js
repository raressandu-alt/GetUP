// Web stand-in for react-native-maps (laptop preview only). Same API surface the app uses,
// rendered with MapLibre GL vector tiles: smooth zoom / rotate / 3D tilt.
import React, { createContext, forwardRef, useContext, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { View } from 'react-native';
// MapLibre is loaded from its CDN build: its web worker doesn't survive Metro bundling.
let maplibregl = null;
const loadML = () => new Promise(res => {
  if (window.maplibregl) { maplibregl = window.maplibregl; return res(); }
  let sc = document.getElementById('mljs');
  if (!sc) { sc = document.createElement('script'); sc.id = 'mljs'; sc.src = 'https://unpkg.com/maplibre-gl@5.24.1/dist/maplibre-gl.js'; document.head.appendChild(sc); }
  sc.addEventListener('load', () => { maplibregl = window.maplibregl; res(); });
});

if (typeof document !== 'undefined' && !document.getElementById('mlcss')) {
  const l = document.createElement('link'); l.id = 'mlcss'; l.rel = 'stylesheet';
  l.href = 'https://unpkg.com/maplibre-gl@5.24.1/dist/maplibre-gl.css'; document.head.appendChild(l);
}
const Ctx = createContext(null);
const ll = c => [c.longitude, c.latitude];
let uid = 0;

function restyle(m) {
  const set = (id, p, v) => m.getLayer(id) && m.setPaintProperty(id, p, v);
  set('background', 'background-color', '#000000');
  set('water', 'fill-color', '#0B0D10'); set('landuse_park', 'fill-color', '#060807'); set('landuse_residential', 'fill-opacity', 0);
  set('highway_minor', 'line-color', '#1A1C20'); set('highway_major_inner', 'line-color', '#24272C'); set('highway_major_casing', 'line-color', '#2C3036');
  if (m.getLayer('building')) {
    m.setLayoutProperty('building', 'visibility', 'none');
    m.addLayer({ id: 'b3d', type: 'fill-extrusion', source: 'openmaptiles', 'source-layer': 'building', minzoom: 14, paint: {
      'fill-extrusion-color': '#0D0F12', 'fill-extrusion-opacity': 0.9,
      'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 8], 'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0] } });
  }
}

const MapView = forwardRef(function MapView({ style, initialCamera, onPress, children, scrollEnabled = true }, ref) {
  const div = useRef(null), mref = useRef(null), press = useRef(onPress);
  const [map, setMap] = useState(null);
  press.current = onPress;
  useEffect(() => {
    let m, dead = false;
    loadML().then(() => {
    if (dead) return;
    const c = initialCamera || {};
    m = new maplibregl.Map({
      container: div.current, style: 'https://tiles.openfreemap.org/styles/dark',
      center: ll(c.center || { latitude: 37.7596, longitude: -122.4269 }), zoom: c.zoom || 15, pitch: c.pitch || 0, bearing: c.heading || 0,
      interactive: scrollEnabled, attributionControl: scrollEnabled ? { compact: true } : false, maxPitch: 70,
    });
    mref.current = m;
    m.on('load', () => { restyle(m); setMap(m); });
    m.on('click', e => press.current?.({ nativeEvent: { coordinate: { latitude: e.lngLat.lat, longitude: e.lngLat.lng } } }));
    });
    return () => { dead = true; m?.remove(); };
  }, []);
  useImperativeHandle(ref, () => ({
    animateCamera: (cam, o = {}) => mref.current?.easeTo({
      ...(cam.center && { center: ll(cam.center) }), ...(cam.pitch != null && { pitch: cam.pitch }),
      ...(cam.heading != null && { bearing: cam.heading }), ...(cam.zoom != null && { zoom: cam.zoom }), duration: o.duration ?? 600,
    }),
    fitToCoordinates: (cs, o = {}) => {
      const b = new maplibregl.LngLatBounds(ll(cs[0]), ll(cs[0])); cs.forEach(c => b.extend(ll(c)));
      mref.current?.fitBounds(b, { padding: o.edgePadding || 60, maxZoom: 17, duration: 900 });
    },
  }));
  return (
    <View style={style}>
      <div ref={div} style={{ position: 'absolute', inset: 0 }} />
      {map && <Ctx.Provider value={map}>{children}</Ctx.Provider>}
    </View>
  );
});

export function Marker({ coordinate, children, onPress, zIndex, title }) {
  const map = useContext(Ctx);
  const [el] = useState(() => { const d = document.createElement('div'); d.style.cursor = 'pointer'; return d; });
  const mk = useRef(null), press = useRef(onPress); press.current = onPress;
  useEffect(() => {
    el.onclick = e => { e.stopPropagation(); press.current?.(); };
    if (title) el.title = title;
    mk.current = new maplibregl.Marker({ element: el }).setLngLat(ll(coordinate)).addTo(map);
    return () => { try { mk.current.remove(); } catch {} };
  }, [map]);
  useEffect(() => { mk.current?.setLngLat(ll(coordinate)); }, [coordinate.latitude, coordinate.longitude]);
  el.style.zIndex = zIndex ?? 0;
  return createPortal(children, el);
}

function useGeo(map, kind, geometry, paint) {
  const id = useRef('g' + ++uid).current;
  useEffect(() => {
    map.addSource(id, { type: 'geojson', data: { type: 'Feature', geometry } });
    if (kind === 'circle') {
      map.addLayer({ id: id + 'f', type: 'fill', source: id, paint: { 'fill-color': '#000', 'fill-opacity': 0 } });
    }
    map.addLayer({ id: id + 'l', type: 'line', source: id, layout: { 'line-cap': 'round' }, paint: { 'line-color': '#000' } });
    return () => { try { [id + 'f', id + 'l'].forEach(l => map.getLayer(l) && map.removeLayer(l)); map.getSource(id) && map.removeSource(id); } catch {} };
  }, [map]);
  useEffect(() => {
    try {
      map.getSource(id)?.setData({ type: 'Feature', geometry });
      for (const [k, v] of Object.entries(paint)) {
        const lid = k.startsWith('fill') ? id + 'f' : id + 'l';
        map.getLayer(lid) && map.setPaintProperty(lid, k, v);
      }
    } catch {}
  });
}
const rgba = c => { // '#RRGGBBAA' → [color, alpha]
  if (!c || c[0] !== '#' || c.length !== 9) return [c || '#000', 1];
  return [c.slice(0, 7), parseInt(c.slice(7), 16) / 255];
};
export function Circle({ center, radius, strokeColor, fillColor, strokeWidth = 1, lineDashPattern }) {
  const map = useContext(Ctx);
  const ring = [];
  for (let k = 0; k <= 48; k++) {
    const a = (k / 48) * 2 * Math.PI, dLat = (radius * Math.cos(a)) / 111320, dLng = (radius * Math.sin(a)) / (111320 * Math.cos(center.latitude * Math.PI / 180));
    ring.push([center.longitude + dLng, center.latitude + dLat]);
  }
  const [sc, so] = rgba(strokeColor), [fc, fo] = rgba(fillColor);
  useGeo(map, 'circle', { type: 'Polygon', coordinates: [ring] }, {
    'fill-color': fc, 'fill-opacity': fillColor?.startsWith('rgba') ? 1 : fo, 'line-color': sc, 'line-opacity': strokeWidth ? so : 0,
    'line-width': strokeWidth || 0.01, ...(lineDashPattern && { 'line-dasharray': [2, 3] }),
  });
  return null;
}
export function Polyline({ coordinates, strokeColor, strokeWidth = 2, lineDashPattern }) {
  const map = useContext(Ctx);
  useGeo(map, 'line', { type: 'LineString', coordinates: coordinates.map(ll) }, {
    'line-color': strokeColor, 'line-width': strokeWidth, ...(lineDashPattern && { 'line-dasharray': [0.2, 2.2] }),
  });
  return null;
}
export default MapView;
