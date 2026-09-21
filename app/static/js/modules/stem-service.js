import { SeparationJob } from '../stem-spike/job.js';
import { prepareSong } from '../stem-spike/chunks.js';
import { MODEL, SAMPLE_RATE, MAX_SOURCE_SECONDS, STEM_NAMES } from '../stem-spike/config.js';
import { StemAssetStore } from './stem-assets.js';

// Bump when normalization, reconstruction or overlap behavior changes.
export const STEM_PIPELINE = 'htdemucs-core-overlap-v1';
const aborted = () => new DOMException('Cancelled', 'AbortError');

export async function normalizeStemSource(buffer, offset = 0, duration = buffer.duration) {
    if (![1, 2].includes(buffer.numberOfChannels) || !Number.isFinite(offset) || offset < 0 ||
        !Number.isFinite(duration) || duration <= 0 || duration > MAX_SOURCE_SECONDS ||
        offset + duration > buffer.duration + 1 / buffer.sampleRate) throw new Error('Choose mono/stereo source audio up to 10 minutes.');
    const frames = Math.round(duration * SAMPLE_RATE);
    const context = new OfflineAudioContext(buffer.numberOfChannels, frames, SAMPLE_RATE);
    const source = context.createBufferSource();
    source.buffer = buffer; source.connect(context.destination); source.start(0, offset, duration);
    const normalized = await context.startRendering();
    source.disconnect();
    return prepareSong(Array.from({ length: normalized.numberOfChannels }, (_, c) => normalized.getChannelData(c)), SAMPLE_RATE);
}

export class StemSeparationService {
    constructor({ job = new SeparationJob(), store = new StemAssetStore(), normalize = normalizeStemSource,
        digest = data => crypto.subtle.digest('SHA-256', data) } = {}) {
        Object.assign(this, { job, store, normalize, digest });
        this.active = null;
        this.destroyed = false;
    }
    get busy() { return !!this.active; }
    cancel() { if (this.active) this.active.cancelled = true; this.job.cancel(); }
    async separate({ buffer, offset = 0, duration = buffer.duration, consent = false, cacheAudio = false, onProgress = () => {} }) {
        if (!consent) throw new Error('Approve the model/runtime download before preparing stems.');
        if (this.destroyed || this.busy) throw new Error('Another separation is active or this service has been closed.');
        const token = this.active = { cancelled: false };
        const check = () => { if (token.cancelled || this.destroyed) throw aborted(); };
        let cacheWarning = null;
        try {
            onProgress({ message: 'Normalizing source audio locally…' });
            const { mix, frames } = await this.normalize(buffer, offset, duration);
            check();
            const hash = Array.from(new Uint8Array(await this.digest(mix)), byte => byte.toString(16).padStart(2, '0')).join('');
            check();
            const id = `${STEM_PIPELINE}:${MODEL.sha256}:${hash}`;
            if (cacheAudio) {
                try {
                    const cached = await this.store.get(id);
                    check();
                    if (cached) return { ...cached, reused: true };
                } catch (error) { check(); cacheWarning = error.message; }
            }
            const result = await this.job.run({ mix, frames, mode: 'full', backend: 'wasm', cacheModel: true }, onProgress);
            check();
            const wavs = Object.fromEntries(STEM_NAMES.map(name => [name, result.wavs[name]]));
            if (STEM_NAMES.some(name => !(wavs[name] instanceof Blob))) throw new Error('Incomplete stem result.');
            const asset = { id, metadata: { version: 1, pipeline: STEM_PIPELINE, sourceHash: hash,
                model: { id: MODEL.id, revision: MODEL.revision, sha256: MODEL.sha256 },
                sampleRate: SAMPLE_RATE, frames, channels: 2, alignment: 'sample-zero', names: [...STEM_NAMES] }, wavs };
            if (cacheAudio) {
                try { await this.store.put(asset); } catch (error) { cacheWarning = error.message; }
                check();
            }
            return { ...asset, cacheWarning, reused: false };
        } finally { this.active = null; }
    }
    async clearCache() {
        if (this.busy) throw new Error('Wait for the active preparation to finish before clearing cached audio.');
        await this.store.clear();
    }
    destroy() { this.destroyed = true; this.cancel(); void this.store.close(); }
}
