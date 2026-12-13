import test from 'node:test';
import assert from 'node:assert/strict';
import { WavWriter, clock } from '../../app/static/js/modules/live-wav.js';
import { wavHeader } from '../../app/static/js/modules/recording.js';

// Counting sink exercises the real sequence of writes, not a real-time soak.
function countingSink() {
    return {
        size: 0, closed: false,
        async write(chunk) {
            if (chunk.type === 'write') {
                assert.equal(chunk.position, 0);
                this.header = new DataView(chunk.data);
            } else this.size += chunk.byteLength;
        },
        async close() { this.closed = true; }
    };
}

test('four hours of stereo at 48 kHz closes with unsigned RIFF/data lengths above 2 GiB', async () => {
    const sink = countingSink();
    const writer = new WavWriter(sink, 48000);
    await writer.begin();
    const block = new Int16Array(16384 * 2);
    const bytes = 2764800000;
    for (let remaining = bytes; remaining > 0; remaining -= block.byteLength) {
        assert.equal(await writer.append(block.subarray(0, remaining / 2)), false);
    }
    await writer.close();
    assert.equal(clock(writer.bytes / (48000 * 4)), '04:00:00');
    assert.equal(sink.size, 44 + bytes);
    assert.equal(sink.header.getUint32(4, true), bytes + 36);
    assert.equal(sink.header.getUint32(40, true), bytes);
    assert.equal(sink.header.getUint32(24, true), 48000);
    assert.equal(sink.closed, true);
});

test('stop on the last complete stereo frame before the WAV length overflows', async () => {
    const writer = new WavWriter(countingSink(), 96000);
    await writer.begin();
    writer.bytes = 4294967252;
    assert.equal(await writer.append(new Int16Array(1024)), true);
    assert.equal(writer.bytes, 4294967256);
    await writer.close();
    assert.throws(() => wavHeader(96000, 2, writer.bytes + 4), RangeError);
});
