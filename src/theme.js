export const C = {
  ink: '#0A0B0D', panel: '#131519', panel2: '#1B1E23', line: '#262A31',
  text: '#F3F4EF', muted: '#8D939C', acc: '#FF5FA2', acc2: '#7B5CFF', teal: '#0B6F72',
  hot: '#FF4D2E', cold: '#3B82F6', warn: '#FFB020',
};
export const F = {
  d5: 'BricolageGrotesque_500Medium', d7: 'BricolageGrotesque_700Bold', d8: 'BricolageGrotesque_800ExtraBold',
  m5: 'JetBrainsMono_500Medium', m7: 'JetBrainsMono_700Bold',
};
// Apple Maps uses dark mode natively; this style darkens Google Maps on Android to match.
export const ANDROID_MAP_STYLE = [
  { elementType: 'geometry', stylers: [{ color: '#0e1114' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#6e7781' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#0a0b0d' }] },
  { featureType: 'poi', elementType: 'labels', stylers: [{ visibility: 'off' }] },
  { featureType: 'poi.park', elementType: 'geometry', stylers: [{ color: '#0f1f1a' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#22272d' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#2f363e' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#0b2a30' }] },
];
