import test from 'node:test';
import assert from 'node:assert/strict';
import { createAudioSynth } from '../src/audio-synth.js';

// --- rehearsal rigs: recording workshop acoustics + haptics ----------------------

function makeAudioRig({ state = 'running', currentTime = 0 } = {}) {
  const builtContexts = [];
  const hapticPulses = [];

  class MockAudioContext {
    constructor() {
      builtContexts.push(this);
      this.state = state;
      this.currentTime = currentTime;
      this.destination = { role: 'master-bus' };
      this.oscillators = [];
      this.envelopes = [];
      this.resumeCalls = 0;
    }
    resume() {
      this.resumeCalls += 1;
      this.state = 'running';
      return Promise.resolve();
    }
    createOscillator() {
      const osc = {
        type: 'sine',
        frequencyEvents: [],
        starts: [],
        stops: [],
        connections: [],
      };
      osc.frequency = {
        value: 440,
        setValueAtTime: (v, t) => {
          osc.frequencyEvents.push({ kind: 'set', v, t });
        },
        linearRampToValueAtTime: (v, t) => {
          osc.frequencyEvents.push({ kind: 'ramp', v, t });
        },
        exponentialRampToValueAtTime: (v, t) => {
          osc.frequencyEvents.push({ kind: 'exp', v, t });
        },
      };
      osc.start = (t) => osc.starts.push(t);
      osc.stop = (t) => osc.stops.push(t);
      osc.connect = (target) => osc.connections.push(target);
      this.oscillators.push(osc);
      return osc;
    }
    createGain() {
      const envelope = {
        gain: {
          value: 1,
          setValueAtTime: () => {},
          linearRampToValueAtTime: () => {},
        },
        connections: [],
        connect: (target) => envelope.connections.push(target),
      };
      this.envelopes.push(envelope);
      return envelope;
    }
  }

  const navigatorObj = {
    vibrate: (pattern) => {
      hapticPulses.push(pattern);
      return true;
    },
  };

  return {
    AudioContextClass: MockAudioContext,
    navigatorObj,
    builtContexts,
    hapticPulses,
    lastContext: () => builtContexts[builtContexts.length - 1],
  };
}

const firstPitch = (osc) => osc.frequencyEvents[0].v;
const lastPitch = (osc) => osc.frequencyEvents[osc.frequencyEvents.length - 1].v;

// --- surface + lazy power-up --------------------------------------------------------

test('the feedback workshop exposes the full control surface', () => {
  const synth = createAudioSynth(makeAudioRig());
  for (const control of [
    'unlock',
    'setMuted',
    'isMuted',
    'playHarvest',
    'playDividend',
    'playBrownout',
    'playPermitFriction',
  ]) {
    assert.equal(typeof synth[control], 'function', `${control} should be callable`);
  }
  assert.equal(synth.isMuted(), false);
});

test('unlock spins up the acoustics workshop lazily and wakes a suspended grid', () => {
  const rig = makeAudioRig({ state: 'suspended' });
  const synth = createAudioSynth(rig);
  assert.equal(rig.builtContexts.length, 0, 'no workshop until unlocked');
  synth.unlock();
  assert.equal(rig.builtContexts.length, 1);
  assert.equal(rig.builtContexts[0].resumeCalls, 1);
  // a second unlock must not rebuild or double-wake the workshop
  synth.unlock();
  assert.equal(rig.builtContexts.length, 1);
  assert.equal(rig.builtContexts[0].resumeCalls, 1);
});

test('unlock leaves an already-awake workshop alone', () => {
  const rig = makeAudioRig({ state: 'running' });
  const synth = createAudioSynth(rig);
  synth.unlock();
  assert.equal(rig.builtContexts[0].resumeCalls, 0);
});

// --- harvest swell --------------------------------------------------------------------

test('playHarvest rises through harmonics with a crisp three-stage pulse', () => {
  const rig = makeAudioRig();
  const synth = createAudioSynth(rig);
  synth.unlock();
  synth.playHarvest();
  const oscs = rig.lastContext().oscillators;
  assert.ok(oscs.length >= 2, 'a rising swell needs multiple tones');
  for (const osc of oscs) {
    assert.ok(['triangle', 'sine'].includes(osc.type), `unexpected tone shape ${osc.type}`);
    assert.equal(osc.starts.length, 1);
    assert.equal(osc.stops.length, 1);
    assert.ok(rig.lastContext().envelopes.length >= oscs.length, 'every tone rides an envelope');
  }
  const pitches = oscs.map(firstPitch);
  for (let i = 1; i < pitches.length; i += 1) {
    assert.ok(pitches[i] > pitches[i - 1], `harvest swell must rise, got ${pitches}`);
  }
  assert.deepEqual(rig.hapticPulses.at(-1), [25, 30, 40]);
});

// --- dividend chime ---------------------------------------------------------------------

test('playDividend rings a major-triad chime with a light tap', () => {
  const rig = makeAudioRig();
  const synth = createAudioSynth(rig);
  synth.unlock();
  synth.playDividend();
  const pitches = rig.lastContext().oscillators.map(firstPitch).sort((a, b) => a - b);
  assert.equal(pitches.length, 3, 'a triad needs three voices');
  assert.ok(Math.abs(pitches[1] / pitches[0] - 5 / 4) < 0.01, `major third off: ${pitches}`);
  assert.ok(Math.abs(pitches[2] / pitches[0] - 3 / 2) < 0.01, `perfect fifth off: ${pitches}`);
  assert.deepEqual(rig.hapticPulses.at(-1), [15]);
});

