// Runs inside Chromium via page.evaluate, and in Node tests. Read the app's
// PCM16 stereo format in small slices; do not decode a multi-hour file in RAM.
export async function scanWav(file, framesPerRead = 262144) {
    const header = new DataView(await file.slice(0, 44).arrayBuffer());
    const rate = header.getUint32(24, true);
    if (header.getUint32(0) !== 0x52494646 || header.getUint32(8) !== 0x57415645 ||
        header.getUint16(20, true) !== 1 || header.getUint16(22, true) !== 2 ||
        header.getUint16(34, true) !== 16 || !rate) {
        throw new Error('Expected a PCM16 stereo WAV');
    }
    if (header.getUint32(4, true) !== file.size - 8 || header.getUint32(40, true) !== file.size - 44 || file.size % 4) {
        throw new Error('WAV length does not match file size');
    }

    let quietFrames = 0;
    let longest = 0;
    let quietRuns100ms = 0;
    const threshold = Math.ceil(rate / 10);
    for (let offset = 44; offset < file.size; offset += framesPerRead * 4) {
        const slice = file.slice(offset, offset + framesPerRead * 4);
        const pcm = new Int16Array(await slice.arrayBuffer());
        for (let i = 0; i < pcm.length; i += 2) {
            if (Math.abs(pcm[i]) <= 2 && Math.abs(pcm[i + 1]) <= 2) {
                quietFrames++;
                longest = Math.max(longest, quietFrames);
                if (quietFrames === threshold) quietRuns100ms++;
            } else {
                quietFrames = 0;
            }
        }
    }
    return {
        rate,
        bytes: file.size - 44,
        durationSeconds: (file.size - 44) / (4 * rate),
        longestQuietMs: Math.round(longest * 1000 / rate),
        quietRuns100ms
    };
}
