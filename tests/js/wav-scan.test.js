import test from 'node:test';
import assert from 'node:assert/strict';
import { wavHeader } from '../../app/static/js/modules/recording.js';
import { scanWav } from '../support/scan-wav.js';

test('scan counts a quiet stretch crossing a read boundary and checks the second channel', async () => {
    const samples = new Int16Array(48000 * 2);
    for (let i = 1; i < samples.length; i += 2) samples[i] = 100;
    samples.fill(0, 20000 * 2, 27200 * 2);
    const blob = new Blob([wavHeader(48000, 2, samples.byteLength), samples]);
    const result = await scanWav(blob, 24000);
    assert.equal(result.durationSeconds, 1);
    assert.equal(result.longestQuietMs, 150);
    assert.equal(result.quietRuns100ms, 1);
    await assert.rejects(scanWav(blob.slice(0, -4)), /length/);
});
