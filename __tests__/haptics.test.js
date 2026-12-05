import { createHaptics } from '../src/haptics';

function fake({ fail = false } = {}) {
  const calls = [];
  const rec = name => arg => { calls.push([name, arg]); return fail ? Promise.reject(new Error('no motor')) : Promise.resolve(); };
  return {
    calls,
    impl: {
      ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy', Rigid: 'rigid' },
      NotificationFeedbackType: { Success: 'success' },
      impactAsync: rec('impact'), notificationAsync: rec('notify'), selectionAsync: rec('select'),
    },
  };
}
const make = (f, t = { v: 0 }) => createHaptics(f.impl, { now: () => t.v, wait: () => Promise.resolve() });

test('zoneEnter = one notification pulse', async () => {
  const f = fake(); await make(f).zoneEnter();
  expect(f.calls).toEqual([['notify', 'success']]);
});

test('zoneExit = two short pulses', async () => {
  const f = fake(); await make(f).zoneExit();
  expect(f.calls).toEqual([['impact', 'rigid'], ['impact', 'rigid']]);
});

test('objectPlaced = medium, objectInteract = heavy', async () => {
  const f = fake(); const h = make(f);
  await h.objectPlaced(); await h.objectInteract();
  expect(f.calls).toEqual([['impact', 'medium'], ['impact', 'heavy']]);
});

test('respects the Vibrations setting', async () => {
  const f = fake(); const h = make(f);
  h.setEnabled(false);
  await h.zoneEnter(); await h.zoneExit(); await h.objectPlaced(); await h.objectInteract();
  expect(f.calls).toHaveLength(0);
});

test('cooldown: repeated zoneEnter within 3 s vibrates once', async () => {
  const f = fake(); const t = { v: 0 }; const h = make(f, t);
  await h.zoneEnter(); t.v = 1000; await h.zoneEnter(); t.v = 3500; await h.zoneEnter();
  expect(f.calls).toHaveLength(2);
});

test('device without vibration: fails silently', async () => {
  const f = fake({ fail: true }); const h = make(f);
  await expect(h.zoneEnter()).resolves.toBeUndefined();
  await expect(h.zoneExit()).resolves.toBeUndefined();
  await expect(h.objectInteract()).resolves.toBeUndefined();
});
