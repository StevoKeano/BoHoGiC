// BoHoGiC zero-asset field feedback.
// Everything the micro-grid "sounds" like is synthesized on the spot from
// oscillators and haptic pulses — no sample assets, no network fetches.
// The acoustics workshop (AudioContext) and haptic channel (navigator) are
// injectable so the operations bunker can rehearse without hardware.

const HARVEST_SWELL_SEED_HZ = 392;
const HARVEST_HARMONIC_RATIOS = [1, 5 / 4, 3 / 2];
const HARVEST_SWELL_STEP_S = 0.07;
const HARVEST_TONE_DURATION_S = 0.18;

const DIVIDEND_CHIME_SEED_HZ = 523.25;
const TRIAD_RATIOS = [1, 5 / 4, 3 / 2];
const DIVIDEND_CHIME_STAGGER_S = 0.05;
const DIVIDEND_CHIME_DURATION_S = 0.32;

const BROWNOUT_SAG_TOP_HZ = 220;
const BROWNOUT_SAG_FLOOR_HZ = 55;
const BROWNOUT_HUM_TOP_HZ = 110;
const BROWNOUT_HUM_FLOOR_HZ = 40;
const BROWNOUT_SAG_DURATION_S = 0.6;

const FRICTION_TICK_HZ = 170;
const FRICTION_TICK_DURATION_S = 0.04;
const FRICTION_TICK_STAGGER_S = 0.12;

export function createAudioSynth({ AudioContextClass, navigatorObj } = {}) {
  const WorkshopClass =
    AudioContextClass ?? globalThis.AudioContext ?? globalThis.webkitAudioContext;
  const hapticChannel = navigatorObj ?? globalThis.navigator;

  let workshop = null;
  let muted = false;

  // Chromium grumbles when the acoustics workshop wakes or the actuator twitches
  // before the steward has laid a hand on the console — stay asleep until the
  // user-activation ledger reports a gesture, unless the workshop already hums
  function firstGesturePending() {
    const activationLedger = hapticChannel && hapticChannel.userActivation;
    if (!activationLedger || activationLedger.hasBeenActive !== false) return false;
    return !(workshop && workshop.state === 'running');
  }

  function powerUpWorkshop() {
    if (firstGesturePending()) return workshop;
    if (!workshop && typeof WorkshopClass === 'function') {
      workshop = new WorkshopClass();
    }
    return workshop;
  }

  function unlock() {
    const shop = powerUpWorkshop();
    if (shop && shop.state === 'suspended' && typeof shop.resume === 'function') {
      shop.resume();
    }
  }

  function setMuted(flag) {
    muted = Boolean(flag);
  }

  function isMuted() {
    return muted;
  }

  function sendHapticPulse(pattern) {
    if (muted || firstGesturePending()) return;
    if (hapticChannel && typeof hapticChannel.vibrate === 'function') {
      try {
        hapticChannel.vibrate(pattern);
      } catch {
        // a stubborn haptic actuator never stalls the feedback loop
      }
    }
  }

  function scheduleTone(shop, { type, startHz, endHz, offset, duration, peakGain }) {
    const opensAt = shop.currentTime + offset;
    const closesAt = opensAt + duration;
    const oscillator = shop.createOscillator();
    const envelope = shop.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(startHz, opensAt);
    if (Number.isFinite(endHz) && endHz !== startHz) {
      oscillator.frequency.linearRampToValueAtTime(endHz, closesAt);
    }
    envelope.gain.setValueAtTime(0.0001, opensAt);
    envelope.gain.linearRampToValueAtTime(peakGain, opensAt + duration * 0.3);
    envelope.gain.linearRampToValueAtTime(0.0001, closesAt);
    oscillator.connect(envelope);
    envelope.connect(shop.destination);
    oscillator.start(opensAt);
    oscillator.stop(closesAt + 0.01);
  }

  function playHarvest() {
    if (muted) return;
    const shop = powerUpWorkshop();
    if (shop) {
      HARVEST_HARMONIC_RATIOS.forEach((ratio, voice) => {
        scheduleTone(shop, {
          type: voice % 2 === 0 ? 'triangle' : 'sine',
          startHz: HARVEST_SWELL_SEED_HZ * ratio,
          offset: voice * HARVEST_SWELL_STEP_S,
          duration: HARVEST_TONE_DURATION_S,
          peakGain: 0.25,
        });
      });
    }
    sendHapticPulse([25, 30, 40]);
  }

  function playDividend() {
    if (muted) return;
    const shop = powerUpWorkshop();
    if (shop) {
      TRIAD_RATIOS.forEach((ratio, voice) => {
        scheduleTone(shop, {
          type: 'sine',
          startHz: DIVIDEND_CHIME_SEED_HZ * ratio,
          offset: voice * DIVIDEND_CHIME_STAGGER_S,
          duration: DIVIDEND_CHIME_DURATION_S,
          peakGain: 0.2,
        });
      });
    }
    sendHapticPulse([15]);
  }

  function playBrownout() {
    if (muted) return;
    const shop = powerUpWorkshop();
    if (shop) {
      scheduleTone(shop, {
        type: 'sawtooth',
        startHz: BROWNOUT_SAG_TOP_HZ,
        endHz: BROWNOUT_SAG_FLOOR_HZ,
        offset: 0,
        duration: BROWNOUT_SAG_DURATION_S,
        peakGain: 0.3,
      });
      scheduleTone(shop, {
        type: 'sawtooth',
        startHz: BROWNOUT_HUM_TOP_HZ,
        endHz: BROWNOUT_HUM_FLOOR_HZ,
        offset: 0.05,
        duration: BROWNOUT_SAG_DURATION_S,
        peakGain: 0.22,
      });
    }
    sendHapticPulse([120, 60, 120]);
  }

  function playPermitFriction() {
    if (muted) return;
    const shop = powerUpWorkshop();
    if (shop) {
      for (let tick = 0; tick < 2; tick += 1) {
        scheduleTone(shop, {
          type: 'square',
          startHz: FRICTION_TICK_HZ,
          offset: tick * FRICTION_TICK_STAGGER_S,
          duration: FRICTION_TICK_DURATION_S,
          peakGain: 0.12,
        });
      }
    }
    sendHapticPulse([40, 80, 40]);
  }

  return {
    unlock,
    setMuted,
    isMuted,
    sendHapticPulse,
    playHarvest,
    playDividend,
    playBrownout,
    playPermitFriction,
  };
}
