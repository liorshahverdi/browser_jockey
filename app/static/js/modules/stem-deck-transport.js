import { STEM_NAMES } from '../stem-spike/config.js';

// All positions and loop bounds use original-source seconds, in either direction.
// Pitch correction belongs to the deck effects path; rate here is source-time speed.
export class StemDeckTransport {
    constructor(context, buffers, destination = null) {
        const original = buffers?.original;
        if (!original || original.length < 1 || !Number.isFinite(original.duration) || original.duration <= 0 ||
            STEM_NAMES.some(name => !buffers[name] || buffers[name].length !== original.length ||
                buffers[name].sampleRate !== original.sampleRate || buffers[name].numberOfChannels !== 2)) {
            throw new Error('Deck stems must have identical sample rates/frame counts and stereo stem channels.');
        }
        this.context = context;
        this.buffers = { ...buffers };
        this.output = context.createGain();
        // Camera attenuation is separate from manual gain/mute/solo and never
        // changes the original path, source clocks, or downstream deck routing.
        this.cameraGains = Object.fromEntries(STEM_NAMES.map(name => {
            const gain = context.createGain(); gain.connect(this.output); return [name, gain];
        }));
        this.cameraFactors = Object.fromEntries(STEM_NAMES.map(name => [name, 1]));
        this.gains = Object.fromEntries(['original', ...STEM_NAMES].map(name => {
            const gain = context.createGain(); gain.connect(this.cameraGains[name] || this.output); return [name, gain];
        }));
        this.levels = Object.fromEntries(STEM_NAMES.map(name => [name, { gain: 1, muted: false, solo: false }]));
        this.duration = original.duration;
        this.mode = 'original';
        this.rate = 1;
        this.reverse = false;
        this.reversed = new Map();
        this.slip = null;
        this.loop = null;
        this.position = 0;
        this.anchorTime = 0;
        this.playing = false;
        this.generation = 0;
        this.sources = new Set();
        this.destroyed = false;
        if (destination) this.connect(destination);
    }
    assertOpen() { if (this.destroyed) throw new Error('Stem transport is destroyed.'); }
    connect(destination) {
        this.assertOpen();
        this.output.disconnect(); // one owned output connection, never reconnect destination itself
        this.output.connect(destination);
    }
    positionAt(time = this.context.currentTime) {
        let value = this.position + (this.playing ? Math.max(0, time - this.anchorTime) * this.rate * (this.reverse ? -1 : 1) : 0);
        if (this.loop && (this.reverse ? value <= this.loop.start : value >= this.loop.end)) {
            const length = this.loop.end - this.loop.start;
            value = this.loop.start + ((value - this.loop.start) % length + length) % length;
            if (this.reverse && value === this.loop.start) value = this.loop.end;
        }
        return Math.max(0, Math.min(value, this.duration));
    }
    detach(source) {
        source.onended = null; source.disconnect(); this.sources.delete(source);
    }
    halt(when = this.context.currentTime) {
        for (const source of this.sources) {
            source.onended = () => this.detach(source);
            try { source.stop(when); } catch (_) { /* already ended */ }
            if (when <= this.context.currentTime) this.detach(source);
        }
    }
    launch(when, position) {
        this.assertOpen();
        const token = ++this.generation;
        this.halt(when);
        this.position = position;
        this.anchorTime = when;
        this.playing = this.reverse ? position > 0 : position < this.duration;
        if (!this.playing) return;
        const names = this.mode === 'original' ? ['original'] : STEM_NAMES;
        let remaining = names.length;
        try {
            for (const name of names) {
                const source = this.context.createBufferSource();
                this.sources.add(source);
                source.buffer = this.reverse ? this.reverseBuffer(name) : this.buffers[name];
                source.playbackRate.value = this.rate;
                source.loop = !!this.loop;
                if (this.loop) {
                    source.loopStart = this.reverse ? 0 : this.loop.start;
                    source.loopEnd = this.reverse ? source.buffer.duration : this.loop.end;
                }
                source.connect(this.gains[name]);
                source.onended = () => {
                    this.detach(source);
                    if (token === this.generation && --remaining === 0) { this.position = this.reverse ? 0 : this.duration; this.playing = false; }
                };
                // Every member receives exactly the same context time and offset.
                source.start(when, this.reverse ? Math.max(0, (this.loop?.end ?? this.duration) - position) : position);
            }
        } catch (error) {
            this.playing = false; this.halt(); throw error;
        }
    }
    play(when = this.context.currentTime + .02) {
        this.assertOpen();
        if (!Number.isFinite(when) || when < this.context.currentTime) throw new Error('Invalid scheduled start time.');
        if (this.playing) return;
        if (this.slip) this.slip.time = when;
        const position = this.reverse
            ? (this.position <= (this.loop?.start ?? 0) ? (this.loop?.end ?? this.duration) : this.position)
            : (this.position >= this.duration ? (this.loop?.start || 0) : this.position);
        this.launch(when, position);
    }
    pause() {
        this.assertOpen();
        this.updateSlip();
        this.position = this.positionAt();
        this.playing = false; ++this.generation; this.halt();
    }
    stop() { this.pause(); this.slip = null; this.position = 0; }
    seek(seconds) {
        this.assertOpen();
        if (!Number.isFinite(seconds)) throw new Error('Invalid seek position.');
        let position = Math.max(0, Math.min(seconds, this.duration));
        if (this.loop) {
            if (this.reverse && (position <= this.loop.start || position > this.loop.end)) position = this.loop.end;
            else if (!this.reverse && position >= this.loop.end) position = this.loop.start;
        }
        if (this.playing) this.launch(this.context.currentTime, position);
        else this.position = position;
    }
    setMode(mode) {
        this.assertOpen();
        if (!['original', 'stems'].includes(mode)) throw new Error('Invalid stem playback mode.');
        if (mode === this.mode) return;
        const position = this.positionAt(); this.mode = mode;
        if (this.playing) this.launch(this.context.currentTime, position);
    }
    setRate(rate) {
        this.assertOpen();
        if (!Number.isFinite(rate) || rate <= 0 || rate > 4) throw new Error('Playback rate must be greater than zero and at most 4.');
        this.updateSlip();
        const position = this.positionAt(); this.rate = rate;
        if (this.playing) this.launch(this.context.currentTime, position);
    }
    setLoop(start = null, end = null) {
        this.assertOpen();
        if (start !== null && (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end > this.duration)) throw new Error('Invalid loop range.');
        const position = this.positionAt();
        this.reversed.clear();
        this.loop = start === null ? null : { start, end };
        this.seek(position);
    }
    reverseBuffer(name) {
        if (this.reversed.has(name)) return this.reversed.get(name);
        const input = this.buffers[name], rate = input.sampleRate;
        const start = Math.floor((this.loop?.start || 0) * rate);
        const end = Math.min(input.length, Math.round((this.loop?.end ?? this.duration) * rate));
        const result = this.context.createBuffer(input.numberOfChannels, Math.max(1, end - start), rate);
        for (let c = 0; c < input.numberOfChannels; c++) {
            const channel = result.getChannelData(c);
            channel.set(input.getChannelData(c).subarray(start, end)); channel.reverse();
        }
        this.reversed.set(name, result); return result;
    }
    setReverse(reverse) {
        this.assertOpen();
        if (!!reverse === this.reverse) return;
        const position = this.positionAt(); this.reverse = !!reverse;
        this.seek(position);
    }
    updateSlip() {
        if (!this.slip) return;
        const now = this.context.currentTime;
        if (this.playing) this.slip.position += Math.max(0, now - this.slip.time) * this.rate;
        this.slip.time = this.playing ? Math.max(now, this.anchorTime) : now;
    }
    beginSlip() {
        this.assertOpen();
        if (!this.slip) this.slip = { position: this.positionAt(), time: Math.max(this.context.currentTime, this.anchorTime) };
    }
    slipPosition() { this.updateSlip(); return this.slip ? Math.min(this.duration, this.slip.position) : this.positionAt(); }
    endSlip(keep = false) {
        this.assertOpen();
        this.updateSlip();
        if (!this.slip) return;
        const position = this.slip.position; if (!keep) this.slip = null; this.seek(position);
    }
    setStem(name, { gain, muted, solo } = {}) {
        this.assertOpen();
        if (!this.levels[name]) throw new Error('Unknown stem.');
        if (gain !== undefined && (!Number.isFinite(gain) || gain < 0 || gain > 2)) throw new Error('Stem gain must be between zero and 2.');
        const level = this.levels[name];
        if (gain !== undefined) level.gain = gain;
        if (muted !== undefined) level.muted = !!muted;
        if (solo !== undefined) level.solo = !!solo;
        const hasSolo = Object.values(this.levels).some(value => value.solo);
        for (const stem of STEM_NAMES) {
            const value = this.levels[stem];
            this.gains[stem].gain.setValueAtTime(value.muted || (hasSolo && !value.solo) ? 0 : value.gain, this.context.currentTime);
        }
    }
    setCameraMix(factors = {}, smoothing = .08) {
        this.assertOpen();
        if (!Number.isFinite(smoothing) || smoothing < .01 || smoothing > 1 ||
            Object.keys(factors).some(name => !STEM_NAMES.includes(name)) ||
            Object.values(factors).some(value => !Number.isFinite(value) || value < 0 || value > 1)) {
            throw new Error('Camera mix requires known stems, factors 0–1 and smoothing 0.01–1 seconds.');
        }
        const now = this.context.currentTime;
        for (const name of STEM_NAMES) {
            const value = factors[name] ?? 1;
            if (value === this.cameraFactors[name]) continue;
            const param = this.cameraGains[name].gain;
            param.cancelScheduledValues(now);
            param.setTargetAtTime(value, now, smoothing);
            this.cameraFactors[name] = value;
        }
    }
    destroy() {
        if (this.destroyed) return;
        this.stop(); this.destroyed = true;
        for (const gain of [...Object.values(this.gains), ...Object.values(this.cameraGains)]) gain.disconnect();
        this.output.disconnect(); this.reversed.clear(); this.buffers = {}; // shared context belongs to the app
    }
}
