# GetUP!

**Out of AI credits? Get up.** A location-based game for people who build with AI: walk into a pink circle on the map, open the camera, find the glowing dot on the street, and earn Claude / OpenAI / Gemini credits.

Expo (React Native, SDK 58) app.

## Run
```
npm install
npx expo start          # scan the QR with Expo Go
npx expo start --web    # laptop preview (MapLibre stand-in for native maps)
npm test                # zone hysteresis + haptics unit tests
```
Published preview (Expo Go): `exp://u.expo.dev/ed4f619b-8115-4860-a25b-c1994acdfd11?channel-name=production`

## Structure
- `App.js`: fonts, saved data, onboarding vs map
- `src/Onboarding.js`: welcome screens (Blender-rendered stage, live map inside the phone)
- `src/Main.js`: black map with pink reward circles, "Start searching!" button, wallet, reports, settings
- `src/Hunt.js`: camera hunt for the glowing dot (compass + gyro), bunny placement, reward
- `src/zone.js`: zone enter/exit with hysteresis + cooldown
- `src/haptics.js`: HapticsManager (zoneEnter / zoneExit / objectPlaced / objectInteract)
- `src/core.js`: geo math, reward economy, zone generation, storage
- `blender/stage.py`: renders the onboarding animation (`Blender -b -P blender/stage.py -- assets/3d/bunny.glb assets/stage`)
- `assets/3d/bunny.glb`: mascot 3D model (generated with Higgsfield)

Prototype: credit values are demo values, no backend, no real redemption yet.
