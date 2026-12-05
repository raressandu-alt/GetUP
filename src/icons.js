// Line icons (no emoji anywhere in the app).
import React from 'react';
import Svg, { Path, Circle } from 'react-native-svg';

const I = ({ size = 22, color = '#F3F4EF', sw = 1.9, children }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">{children}</Svg>
);
export const IconLocate = p => <I {...p}><Circle cx="12" cy="12" r="4" /><Circle cx="12" cy="12" r="8" /><Path d="M12 2v3M12 19v3M2 12h3M19 12h3" /></I>;
export const IconFlag = p => <I {...p}><Path d="M5 21V4M5 4h11l-2 4 2 4H5" /></I>;
export const IconGear = p => <I {...p}><Circle cx="12" cy="12" r="3" /><Path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></I>;
export const IconClose = p => <I {...p}><Path d="M6 6l12 12M18 6L6 18" /></I>;
export const IconPlus = p => <I {...p}><Path d="M12 5v14M5 12h14" /></I>;
export const IconMinus = p => <I {...p}><Path d="M5 12h14" /></I>;
export const IconArrow = p => <I {...p}><Path d="M4 12h15M13 6l6 6-6 6" /></I>;
export const IconCamera = p => <I {...p}><Path d="M4 8h3l2-3h6l2 3h3v11H4z" /><Circle cx="12" cy="13" r="3.5" /></I>;