// --- brownout sag --------------------------------------------------------------------------

test('playBrownout drags a low sawtooth voltage sag with stuttering jolts', () => {
  const rig = makeAudioRig();
  const synth = createAudioSynth(rig);
  synth.unlock();
  synth.playBrownout();
  const oscs = rig.lastContext().oscillators;
  assert.ok(oscs.some((osc) => osc.type === 'sawtooth'), 'sag must be a sawtooth');
  for (const osc of oscs) {
    assert.ok(lastPitch(osc) < firstPitch(osc), `voltage must sag: ${firstPitch(osc)} → ${lastPitch(osc)}`);
  }
  assert.ok(firstPitch(oscs[0]) <= 260, `sag should sit low, got ${firstPitch(oscs[0])}Hz`);
  assert.deepEqual(rig.hapticPulses.at(-1), [120, 60, 120]);
});

// --- permit friction -------------------------------------------------------------------------

test('playPermitFriction ticks a muted double pulse with grinding friction', () => {
  const rig = makeAudioRig();
  const synth = createAudioSynth(rig);
  synth.unlock();
  synth.playPermitFriction();
  const oscs = rig.lastContext().oscillators;
  assert.ok(oscs.length >= 2, 'double tick needs two pulses');
  const tickStarts = oscs.map((osc) => osc.starts.length).reduce((a, b) => a + b, 0);
  assert.ok(tickStarts >= 2);
  assert.ok(firstPitch(oscs[0]) < 400, `friction ticks should be muted/low, got ${firstPitch(oscs[0])}Hz`);
  assert.deepEqual(rig.hapticPulses.at(-1), [40, 80, 40]);
});

// --- muting -------------------------------------------------------------------------------------

test('muting silences both the acoustics and the haptics, and unmute restores them', () => {
  const rig = makeAudioRig();
  const synth = createAudioSynth(rig);
  synth.unlock();
  synth.setMuted(true);
  assert.equal(synth.isMuted(), true);
  synth.playHarvest();
  synth.playDividend();
  synth.playBrownout();
  synth.playPermitFriction();
  assert.equal(rig.lastContext().oscillators.length, 0, 'muted workshop schedules no tones');
  assert.equal(
    rig.lastContext().oscillators.reduce((sum, osc) => sum + osc.starts.length, 0),
    0
  );
  assert.equal(rig.hapticPulses.length, 0, 'muted grid stays quiet underfoot');
  synth.setMuted(false);
  assert.equal(synth.isMuted(), false);
  synth.playHarvest();
  assert.ok(rig.lastContext().oscillators.length >= 2);
  assert.ok(rig.hapticPulses.length >= 1);
});

// --- graceful degradation without DOM globals ------------------------------------------------------

test('the workshop degrades silently when acoustics and haptics hardware are absent', () => {
  const synth = createAudioSynth({ AudioContextClass: undefined, navigatorObj: undefined });
  synth.unlock();
  synth.playHarvest();
  synth.playDividend();
  synth.playBrownout();
  synth.playPermitFriction();
  synth.setMuted(true);
  synth.setMuted(false);
  assert.equal(synth.isMuted(), false);
});

test('bare construction falls back to ambient globals without throwing', () => {
  const synth = createAudioSynth();
  synth.unlock();
  synth.playHarvest();
  synth.playDividend();
  synth.playBrownout();
  synth.playPermitFriction();
  assert.equal(synth.isMuted(), false);
});

// --- pre-gesture courtesy (Chromium warns on audio/haptics before first input) ---------

test('a pending first gesture keeps the acoustics workshop asleep and the actuator still', () => {
  const rig = makeAudioRig();
  rig.navigatorObj.userActivation = { hasBeenActive: false };
  const synth = createAudioSynth(rig);
  synth.unlock();
  synth.playHarvest();
  synth.playDividend();
  synth.sendHapticPulse([20]);
  assert.equal(rig.builtContexts.length, 0, 'no workshop until the steward touches the console');
  assert.equal(rig.hapticPulses.length, 0, 'no haptic twitch before the first gesture');
});

test('an earned first gesture opens the workshop and haptics as normal', () => {
  const rig = makeAudioRig();
  rig.navigatorObj.userActivation = { hasBeenActive: true };
  const synth = createAudioSynth(rig);
  synth.unlock();
  synth.playHarvest();
  synth.sendHapticPulse([20]);
  assert.equal(rig.builtContexts.length, 1);
  assert.ok(rig.hapticPulses.length >= 1);
});

test('an already-running workshop keeps playing even if the activation ledger later dims', () => {
  const rig = makeAudioRig();
  rig.navigatorObj.userActivation = { hasBeenActive: true };
  const synth = createAudioSynth(rig);
  synth.unlock();
  rig.navigatorObj.userActivation.hasBeenActive = false;
  synth.playDividend();
  assert.ok(rig.lastContext().oscillators.length >= 3, 'running workshop rides on');
  assert.ok(rig.hapticPulses.length >= 1, 'haptics ride on once the workshop is awake');
});

test('rehearsal rigs without a userActivation ledger play on undisturbed', () => {
  const rig = makeAudioRig(); // no userActivation on the navigator double
  const synth = createAudioSynth(rig);
  synth.unlock();
  synth.playHarvest();
  synth.sendHapticPulse([10]);
  assert.equal(rig.builtContexts.length, 1);
  assert.ok(rig.hapticPulses.length >= 1);
});
