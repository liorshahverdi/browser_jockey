// Analysis-only branches. No scope node feeds a speaker, mix bus or recorder.
const size = 2048;
export class ScopeSignal {
    left = new Float32Array(size);
    right = new Float32Array(size);
    wave = new Float32Array(size);
    bins = new Uint8Array(size / 2);
    bands = [0, 0, 0];
    peak = 0;
    beat = 0;
    average = 0;
    lastBeat = -Infinity;

    attach(node) {
        if (this.node === node) return;
        this.disconnect();
        if (!node) return;
        const ctx = node.context;
        // Explicit speaker upmix duplicates mono into both channels before splitting.
        const input = ctx.createGain();
        input.channelCountMode = 'explicit';
        input.channelCount = 2;
        const split = ctx.createChannelSplitter(2);
        input.connect(split);
        this.channels = [0, 1].map(i => {
            const analyser = ctx.createAnalyser();
            analyser.fftSize = size;
            analyser.smoothingTimeConstant = 0;
            split.connect(analyser, i);
            return analyser;
        });
        node.connect(input);
        this.node = node;
        this.input = input;
    }

    disconnect() {
        if (!this.node) return;
        try { this.node.disconnect(this.input); } catch { /* source already detached */ }
        this.input.disconnect();
        this.node = this.channels = this.input = null;
        this.peak = this.beat = this.average = 0;
        this.bands.fill(0);
    }

    read(now, dt, sensitivity) {
        if (!this.node) return;
        this.channels[0].getFloatTimeDomainData(this.left);
        this.channels[1].getFloatTimeDomainData(this.right);
        let peak = 0;
        for (let i = 0; i < size; i++) {
            const l = this.left[i], r = this.right[i];
            this.wave[i] = (l + r) / 2;
            peak = Math.max(peak, Math.abs(l), Math.abs(r));
        }
        this.peak = peak;
        const energy = [0, 0, 0];
        for (const channel of this.channels) {
            channel.getByteFrequencyData(this.bins);
            for (let i = 1; i < this.bins.length; i++) {
                const hz = i * this.node.context.sampleRate / size;
                const band = hz < 180 ? 0 : hz < 2500 ? 1 : 2;
                energy[band] = Math.max(energy[band], this.bins[i] / 255);
            }
        }
        energy.forEach((level, i) => {
            this.bands[i] += (level - this.bands[i]) * (1 - Math.exp(-dt / (level > this.bands[i] ? 35 : 240)));
        });
        this.beat *= Math.exp(-dt / 160);
        if (energy[0] - this.average > (.25*this.average + .1)/sensitivity && now - this.lastBeat > 250) {
            this.beat = 1;
            this.lastBeat = now;
        }
        this.average += (energy[0] - this.average) * (1 - Math.exp(-dt / 400));
    }
}
