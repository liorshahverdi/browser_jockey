import test from 'node:test';
import assert from 'node:assert/strict';
import { StemCameraModulator, defaultCameraMapping, mapCameraPosition, validateCameraMapping } from '../../app/static/js/modules/stem-camera-mapping.js';
import { StemDeckTransport } from '../../app/static/js/modules/stem-deck-transport.js';

const unity = { drums: 1, bass: 1, other: 1, vocals: 1 };
function fixture() {
    let current = { mode: 'stems', destroyed: false, setCameraMix(factors) { this.factors = { ...unity, ...factors }; } };
    const engine = new StemCameraModulator(() => current);
    return { engine, target: current, replace(value) { current = value; } };
}
const sample = (x = .1, y = .9) => ({ x, y, detected: true, confidence: 1 });

test('mirrored XY region, inversion, ranges and multiple axis assignments', () => {
    const config = defaultCameraMapping();
    assert.deepEqual(mapCameraPosition({ x: .1, y: .9 }, config), { drums: 0, bass: 0, other: 0, vocals: 0 });
    assert.deepEqual(mapCameraPosition({ x: .9, y: .1 }, config), unity);
    config.x.min = .2; config.x.max = .8; config.y.stems = ['bass'];
    const factors = mapCameraPosition({ x: .5, y: .5 }, config);
    assert.equal(factors.drums, .5); assert.equal(factors.bass, .25); assert.equal(factors.vocals, 1);
    assert.throws(() => validateCameraMapping({ ...config, margin: .5 }), /Invalid/);
    config.x.min = .9; assert.throws(() => validateCameraMapping(config), /ranges/);
});

test('arm guards, freeze, loss timeout and reacquisition restore only modulation', () => {
    const { engine, target } = fixture();
    engine.frame(sample(), 0); assert.equal(target.factors, undefined);
    engine.arm(0); engine.frame(sample(), 1); assert.equal(target.factors.drums, 0);
    engine.freeze(); engine.frame(sample(.9, .1), 100); assert.equal(target.factors.drums, 0);
    engine.tick(449); assert.equal(target.factors.drums, 0);
    engine.tick(450); assert.deepEqual(target.factors, unity); assert.equal(engine.frozen, false);
    engine.frame(sample(), 451); assert.equal(target.factors.drums, 0);
    engine.disarm(); assert.deepEqual(target.factors, unity);
    target.mode = 'original'; assert.throws(() => engine.arm(500), /stems mode/);
});

test('persistent pointer input holds through timer gaps but still releases a changed deck', () => {
    const { engine, target, replace } = fixture();
    engine.arm(0); engine.frame(sample(), 1, { persistent: true }); engine.freeze();
    engine.frame(sample(.9, .1), 5000, { persistent: true });
    assert.equal(engine.frozen, true); assert.equal(target.factors.drums, 0);
    replace(null); engine.frame(sample(), 10000, { persistent: true });
    assert.equal(engine.armed, false); assert.deepEqual(target.factors, unity);
});

test('invalid/outside samples and mode/deck replacement fail safely', () => {
    const { engine, target, replace } = fixture();
    engine.arm(0); engine.frame(sample(), 1);
    for (const invalid of [sample(NaN, .5), sample(0, .5), { ...sample(), confidence: 0 }, { ...sample(), detected: false }]) engine.frame(invalid, 200);
    engine.tick(351); assert.deepEqual(target.factors, unity);
    engine.frame(sample(), 352); target.mode = 'original'; engine.tick(353);
    assert.equal(engine.armed, false); assert.deepEqual(target.factors, unity);
    target.mode = 'stems'; engine.arm(400); engine.frame(sample(), 401);
    replace(null); engine.tick(402); assert.equal(engine.armed, false); assert.deepEqual(target.factors, unity);
});

test('config changes disarm and are copied; destroyed targets are never called', () => {
    const { engine, target } = fixture(); const config = defaultCameraMapping();
    engine.arm(0); engine.frame(sample(), 1); engine.configure(config);
    assert.equal(engine.armed, false); assert.deepEqual(target.factors, unity);
    config.x.stems.length = 0; assert.equal(engine.config.x.stems.length, 2);
    engine.arm(2); target.destroyed = true;
    target.setCameraMix = () => { throw new Error('destroyed target used'); };
    engine.tick(3); assert.equal(engine.armed, false);
});

test('transport keeps camera attenuation separate from manual gain/mute/solo and original', () => {
    const context = { currentTime: 1, createGain() {
        return { gain: { value: 1, setValueAtTime(value) { this.value = value; },
            cancelScheduledValues() {}, setTargetAtTime(value, time, smoothing) { this.target = { value, time, smoothing }; } },
        connect(node) { this.destination = node; }, disconnect() { this.destination = null; } };
    }};
    const buffers = Object.fromEntries(['original', 'drums', 'bass', 'other', 'vocals'].map(name => [name, { length: 44100, duration: 1, sampleRate: 44100, numberOfChannels: 2 }]));
    const deck = new StemDeckTransport(context, buffers);
    const levels = JSON.stringify(deck.levels);
    deck.setCameraMix({ bass: .25 }, .1);
    assert.equal(JSON.stringify(deck.levels), levels);
    assert.equal(deck.gains.original.destination, deck.output);
    assert.equal(deck.gains.bass.destination, deck.cameraGains.bass);
    assert.deepEqual(deck.cameraGains.bass.gain.target, { value: .25, time: 1, smoothing: .1 });
    deck.setStem('bass', { gain: .5, muted: true });
    assert.equal(deck.gains.bass.gain.value, 0); assert.equal(deck.cameraFactors.bass, .25);
    deck.setCameraMix(); assert.equal(deck.cameraFactors.bass, 1); assert.equal(deck.levels.bass.gain, .5); assert.equal(deck.levels.bass.muted, true);
    assert.throws(() => deck.setCameraMix({ nope: 1 }), /Camera mix/);
    assert.throws(() => deck.setCameraMix({ bass: 2 }), /Camera mix/);
    deck.destroy(); assert.equal(deck.cameraGains.bass.destination, null);
});
