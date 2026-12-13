import { wavHeader } from './recording.js';

const RIFF_BYTES = Math.floor((0xffffffff - 36) / 4) * 4;
const worklets = new WeakMap();

export function clock(seconds) {
    const n = Math.floor(seconds);
    return [Math.floor(n / 3600), Math.floor(n / 60) % 60, n % 60]
        .map(value => String(value).padStart(2, '0')).join(':');
}

// Each write is acknowledged only when the writable accepts it. The worklet
// bounds unacknowledged blocks, including messages not yet delivered to JS.
export class WavWriter {
    constructor(stream, rate) {
        this.stream = stream;
        this.rate = rate;
        this.bytes = 0;
    }
    async begin() {
        await this.stream.write(wavHeader(this.rate, 2, 0));
    }
    async append(block) {
        const size = Math.min(block.byteLength, RIFF_BYTES - this.bytes);
        if (size) {
            await this.stream.write(block.subarray(0, size / 2));
            this.bytes += size;
        }
        return this.bytes === RIFF_BYTES;
    }
    async close() {
        if (!this.bytes) throw new Error('No audio was captured');
        await this.stream.write({type:'write', position:0, data:wavHeader(this.rate, 2, this.bytes)});
        await this.stream.close();
    }
}

function protectTake(event) {
    event.preventDefault();
    event.returnValue = '';
}

export class LiveWav {
    constructor(update, monitor = null) {
        this.update = update;
        this.monitor = monitor;
        this.phase = 'idle';
    }

    async start(source) {
        if (this.phase !== 'idle') return;
        this.phase = 'opening';
        this.update('Choose a WAV file…');
        let handle;
        try {
            handle = await window.showSaveFilePicker({
                suggestedName: `DJ-set-${Date.now()}.wav`,
                types: [{description:'Stereo WAV', accept:{'audio/wav':['.wav']}}]
            });
            window.addEventListener('beforeunload', protectTake);
            const context = source.context;
            await context.resume();
            if (!worklets.has(context)) {
                const url = new URL('../live-wav-processor.js', import.meta.url);
                worklets.set(context, context.audioWorklet.addModule(url).catch(error => {
                    worklets.delete(context);
                    throw error;
                }));
            }
            await worklets.get(context);
            this.stream = await handle.createWritable();
            this.writer = new WavWriter(this.stream, context.sampleRate);
            await this.writer.begin();
            this.monitor?.beginTake(context.sampleRate);
            this.source = source;
            this.name = handle.name;
            this.queue = Promise.resolve();
            this.node = new AudioWorkletNode(context, 'live-wav', {
                channelCount: 2, channelCountMode: 'explicit', outputChannelCount: [1]
            });
            this.node.port.onmessage = ({data}) => this.receive(data);
            this.node.onprocessorerror = () => this.finish('Audio processor failed');
            source.connect(this.node);
            this.node.connect(context.destination); // silent output keeps the tap rendering
            this.phase = 'recording';
            this.progress();
            this.timer = setInterval(() => {
                if (this.phase === 'recording') this.progress();
            }, 1000);
        } catch (error) {
            await this.fail(error, !handle && error.name === 'AbortError');
        }
    }

    progress() {
        const {bytes, rate} = this.writer;
        const remaining = (RIFF_BYTES - bytes) / (rate * 4);
        this.update(`Recording ${this.name} · ${clock(bytes / (rate * 4))} · ${(bytes / 1e9).toFixed(2)} GB · WAV limit in ${clock(remaining)}. Stop to save.`);
    }

    receive(data) {
        if (data.done) return this.finish(data.reason);
        const completed = this.monitor?.queuedBlock();
        this.queue = this.queue.then(async () => {
            const full = await this.writer.append(data);
            completed?.(this.writer.bytes);
            if (full) this.finish('WAV size limit reached');
            else if (this.phase === 'recording') {
                this.node.port.postMessage('written');
            }
        });
        this.queue.catch(error => this.fail(error));
    }

    stop() {
        if (this.phase !== 'recording') return;
        this.monitor?.endTake();
        this.phase = 'stopping';
        this.update('Saving WAV… Keep this tab open.');
        this.node.port.postMessage('stop');
    }

    disconnect() {
        clearInterval(this.timer);
        if (!this.node) return;
        this.monitor?.endTake();
        // A failed write can detach us before a normal stop. Tell the processor
        // to return false as well, so it won't keep a silent graph alive.
        this.node.port.postMessage('stop');
        try { this.source.disconnect(this.node); } catch { /* graph already detached */ }
        this.node.disconnect();
        this.node.port.close();
        this.node.onprocessorerror = null;
        this.node = null;
    }

    async finish(reason) {
        if (!['recording','stopping'].includes(this.phase)) return;
        this.phase = 'saving';
        this.update('Saving WAV… Keep this tab open.');
        this.disconnect();
        try {
            await this.queue;
            await this.writer.close();
            this.monitor?.fileClosed();
            const prefix = reason ? `Stopped early: ${reason}. ` : '';
            this.reset(`${prefix}Saved ${this.name} (${clock(this.writer.bytes / (this.writer.rate * 4))}).`, Boolean(reason));
        } catch (error) { await this.fail(error); }
    }

    async fail(error, cancelled = false) {
        if (this.phase === 'failed' || this.phase === 'idle') return;
        this.phase = 'failed';
        this.monitor?.discardPending();
        this.disconnect();
        try { await this.stream?.abort(); } catch { /* stream may already be errored */ }
        this.reset(cancelled ? 'Recording cancelled.' : `WAV not saved: ${error.message}`, !cancelled);
    }

    reset(message, problem) {
        window.removeEventListener('beforeunload', protectTake);
        this.phase = 'idle';
        this.stream = this.writer = this.source = this.queue = null;
        this.update(message, problem);
    }
}
