import { STEM_NAMES } from '../stem-spike/config.js';

// Deck-owned preparation and controls. All transport operations use source time;
// independent rate/pitch uses the existing deck pitch processor when available.
export class DeckStemPreparation {
    constructor(number, getState, service) {
        this.number = number; this.getState = getState; this.service = service;
        this.epoch = 0; this.busy = false; this.ownJob = false; this.disabled = new Map();
        this.panel = document.createElement('section');
        this.panel.id = `stemDeckPanel${number}`; this.panel.className = 'stem-preparation-controls deck-stem-panel';
        this.panel.setAttribute('aria-label', `Track ${number} stem controls`);
        const title = document.createElement('strong'); title.textContent = 'Deck stems — experimental';
        this.status = document.createElement('p'); this.status.setAttribute('role', 'status');
        this.status.textContent = 'Prepare the loaded file locally. Stem sources share transport, cues, slip and loops. File export remains guarded.';
        this.prepareButton = this.button('Prepare deck stems', () => this.prepare()); this.prepareButton.disabled = true;
        this.cancelButton = this.button('Cancel preparation', () => this.cancel()); this.cancelButton.disabled = true;
        this.modeButton = this.button('Use original', () => {
            const transport = this.controller?.stemTransport;
            if (!transport) return;
            transport.setMode(transport.mode === 'stems' ? 'original' : 'stems');
            this.modeButton.textContent = transport.mode === 'stems' ? 'Use original' : 'Use stems';
        }); this.modeButton.disabled = true;
        this.releaseButton = this.button('Return to normal deck', () => this.release()); this.releaseButton.disabled = true;
        this.mixer = document.createElement('div'); this.mixer.hidden = true;
        for (const name of STEM_NAMES) {
            const row = document.createElement('div'); row.className = 'deck-stem-row';
            const label = document.createElement('span'); label.textContent = name; row.append(label);
            const gain = document.createElement('input'); gain.type = 'range'; gain.min = 0; gain.max = 2; gain.step = .01; gain.value = 1;
            gain.setAttribute('aria-label', `Track ${number} ${name} gain`);
            gain.oninput = () => this.controller?.stemTransport?.setStem(name, { gain: Number(gain.value) });
            row.append(gain);
            for (const [property, label] of [['muted', 'Mute'], ['solo', 'Solo']]) {
                const input = document.createElement('input'); input.type = 'checkbox';
                input.setAttribute('aria-label', `Track ${number} ${name} ${label.toLowerCase()}`);
                input.onchange = () => this.controller?.stemTransport?.setStem(name, { [property]: input.checked });
                const toggle = document.createElement('label'); toggle.append(input, label); row.append(toggle);
            }
            this.mixer.append(row);
        }
        this.panel.prepend(title); this.panel.append(this.mixer, this.status);
        this.file = document.getElementById(`audioFile${number}`);
        this.file.closest('.upload-section').after(this.panel);
        this.sourceChange = () => {
            this.cancel(); this.release(); this.loading = true;
            this.previousController = this.getState().controller; this.prepareButton.disabled = true;
        };
        this.file.addEventListener('change', this.sourceChange, true);
        this.poll = setInterval(() => {
            const state = this.getState();
            if (this.loading && state.controller !== this.previousController && state.buffer) this.loading = false;
            if (this.captured && (state.controller !== this.captured.controller || state.buffer !== this.captured.buffer || !state.compatible)) this.cancel();
            this.prepareButton.disabled = this.loading || this.busy || !!this.controller || !state.controller || !state.buffer;
        }, 200);
    }
    button(text, action) {
        const button = document.createElement('button'); button.type = 'button'; button.textContent = text;
        button.onclick = action; this.panel.append(button); return button;
    }
    cancel() {
        ++this.epoch; this.captured = null;
        if (this.ownJob) this.service.cancel();
        if (this.busy) this.status.textContent = 'Cancelling preparation…';
    }
    async prepare() {
        if (this.busy || this.controller || this.loading) return;
        const captured = this.getState();
        const check = () => {
            const current = this.getState();
            if (epoch !== this.epoch || current.controller !== captured.controller || current.buffer !== captured.buffer) throw new DOMException('Source changed or preparation cancelled.', 'AbortError');
            if (!current.compatible) throw new Error('Stop playback/recording and reset tempo/stretch to 1, pitch to 0, reverse/slip off before preparing.');
        };
        const epoch = ++this.epoch;
        try {
            if (!captured.controller || !captured.buffer) throw new Error('Load a local audio file first.');
            if (captured.preparing) throw new Error('Another preparation is still running.');
            check();
            if (!confirm('Prepare this complete file locally? Downloads a 166 MB model/runtime; may use over 2 GB memory and take tens of minutes. Audio is not uploaded. Experimental deck playback; file export remains guarded. Independent rate/pitch requires the deck pitch processor.')) return;
            this.captured = captured;
            this.busy = true; this.prepareButton.disabled = true; this.cancelButton.disabled = false;
            this.ownJob = true;
            let asset;
            try {
                asset = await this.service.separate({ buffer: captured.buffer, consent: true, cacheAudio: !!captured.cacheAudio,
                    onProgress: event => { this.status.textContent = event.message || event.stage || 'Preparing…'; } });
            } finally { this.ownJob = false; }
            check();
            const context = captured.controller.audioContext, buffers = {};
            for (const name of STEM_NAMES) {
                buffers[name] = await context.decodeAudioData(await asset.wavs[name].arrayBuffer()); check();
                if (buffers[name].numberOfChannels !== 2 ||
                    Math.abs(buffers[name].duration - asset.metadata.frames / asset.metadata.sampleRate) > 2 / buffers[name].sampleRate) {
                    throw new Error('Invalid full-length aligned stem output.');
                }
            }
            // Render the raw original at exactly the decoded stems' dimensions.
            // This also handles mono sources and resampling-roundoff padding.
            const reference = buffers.drums;
            const offline = new OfflineAudioContext(2, reference.length, reference.sampleRate);
            const source = offline.createBufferSource(); source.buffer = captured.buffer; source.connect(offline.destination); source.start();
            buffers.original = await offline.startRendering(); check();
            captured.controller.connectToEffectsChain(captured.destination);
            captured.controller.attachStems(buffers);
            this.controller = captured.controller;
            this.controller.onStemTransform = captured.transform;
            if (captured.pitchAvailable) captured.transform();
            this.modeButton.disabled = this.releaseButton.disabled = false; this.mixer.hidden = false;
            this.modeButton.textContent = 'Use original';
            for (const input of this.mixer.querySelectorAll('input')) {
                if (input.type === 'checkbox') input.checked = false; else input.value = 1;
            }
            this.lock(); this.tick();
            this.status.textContent = 'Deck stems ready. Use the deck Play/Pause/Stop, waveform seek and A–B loop controls. Effects/faders use the existing deck path. Reverse, cues, slip and rolls share stem transport. File export remains locked.';
            if (!captured.pitchAvailable) this.status.textContent += ' Pitch processor unavailable: tempo/stretch/pitch are locked rather than falling back to varispeed.';
            if (asset.cacheWarning) this.status.textContent += ` Cache warning: ${asset.cacheWarning}`;
        } catch (error) { this.status.textContent = error.message || error.name; }
        finally { this.captured = null; this.busy = false; this.prepareButton.disabled = !!this.controller || !!this.loading; this.cancelButton.disabled = true; }
    }
    lock() {
        const n = this.number;
        const ids = ['exportStem', 'exportLoop'];
        if (!this.getState().pitchAvailable) ids.push('tempoSlider', 'stretchSlider', 'pitchSlider');
        const selector = ids.map(id => `#${id}${n}`).join(',');
        for (const control of document.querySelectorAll(selector)) {
            if (!this.disabled.has(control)) this.disabled.set(control, control.disabled);
            control.disabled = true;
        }
    }
    tick() {
        if (!this.controller) return;
        const current = this.getState();
        if (current.controller !== this.controller || !this.controller.stemTransport) { this.release(); return; }
        const transport = this.controller.stemTransport, loop = current.loop;
        const end = Math.min(loop.end, transport.duration);
        const key = loop.enabled && loop.start !== null && loop.end !== null && loop.start >= 0 && end > loop.start ? `${loop.start}:${end}` : '';
        const actualKey = transport.loop ? `${transport.loop.start}:${transport.loop.end}` : '';
        if (key !== actualKey) {
            if (key) {
                transport.setLoop(loop.start, end);
                if (transport.positionAt() < loop.start) transport.seek(loop.start);
            } else transport.setLoop();
        }
        transport.setReverse(!!(loop.enabled && loop.reverse));
        this.controller.mode = transport.reverse ? 'reverse' : 'normal';
        this.controller.isPlaying = transport.playing;
        current.updateProgress?.();
        this.lock(); // legacy UI refreshes must not accidentally unlock unsupported controls
        this.frame = requestAnimationFrame(() => this.tick());
    }
    release() {
        if (this.controller) this.status.textContent = 'Normal deck playback restored. Prepared deck buffers released; sequencer groups and saved projects are unchanged.';
        cancelAnimationFrame(this.frame);
        const attached = !!this.controller;
        this.controller?.detachStems(); this.controller = null;
        if (attached) {
            this.getState().loop.reverse = false;
            document.getElementById(`reverseLoopBtn${this.number}`).classList.remove('active');
            for (const [name, value] of [['tempo', 1], ['stretch', 1], ['pitch', 0]]) {
                const slider = document.getElementById(`${name}Slider${this.number}`); slider.value = value;
                document.getElementById(`${name}Value${this.number}`).textContent = name === 'pitch' ? '0' : '1.00x';
                if (name !== 'stretch') slider.dispatchEvent(new Event('input'));
            }
        }
        for (const [control, disabled] of this.disabled) {
            const loop = this.getState().loop;
            control.disabled = control.id === `exportLoop${this.number}` ? !(loop.start !== null && loop.end > loop.start) : disabled;
        }
        this.disabled.clear();
        this.modeButton.disabled = this.releaseButton.disabled = true; this.mixer.hidden = true;
        this.prepareButton.disabled = this.busy;
    }
    destroy() {
        clearInterval(this.poll);
        this.cancel(); this.release();
        this.file.removeEventListener('change', this.sourceChange, true); this.panel.remove();
    }
}
