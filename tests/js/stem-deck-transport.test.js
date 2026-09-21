import test from 'node:test';
import assert from 'node:assert/strict';
import { StemDeckTransport } from '../../app/static/js/modules/stem-deck-transport.js';
import { IndexedDBManager } from '../../app/static/js/modules/indexeddb-manager.js';

function fixture() {
    const created = [];
    const context = { currentTime: 0, createGain: () => ({ gain: { value: 1, setValueAtTime(value) { this.value = value; } },
        connect(target) { this.target = target; }, disconnect() { this.target = null; } }),
        createBufferSource() { const node = { playbackRate: {}, connect() {}, disconnect() { this.disconnected = true; },
            start(...args) { this.started = args; }, stop(at) { this.stopped = at; } }; created.push(node); return node; } };
    const buffers = Object.fromEntries(['original','drums','bass','other','vocals'].map(name => [name,
        { length: 441000, sampleRate: 44100, numberOfChannels: 2, duration: 10 }]));
    return { context, created, buffers, deck: new StemDeckTransport(context, buffers, {}) };
}

test('four stems use one clock, offset, rate and loop contract', () => {
    const { deck, created, context } = fixture();
    deck.setMode('stems'); deck.setLoop(2, 4); deck.seek(3); deck.setRate(2); deck.play(1);
    assert.equal(created.length, 4);
    for (const source of created) {
        assert.deepEqual(source.started, [1, 3]);
        assert.equal(source.playbackRate.value, 2);
        assert.equal(source.loopStart, 2); assert.equal(source.loopEnd, 4);
    }
    context.currentTime = 2;
    assert.equal(deck.positionAt(), 3);
    deck.pause();
    assert.equal(deck.positionAt(), 3);
    assert.equal(deck.sources.size, 0);
});

test('mode switches and seeks retire old sources rather than mixing originals and stems', () => {
    const { deck, context, created } = fixture();
    deck.play(0); context.currentTime = 1;
    deck.setMode('stems');
    assert.equal(created[0].stopped, 1);
    assert.equal(created[0].disconnected, true);
    assert.deepEqual(created.slice(1).map(source => source.started), Array(4).fill([1, 1]));
    context.currentTime = 2; deck.seek(5);
    assert.deepEqual(created.slice(-4).map(source => source.started), Array(4).fill([2, 5]));
    context.currentTime = 3; deck.setRate(.5);
    assert.equal(deck.positionAt(), 6);
    context.currentTime = 5;
    assert.equal(deck.positionAt(), 7);
});

test('stem gain/mute/solo is independent of the original and of a second deck', () => {
    const { deck, context, buffers } = fixture();
    const other = new StemDeckTransport(context, buffers);
    deck.setStem('bass', { gain: .5, solo: true });
    assert.equal(deck.gains.bass.gain.value, .5);
    assert.equal(deck.gains.drums.gain.value, 0);
    assert.equal(deck.gains.original.gain.value, 1);
    assert.equal(other.gains.drums.gain.value, 1);
    deck.setStem('bass', { muted: true }); assert.equal(deck.gains.bass.gain.value, 0);
    deck.destroy(); deck.destroy(); other.destroy();
    assert.throws(() => deck.play(), /destroyed/);
});

test('natural end and replay preserve the source-generation boundary', () => {
    const { deck, created, context } = fixture();
    deck.play(0); context.currentTime = 10; created[0].onended();
    assert.equal(deck.playing, false); assert.equal(deck.positionAt(), 10);
    deck.play(10); assert.deepEqual(created[1].started, [10, 0]);
    deck.stop(); assert.equal(deck.positionAt(), 0);
});

