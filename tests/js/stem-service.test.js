import test from 'node:test';
import assert from 'node:assert/strict';
import { StemSeparationService } from '../../app/static/js/modules/stem-service.js';
import { stemPlacementAudible, syncStemPlacements, insertStemAsset, drawPlacementWaveform } from '../../app/static/js/modules/stem-preparation.js';

const fixture = () => {
    const records = new Map(); let calls = 0;
    const store = { get: async id => records.get(id), put: async asset => records.set(asset.id, asset), clear: async () => records.clear(), close: async () => {} };
    const job = { run: async () => { calls++; return { wavs: Object.fromEntries(['drums','bass','other','vocals'].map(name => [name, new Blob(['wav'])])) }; }, cancel() {} };
    const service = new StemSeparationService({ job, store,
        normalize: async () => ({ mix: new Float32Array([.2, .2]), frames: 1 }),
        digest: async () => new Uint8Array([1, 2]).buffer });
    return { service, store, job, records, calls: () => calls };
};
const request = { buffer: { duration: 1 }, consent: true, cacheAudio: true };

test('consent gates inference and persistent audio cache reuses a content/model identity', async () => {
    const f = fixture();
    await assert.rejects(f.service.separate({ ...request, consent: false }), /Approve/);
    assert.equal(f.calls(), 0);
    const first = await f.service.separate(request);
    assert.equal(first.metadata.sourceHash, '0102');
    assert.equal(first.metadata.alignment, 'sample-zero');
    assert.equal(first.metadata.sampleRate, 44100);
    assert.equal(first.metadata.names.length, 4);
    const next = await f.service.separate(request);
    assert.equal(next.id, first.id);
    assert.equal(next.reused, true);
    assert.equal(f.calls(), 1);
    await f.service.clearCache();
    await f.service.separate(request);
    assert.equal(f.calls(), 2);
});

test('cache opt-out neither reads nor writes separated audio', async () => {
    const f = fixture();
    f.store.get = f.store.put = () => { throw new Error('must not access'); };
    const asset = await f.service.separate({ ...request, cacheAudio: false });
    assert.equal(asset.cacheWarning, null);
});

test('cache failure preserves usable inference results', async () => {
    const f = fixture();
    f.store.put = async () => { throw new Error('Quota exceeded'); };
    const result = await f.service.separate(request);
    assert.match(result.cacheWarning, /Quota/);
    assert.equal(Object.keys(result.wavs).length, 4);
});

test('cancel during normalization waits, rejects stale result and blocks overlapping jobs', async () => {
    const f = fixture(); let finish;
    f.service.normalize = () => new Promise(resolve => { finish = resolve; });
    const pending = f.service.separate(request);
    f.service.cancel();
    assert.equal(f.service.busy, true);
    await assert.rejects(f.service.separate(request), /active/);
    await assert.rejects(f.service.clearCache(), /Wait/);
    finish({ mix: new Float32Array([1, 1]), frames: 1 });
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal(f.calls(), 0);
    assert.equal(f.service.busy, false);
    f.service.destroy();
    await assert.rejects(f.service.separate(request), /closed/);
});

test('groups gate original/stems exclusively, including missing metadata fallback', () => {
    const seq = { stemGroups: new Map([['g', { mode: 'stems' }]]) };
    const original = { stemGroupId: 'g', stemRole: 'original' };
    const stem = { stemGroupId: 'g', stemRole: 'drums' };
    assert.equal(stemPlacementAudible(seq, original), false);
    assert.equal(stemPlacementAudible(seq, stem), true);
    seq.stemGroups.get('g').mode = 'original';
    assert.equal(stemPlacementAudible(seq, original), true);
    assert.equal(stemPlacementAudible(seq, stem), false);
    seq.stemGroups.clear();
    assert.equal(stemPlacementAudible(seq, stem), false);
    assert.equal(stemPlacementAudible(seq, {}), true);
});

test('linked move/trim uses bars at current zoom and does not modify unrelated clips', () => {
    const member = () => ({ stemGroupId: 'g', sourceClip: { duration: 10, audioBuffer: { duration: 10 } }, element: { style: {} } });
    const a = member(), b = member(), other = member(); other.stemGroupId = 'other';
    Object.assign(a, { barPosition: 3, trimStart: 1, trimEnd: 2 });
    const seq = { sequencerTracks: [{ clips: [a, b, other] }], barWidth: 75, currentBPM: 120, drawWaveform() {} };
    syncStemPlacements(seq, a);
    assert.equal(b.barPosition, 3);
    assert.equal(b.pixelPosition, 225);
    assert.equal(b.trimStart, 1);
    assert.equal(b.trimEnd, 2);
    assert.equal(b.element.style.width, '262.5px');
    assert.equal(other.barPosition, undefined);
});

