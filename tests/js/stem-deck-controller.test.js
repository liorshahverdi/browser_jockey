import test from 'node:test';
import assert from 'node:assert/strict';
import { PlaybackController } from '../../app/static/js/modules/playback-controller.js';

function fixture() {
    const sources = [];
    const context = { currentTime: 0,
        createGain: () => ({ gain: { value: 1, setValueAtTime(v) { this.value = v; } },
            connect(target) { this.target = target; this.connections = (this.connections || 0) + 1; }, disconnect() { this.target = null; } }),
        createBuffer(channels, length, sampleRate) {
            const pcm = Array.from({ length: channels }, () => new Float32Array(length));
            return { length, sampleRate, duration: length / sampleRate, numberOfChannels: channels, getChannelData: c => pcm[c] };
        },
        createBufferSource() { const source = { playbackRate: {}, connect() {}, disconnect() { this.disconnected = true; },
            start(...args) { this.started = args; }, stop() {} }; sources.push(source); return source; } };
    const media = new EventTarget();
    Object.assign(media, { muted: false, currentTime: 2, paused: true,
        pause() { this.paused = true; }, play() { this.paused = false; this.dispatchEvent(new Event('play')); return Promise.resolve(); } });
    const buffers = Object.fromEntries(['original','drums','bass','other','vocals'].map(name => [name,
        context.createBuffer(2, 441000, 44100)]));
    const controller = new PlaybackController(context, media, null, 'test');
    return { context, media, buffers, controller, sources };
}

test('deck controller uses one effects entry, suppresses original and releases owned stems', () => {
    const { context, media, buffers, controller, sources } = fixture();
    const destination = {};
    controller.connectToEffectsChain(destination); controller.connectToEffectsChain(destination);
    controller.attachStems(buffers);
    assert.equal(controller.gainNode.connections, 1);
    assert.equal(controller.stemTransport.output.target, controller.gainNode);
    assert.equal(media.muted, true); assert.equal(media.paused, true);
    controller.play(); assert.equal(sources.length, 4); assert.equal(controller.isPlaying, true);
    assert.equal(sources.every(source => source.started[1] === 2), true);
    context.currentTime = 1;
    controller.pause(); assert.equal(controller.isPlaying, false); const position = controller.getCurrentTime();
    assert.equal(position, 2.98);
    assert.equal(sources.every(source => source.disconnected), true);
    controller.detachStems(); assert.equal(media.muted, false); assert.equal(media.currentTime, position);
    controller.destroy(); assert.equal(controller.gainNode.target, null);
});

test('attaching stems retires a leftover legacy forward source before playback', () => {
    const { controller, buffers, media } = fixture();
    let stopped = false, disconnected = false;
    controller.bufferSource = { stop() { stopped = true; }, disconnect() { disconnected = true; } };
    controller.bufferSourceStarted = true;
    controller.attachStems(buffers);
    assert.equal(stopped && disconnected, true);
    assert.equal(controller.bufferSource, null);
    assert.equal(controller.bufferSourceStarted, false);
    media.dispatchEvent(new Event('play')); // stale native event after a cancelled play
    assert.equal(controller.stemTransport.playing, false);
    controller.destroy();
});

test('media play/seek bridges and stop target the shared transport; invalid replacement preserves it', async () => {
    const { controller, media, buffers, sources } = fixture();
    controller.attachStems(buffers);
    const transport = controller.stemTransport;
    await media.play(); assert.equal(media.paused, true); assert.equal(transport.playing, true);
    media.currentTime = 6; media.dispatchEvent(new Event('seeking'));
    assert.equal(controller.getCurrentTime(), 6);
    assert.equal(sources.slice(-4).every(source => source.started[1] === 6), true);
    assert.throws(() => controller.attachStems({ ...buffers, bass: { ...buffers.bass, length: 1 } }), /identical/);
    assert.equal(controller.stemTransport, transport); assert.equal(transport.playing, true);
    controller.setLoopPoints(2, 8);
    assert.equal(controller.loopStart, 2); assert.equal(controller.loopEnd, 8);
    controller.switchToReverseMode();
    assert.equal(transport.reverse, true);
    assert.deepEqual(transport.loop, { start: 2, end: 8 });
    assert.equal(sources.slice(-4).every(source => source.buffer.length === 6 * 44100), true);
    assert.equal(new Set(sources.slice(-4).map(source => JSON.stringify(source.started))).size, 1);
    controller.switchToNormalMode(); assert.equal(transport.reverse, false);
    controller.startForwardBufferPlayback(); assert.equal(controller.stemTransport, transport);
    controller.stop(); assert.equal(controller.getCurrentTime(), 0); assert.equal(transport.playing, false);
    controller.destroy(); assert.equal(transport.destroyed, true);
    await media.play(); assert.equal(media.paused, false); // no remaining bridge listener
});
