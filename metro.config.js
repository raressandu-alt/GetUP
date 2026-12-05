const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');
const config = getDefaultConfig(__dirname);
// Laptop preview: swap native maps for a MapLibre web stand-in.
const orig = config.resolver.resolveRequest;
config.resolver.resolveRequest = (ctx, name, platform) => {
  if (platform === 'web' && name === 'react-native-maps') return { type: 'sourceFile', filePath: path.resolve(__dirname, 'src/web/maps.js') };
  return (orig || ctx.resolveRequest)(ctx, name, platform);
};
module.exports = config;