test('placed waveforms use the source region rather than stretching the full file into it', () => {
    let args;
    const buffer = { duration: 100 };
    const p = { element: {}, sourceClip: { fullBuffer: buffer, startTime: 20, duration: 10 }, trimStart: 1, trimEnd: 2 };
    drawPlacementWaveform({ drawWaveform: (...values) => { args = values; } }, p, 300);
    assert.equal(args[1], buffer);
    assert.equal(args[3], 21);
    assert.equal(args[4], 72);
});

function insertionFixture() {
    const buffer = { duration: 1, length: 44100, numberOfChannels: 2, sampleRate: 44100 };
    const clip = { id: 'source', name: 'Source', duration: 1, audioBuffer: buffer, fullBuffer: buffer };
    const element = () => ({ style: {}, dataset: {} });
    const original = { id: 'original', sourceClip: clip, barPosition: 2, trimStart: .1, trimEnd: .1, element: element() };
    const seq = { clips: new Map([[clip.id, clip]]), stemGroups: new Map(), barWidth: 150, currentBPM: 120,
        sequencerTracks: [{ id: 'original-track', clips: [original] }], updateClipsList() {}, drawWaveform() {},
        addClip(id, name, audioBuffer, duration) { this.clips.set(id, { id, name, audioBuffer, duration }); },
        addSequencerTrack() { const track = { id: crypto.randomUUID(), clips: [] }; this.sequencerTracks.push(track); return track; },
        addClipToTrack(id, sourceClip, pixels, options = {}) {
            this.sequencerTracks.find(t => t.id === id).clips.push({ sourceClip, element: element(), barPosition: pixels / 150,
                trimStart: 0, trimEnd: 0, ...options });
        },
        deleteTrack(id) { this.sequencerTracks = this.sequencerTracks.filter(t => t.id !== id); }
    };
    const asset = { id: 'asset', metadata: { frames: 44100, sampleRate: 44100 },
        wavs: Object.fromEntries(['drums','bass','other','vocals'].map(name => [name, new Blob(['test'])])) };
    return { seq, clip, original, buffer, asset };
}

test('direct insertion reuses decoded assets and pins the original independently', async t => {
    let decodes = 0;
    const previous = globalThis.OfflineAudioContext;
    t.after(() => { globalThis.OfflineAudioContext = previous; });
    const f = insertionFixture();
    globalThis.OfflineAudioContext = class { async decodeAudioData() { decodes++; return f.buffer; } };
    const id = await insertStemAsset(f.seq, f.clip, f.original, f.asset);
    assert.equal(f.original.barPosition, 2);
    assert.equal(f.seq.stemGroups.get(id).mode, 'stems');
    assert.notEqual(f.original.sourceClip.id, f.clip.id);
    f.seq.clips.set(f.clip.id, { ...f.clip, audioBuffer: {} });
    assert.equal(f.original.sourceClip.audioBuffer, f.buffer);
    await insertStemAsset(f.seq, f.clip, null, f.asset);
    assert.equal(decodes, 4, 'second group must reuse all four existing decoded buffers');
    assert.equal([...f.seq.clips.values()].filter(c => c.stemAsset).length, 4);
});

test('direct insertion rolls back new tracks and assets after a mutation failure', async t => {
    const previous = globalThis.OfflineAudioContext;
    t.after(() => { globalThis.OfflineAudioContext = previous; });
    const f = insertionFixture();
    globalThis.OfflineAudioContext = class { async decodeAudioData() { return f.buffer; } };
    const add = f.seq.addSequencerTrack; let calls = 0;
    f.seq.addSequencerTrack = function () { if (++calls === 2) throw new Error('injected insertion failure'); return add.call(this); };
    await assert.rejects(insertStemAsset(f.seq, f.clip, f.original, f.asset), /injected/);
    assert.equal(f.seq.sequencerTracks.length, 1);
    assert.deepEqual([...f.seq.clips.keys()], ['source']);
    assert.equal(f.seq.stemGroups.size, 0);
    assert.equal(f.original.sourceClip, f.clip);
    assert.equal(f.original.stemGroupId, undefined);
});
