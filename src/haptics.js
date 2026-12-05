// HapticsManager: every vibration in the app goes through here.
// Respects the user's "Vibrations" setting, rate-limits each pattern, and fails silently
// on devices without a vibration motor (expo-haptics rejects → swallowed).
import * as Haptics from 'expo-haptics';

const COOLDOWN = { zoneEnter: 3000, zoneExit: 3000, objectPlaced: 600, objectInteract: 600, success: 600, select: 60, dot: 120 };

export function createHaptics(impl = Haptics, { now = () => Date.now(), wait = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  let enabled = true;
  const last = {};
  const safe = p => { try { return Promise.resolve(p).catch(() => {}); } catch { return Promise.resolve(); } };
  const gate = key => {
    if (!enabled) return false;
    const t = now();
    if (t - (last[key] ?? -Infinity) < (COOLDOWN[key] ?? 0)) return false;
    last[key] = t; return true;
  };
  return {
    setEnabled(v) { enabled = !!v; },
    get enabled() { return enabled; },
    /** entering a zone: one notification pulse */
    zoneEnter() { if (gate('zoneEnter')) return safe(impl.notificationAsync(impl.NotificationFeedbackType.Success)); },
    /** leaving a zone: two short pulses (distinct from enter) */
    async zoneExit() {
      if (!gate('zoneExit')) return;
      await safe(impl.impactAsync(impl.ImpactFeedbackStyle.Rigid));
      await wait(140);
      await safe(impl.impactAsync(impl.ImpactFeedbackStyle.Rigid));
    },
    /** object placed in the scene: medium confirmation */
    objectPlaced() { if (gate('objectPlaced')) return safe(impl.impactAsync(impl.ImpactFeedbackStyle.Medium)); },
    /** touching / reaching the object: strong */
    objectInteract() { if (gate('objectInteract')) return safe(impl.impactAsync(impl.ImpactFeedbackStyle.Heavy)); },
    /** slow "the dot is on your screen" pulse; strength 0..1 */
    dotPulse(strength = 0) { if (gate('dot')) return safe(impl.impactAsync(strength > 0.6 ? impl.ImpactFeedbackStyle.Medium : impl.ImpactFeedbackStyle.Light)); },
    success() { if (gate('success')) return safe(impl.notificationAsync(impl.NotificationFeedbackType.Success)); },
    select() { if (gate('select')) return safe(impl.selectionAsync()); },
  };
}

// app-wide instance
export const HapticsManager = createHaptics();
