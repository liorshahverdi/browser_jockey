// Silent monitoring branch. Nothing here changes the mix going to the speakers.
const FRAMES = 16384;
const MAX_PENDING = 32; // 2 MiB of PCM, including messages waiting on the UI thread.

class LiveWavProcessor extends AudioWorkletProcessor {
    constructor() {
        super();
        this.block = new Int16Array(FRAMES * 2);
        this.offset = 0;
        this.pending = 0;
        this.finished = false;
        this.port.onmessage = ({data}) => {
            if (data === 'written') this.pending--;
            if (data === 'stop') this.finish();
        };
    }

    flush() {
        if (!this.offset) return;
        this.port.postMessage(this.block.subarray(0, this.offset), [this.block.buffer]);
        this.pending++;
        this.offset = 0;
    }

    finish(reason = '') {
        if (this.finished) return;
        this.finished = true;
        this.flush();
        this.port.postMessage({done:true, reason});
    }

    process(inputs, outputs) {
        if (this.finished) return false;
        const [left, right = left] = inputs[0];
        const frames = outputs[0][0].length;
        for (let i = 0; i < frames; i++) {
            const l = left ? left[i] : 0;
            const r = right ? right[i] : 0;
            this.block[this.offset++] = Math.max(-32768, Math.min(32767, l * 32768));
            this.block[this.offset++] = Math.max(-32768, Math.min(32767, r * 32768));
            if (this.offset === this.block.length) {
                this.flush();
                if (this.pending >= MAX_PENDING) {
                    this.finish('Disk or browser could not keep up');
                    return false;
                }
                this.block = new Int16Array(FRAMES * 2);
            }
        }
        return true;
    }
}

registerProcessor('live-wav', LiveWavProcessor);