test('invalid inputs cannot partially mutate transport configuration', () => {
    const { deck, context, buffers } = fixture();
    assert.throws(() => deck.setLoop(4, 2), /loop/); assert.equal(deck.loop, null);
    assert.throws(() => deck.setRate(NaN), /rate/); assert.equal(deck.rate, 1);
    assert.throws(() => deck.setStem('bass', { gain: -1 }), /gain/);
    assert.throws(() => new StemDeckTransport(context, { ...buffers, bass: { ...buffers.bass, length: 1 } }), /identical/);
});

test('slip follows forward source time across rate changes, pauses and temporary seeks', () => {
    const { deck, context } = fixture();
    deck.setMode('stems'); deck.seek(2); deck.play(0); deck.beginSlip();
    context.currentTime = 1; deck.seek(7);
    assert.equal(deck.slipPosition(), 3);
    deck.setRate(2); context.currentTime = 2;
    assert.equal(deck.slipPosition(), 5);
    deck.pause(); context.currentTime = 20;
    assert.equal(deck.slipPosition(), 5);
    deck.play(20); context.currentTime = 21;
    deck.endSlip(); assert.equal(deck.positionAt(), 7); assert.equal(deck.slip, null);
    deck.stop(); assert.equal(deck.positionAt(), 0);
});

test('reverse preserves source coordinates and caches only the selected loop', () => {
    const { deck, context, created, buffers } = fixture();
    context.createBuffer = (channels, length, sampleRate) => {
        const pcm = Array.from({ length: channels }, () => new Float32Array(length));
        return { length, sampleRate, duration: length / sampleRate, numberOfChannels: channels, getChannelData: c => pcm[c] };
    };
    for (const name of Object.keys(buffers)) {
        buffers[name].getChannelData = () => Float32Array.from({ length: 441000 }, (_, i) => i);
    }
    deck.setMode('stems'); deck.setLoop(2, 4); deck.seek(3); deck.setReverse(true); deck.play(0);
    for (const source of created) {
        assert.deepEqual(source.started, [0, 1]);
        assert.equal(source.buffer.length, 88200);
        assert.equal(source.buffer.getChannelData(0)[0], 176399);
        assert.equal(source.buffer.getChannelData(0).at(-1), 88200);
    }
    context.currentTime = .5; assert.equal(deck.positionAt(), 2.5);
    context.currentTime = 1.5; assert.equal(deck.positionAt(), 3.5);
    deck.setLoop(5, 6);
    assert.equal(deck.positionAt(), 6);
    assert.equal(created.at(-1).buffer.length, 44100);
    deck.setReverse(false); assert.equal(deck.positionAt(), 5);
    deck.destroy(); assert.equal(deck.reversed.size, 0);
});

test('partial source creation failure stops all owned nodes', () => {
    const { deck, context, created } = fixture();
    const create = context.createBufferSource.bind(context); let calls = 0;
    context.createBufferSource = () => { if (++calls === 3) throw new Error('allocation failed'); return create(); };
    deck.setMode('stems'); assert.throws(() => deck.play(0), /allocation/);
    assert.equal(deck.playing, false); assert.equal(deck.sources.size, 0);
    assert.equal(created.every(source => source.disconnected), true);
});

for (const kind of ['audio', 'project']) {
    test(`${kind} persistence acknowledges transaction completion, not put success`, async () => {
        const request = {}, transaction = { objectStore: () => ({ put: () => request }) };
        const manager = new IndexedDBManager(); manager.db = { transaction: () => transaction };
        let done = false;
        const run = () => kind === 'audio'
            ? manager.saveAudioBuffer('id', { numberOfChannels: 1, length: 1, sampleRate: 44100, getChannelData: () => new Float32Array(1) }, 'project')
            : manager.saveProject('project', {});
        const pending = run().then(() => { done = true; });
        request.onsuccess?.(); await Promise.resolve(); assert.equal(done, false);
        transaction.oncomplete(); await pending; assert.equal(done, true);
        const failed = run();
        transaction.error = new DOMException('quota', 'QuotaExceededError');
        transaction.onabort(); await assert.rejects(failed, { name: 'QuotaExceededError' });
    });
}
