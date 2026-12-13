// Both decks use the same audio-clock ticks, even if a frame is skipped.
const FPS = 30;
const HISTORY = 4 * FPS;
const LOW = 30;
const HIGH = 16000;
const BASS_END = 160;
const BANDS = 64;
const frequencyAt = fraction => LOW * (HIGH / LOW) ** fraction;
const positionOf = hz => Math.log(hz / LOW) / Math.log(HIGH / LOW);

export class DeckSpectrum {
    constructor(canvas) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.accent = getComputedStyle(canvas).getPropertyValue('--accent').trim();
        this.history = new Float32Array(HISTORY);
        this.bars = new Float32Array(BANDS);
        this.tick = -1;
        this.lastSignal = -Infinity;
        this.visibility = new IntersectionObserver(([entry]) => {
            this.visible = entry.isIntersecting;
        });
        this.visibility.observe(canvas);
        this.resize = new ResizeObserver(([entry]) => {
            const {width, height} = entry.contentRect;
            if (!width || !height) return;
            const scale = Math.min(2, window.devicePixelRatio);
            canvas.width = Math.round(width * scale);
            canvas.height = Math.round(height * scale);
            this.ctx.setTransform(scale, 0, 0, scale, 0, 0);
            this.width = width;
            this.paint();
        });
        this.resize.observe(canvas);
    }

    // Passive branches only: never route this analyser back to the speakers.
    // The controller covers buffer playback (reverse, loops and prepared stems).
    attach(media, buffer) {
        if (media === this.media && buffer === this.buffer) return;
        this.detach();
        this.history.fill(0);
        this.bars.fill(0);
        this.lastSignal = -Infinity;
        this.paint();
        this.media = media;
        this.buffer = buffer;
        const context = (media ?? buffer)?.context;
        if (!context) return;
        if (!this.analyser) {
            this.analyser = context.createAnalyser();
            this.analyser.fftSize = 4096;
            this.analyser.smoothingTimeConstant = .35;
            this.bins = new Float32Array(this.analyser.frequencyBinCount);
            const binWidth = context.sampleRate / this.analyser.fftSize;
            const bin = hz => Math.min(this.bins.length - 1, Math.round(hz / binWidth));
            this.edges = Array.from({length: BANDS + 1}, (_, i) => bin(frequencyAt(i / BANDS)));
            this.bassEnd = bin(BASS_END);
        }
        media?.connect(this.analyser);
        buffer?.connect(this.analyser);
    }

    detach() {
        for (const node of [this.media, this.buffer]) {
            try { node?.disconnect(this.analyser); } catch (error) {
                // Deck replacement may already have disconnected all outputs.
                if (error.name !== 'InvalidAccessError') throw error;
            }
        }
        this.media = this.buffer = null;
    }

    update(tick, media, buffer) {
        if (!this.visible || !this.width || tick === this.tick) return;
        this.attach(media, buffer);
        if (!media && !buffer) return;
        this.analyser.getFloatFrequencyData(this.bins);
        const previous = this.tick;
        this.tick = tick;
        const hasSignal = this.sampleBands();
        if (hasSignal) this.lastSignal = tick;
        // Clear the last visible history once, then leave an idle canvas alone.
        if (previous - this.lastSignal >= HISTORY) return;
        this.sampleHistory(previous);
        this.paint();
    }

    sampleBands() {
        let hasSignal = false;
        for (let i = 0; i < BANDS; i++) {
            const start = this.edges[i];
            const end = Math.max(start + 1, this.edges[i + 1]);
            let peak = -Infinity;
            for (let j = start; j < end; j++) peak = Math.max(peak, this.bins[j]);
            this.bars[i] = Math.min(1, Math.max(0, (peak + 84) / 78));
            if (this.bars[i] > 0) hasSignal = true;
        }
        return hasSignal;
    }

    sampleHistory(previous) {
        const tick = this.tick;
        // Preserve timing rather than stretching the last kick over missed frames.
        for (let i = Math.max(previous + 1, tick - HISTORY); i < tick; i++) {
            this.history[i % HISTORY] = 0;
        }
        let bass = -Infinity;
        for (let i = this.edges[0]; i <= this.bassEnd; i++) bass = Math.max(bass, this.bins[i]);
        this.history[tick % HISTORY] = Math.min(1, 10 ** ((bass + 12) / 30));
    }

    paint() {
        const ctx = this.ctx;
        const width = this.width - 20;
        ctx.clearRect(0, 0, this.width, 116);
        ctx.fillStyle = '#192634';
        ctx.fillRect(10, 0, width * positionOf(BASS_END), 60);
        ctx.font = '10px system-ui';
        for (const hz of [30, 100, 500, 2000, 8000, 16000]) {
            const x = 10 + width * positionOf(hz);
            ctx.fillStyle = '#263441';
            ctx.fillRect(x, 0, 1, 60);
            ctx.fillStyle = '#a6b6ca';
            ctx.textAlign = hz === LOW ? 'left' : hz === HIGH ? 'right' : 'center';
            ctx.fillText(hz === LOW ? '30 Hz' : hz >= 1000 ? `${hz / 1000}k` : hz, x, 73);
        }
        ctx.fillStyle = this.accent;
        const step = width / BANDS;
        for (let i = 0; i < BANDS; i++) {
            ctx.fillRect(10 + i * step, 60, step - 1, -60 * this.bars[i]);
        }

        ctx.textAlign = 'left';
        ctx.fillText('BASS', 10, 99);
        const stride = (width - 38) / HISTORY;
        ctx.fillStyle = '#344355';
        ctx.fillRect(48, 95, width - 38, 1);
        for (let i = 0; i <= 4; i++) ctx.fillRect(48 + i * FPS * stride, 81, 1, 28);
        ctx.fillStyle = this.accent;
        for (let i = 0; i < HISTORY; i++) {
            const height = this.history[(this.tick + 1 + i) % HISTORY] * 14;
            ctx.fillRect(48 + i * stride, 95 - height, stride, height * 2);
        }
    }

    destroy() {
        this.visibility.disconnect();
        this.resize.disconnect();
        this.detach();
    }
}

export function spectrumTick(context) {
    return Math.floor(context.currentTime * FPS);
}
