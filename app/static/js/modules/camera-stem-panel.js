import { STEM_NAMES } from '../stem-spike/config.js';
import { startCameraControl, stopCameraControl } from './theremin.js';
import { StemCameraModulator, defaultCameraMapping } from './stem-camera-mapping.js';

export class CameraStemPanel {
    constructor({ getTransport, disableInstrument, elements }) {
        this.elements = elements; this.getTransport = getTransport;
        this.active = false; this.pending = false; this.epoch = 0;
        this.pointer = { x: .5, y: .5, confidence: 1, detected: true };
        this.lastSample = { x: .5, y: .5, confidence: 0, detected: false };
        const host = document.querySelector('.camera-theremin-section .theremin-controls');
        this.modeLabel = document.createElement('label');
        this.modeLabel.textContent = 'Camera mode: ';
        this.mode = document.createElement('select'); this.mode.id = 'cameraControlMode';
        this.mode.setAttribute('aria-label', 'Camera mode');
        this.mode.innerHTML = '<option value="instrument">Theremin instrument</option><option value="stems">Stem control (experimental)</option>';
        this.modeLabel.append(this.mode); host.prepend(this.modeLabel);
        this.panel = document.createElement('section'); this.panel.id = 'cameraStemPanel';
        this.panel.hidden = true;
        this.panel.innerHTML = `
            <p>Camera motion attenuates your manual stem mix; it never changes playback or routes audio. Prepare a deck first. This tracker detects one motion/brightness region, not individual hands.</p>
            <label>Target <select id="cameraStemDeck" aria-label="Camera target deck"><option value="1">Deck 1</option><option value="2">Deck 2</option></select></label>
            <label>Input <select id="cameraStemInput" aria-label="Stem control input"><option value="camera">Camera tracking</option><option value="pointer">Drag XY (no camera required)</option></select></label>
            <div class="camera-stem-actions">
                <button type="button" id="cameraStemStart">Start camera</button>
                <button type="button" id="cameraStemStop" disabled>Stop camera</button>
                <button type="button" id="cameraStemArm" disabled>Arm</button>
                <button type="button" id="cameraStemFreeze" disabled>Freeze</button>
                <button type="button" id="cameraStemReset">Reset</button>
            </div>
            ${['x', 'y'].map(axis => `<fieldset><legend>${axis.toUpperCase()} axis ${axis === 'x' ? '(left → right)' : '(top → bottom)'}</legend>
                ${STEM_NAMES.map(name => `<label><input type="checkbox" data-axis="${axis}" data-stem="${name}" aria-label="${axis.toUpperCase()} ${name}"> ${name}</label>`).join(' ')}
                <label>Min <input type="number" data-axis="${axis}" data-prop="min" min="0" max="1" step="0.05" aria-label="${axis.toUpperCase()} minimum factor"></label>
                <label>Max <input type="number" data-axis="${axis}" data-prop="max" min="0" max="1" step="0.05" aria-label="${axis.toUpperCase()} maximum factor"></label>
                <label><input type="checkbox" data-axis="${axis}" data-prop="inverted" aria-label="Invert ${axis.toUpperCase()}"> Invert</label>
            </fieldset>`).join('')}
            <label>Region margin (%) <input id="cameraStemMargin" type="number" min="0" max="40" step="1" value="10"></label>
            <label>Smoothing (ms) <input id="cameraStemSmoothing" type="number" min="10" max="1000" step="10" value="80"></label>
            <p>Factors range from 0 (silent) to 1 (manual level). Assigning a stem to both axes multiplies their factors. In Camera tracking mode, leaving the region or losing tracking for 350 ms restores the manual mix, even when frozen.</p>
            <p>Drag or tap the circle/preview to switch to pointer control. The position holds after release; select Camera tracking to follow your hand again. Arm is required for either input. Arrow keys move the focused pad.</p>
            <div id="cameraStemLevels" aria-label="Stem control levels"></div>
            <p id="cameraStemStatus" role="status"></p>`;
        this.modeLabel.after(this.panel);
        const find = id => this.panel.querySelector(`#${id}`);
        this.deck = find('cameraStemDeck'); this.start = find('cameraStemStart'); this.stop = find('cameraStemStop');
        this.arm = find('cameraStemArm'); this.freeze = find('cameraStemFreeze'); this.reset = find('cameraStemReset');
        this.status = find('cameraStemStatus');
        this.input = find('cameraStemInput'); this.levels = find('cameraStemLevels');
        this.levels.innerHTML = STEM_NAMES.map(name => `<output data-level="${name}">${name}: —</output>`).join('');
        this.modulator = new StemCameraModulator(() => getTransport(Number(this.deck.value)));
        this.writeConfig(defaultCameraMapping());
        this.mode.onchange = () => {
            disableInstrument(); this.stopCamera();
            const stems = this.mode.value === 'stems';
            this.panel.hidden = !stems;
            elements.videoContainer.style.display = stems ? 'block' : 'none';
            elements.canvasElement.classList.toggle('stem-xy-pad', stems);
            elements.canvasElement.tabIndex = stems ? 0 : -1;
            elements.canvasElement.setAttribute('aria-label', 'Stem XY control: drag, tap, or use arrow keys. Arm to modulate audio.');
            this.redraw();
            const help = host.querySelector('.theremin-help-text');
            if (stems) { this.instrumentHelp = help.textContent; help.textContent = 'Move your hand or drag the XY circle to control prepared stems. Start deck playback and Arm to hear changes.'; }
            else if (this.instrumentHelp) help.textContent = this.instrumentHelp;
            host.querySelector('.theremin-buttons').style.display = stems ? 'none' : '';
            elements.settingsContainer.style.display = 'none';
            document.getElementById('thereminDisplayOverlay').hidden = stems;
        };
        this.start.onclick = () => this.startCamera(); this.stop.onclick = () => this.stopCamera();
        this.arm.onclick = () => {
            try {
                if (this.modulator.armed) this.modulator.disarm();
                else if ((this.active || this.input.value === 'pointer') && !document.hidden) {
                    this.modulator.arm(performance.now()); this.updatePointer();
                }
            } catch (error) { this.modulator.disarm(error.message); }
            this.render();
        };
        this.input.onchange = () => {
            this.modulator.disarm('Input changed — Arm again.'); this.redraw(); this.render();
        };
        this.installPointerControl();
        this.freeze.onclick = () => { this.modulator.freeze(); this.render(); this.redraw(); };
        this.reset.onclick = () => {
            this.modulator.configure(defaultCameraMapping()); this.writeConfig(this.modulator.config);
            this.pointer = { x: .5, y: .5, confidence: 1, detected: true }; this.render(); this.redraw();
        };
        this.deck.onchange = () => { this.modulator.disarm('Target changed — Arm again.'); this.render(); };
        this.panel.querySelectorAll('input').forEach(input => input.addEventListener('change', () => {
            try { this.modulator.configure(this.readConfig()); }
            catch (error) { this.modulator.disarm(error.message); }
            this.render();
        }));
        this.visibility = () => {
            if (document.hidden) { this.modulator.disarm('Tab hidden — Arm again when ready.'); this.render(); }
        };
        document.addEventListener('visibilitychange', this.visibility);
        this.watchdog = setInterval(() => {
            this.updatePointer(); this.modulator.tick(performance.now()); this.render(); this.redraw();
        }, 100);
        this.render();
    }
    installPointerControl() {
        const canvas = this.elements.canvasElement;
        const position = event => {
            const rect = canvas.getBoundingClientRect(), m = this.modulator.config.margin;
            this.pointer.x = Math.max(m, Math.min(1 - m, (event.clientX - rect.left) / rect.width));
            this.pointer.y = Math.max(m, Math.min(1 - m, (event.clientY - rect.top) / rect.height));
            this.input.value = 'pointer'; this.updatePointer(); this.render(); this.redraw();
        };
        this.pointerDown = event => {
            if (this.mode.value !== 'stems' || event.button !== 0) return;
            event.preventDefault(); canvas.focus();
            this.dragId = event.pointerId; canvas.setPointerCapture(event.pointerId);
            this.modulator.frozen = false;
            position(event);
        };
        this.pointerMove = event => { if (this.dragId === event.pointerId) position(event); };
        this.pointerUp = event => {
            if (this.dragId !== event.pointerId) return;
            this.dragId = null;
            if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
        };
        this.pointerKey = event => {
            if (this.mode.value !== 'stems' || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
            event.preventDefault(); event.stopPropagation();
            const m = this.modulator.config.margin, step = event.shiftKey ? .1 : .02;
            const axis = ['ArrowLeft', 'ArrowRight'].includes(event.key) ? 'x' : 'y';
            const sign = ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1;
            this.pointer[axis] = Math.max(m, Math.min(1 - m, this.pointer[axis] + sign * step));
            this.input.value = 'pointer'; this.modulator.frozen = false;
            this.updatePointer(); this.render(); this.redraw();
        };
        canvas.addEventListener('pointerdown', this.pointerDown);
        canvas.addEventListener('pointermove', this.pointerMove);
        canvas.addEventListener('pointerup', this.pointerUp);
        canvas.addEventListener('pointercancel', this.pointerUp);
        canvas.addEventListener('lostpointercapture', this.pointerUp);
        canvas.addEventListener('keydown', this.pointerKey);
    }
    updatePointer() {
        if (this.mode.value !== 'stems' || this.input.value !== 'pointer' || document.hidden) return;
        const m = this.modulator.config.margin;
        this.pointer.x = Math.max(m, Math.min(1 - m, this.pointer.x));
        this.pointer.y = Math.max(m, Math.min(1 - m, this.pointer.y));
        this.modulator.frame(this.pointer, performance.now(), { persistent: true });
        if (this.modulator.armed && !this.modulator.frozen) this.modulator.status = 'Armed — pointer XY; position held. Select Camera tracking to follow your hand.';
    }
    redraw() {
        if (this.mode.value !== 'stems') return;
        const canvas = this.elements.canvasElement;
        if (!this.active) { if (canvas.width !== 640) canvas.width = 640; if (canvas.height !== 480) canvas.height = 480; }
        this.draw(this.input.value === 'pointer' ? this.pointer : this.lastSample, canvas.getContext('2d'), canvas.width, canvas.height);
    }
    readConfig() {
        const config = { margin: Number(this.panel.querySelector('#cameraStemMargin').value) / 100,
            smoothing: Number(this.panel.querySelector('#cameraStemSmoothing').value) / 1000 };
        if ([...this.panel.querySelectorAll('input[type=number]')].some(input => !input.value || !input.checkValidity())) throw new Error('Enter valid ranges before arming.');
        for (const axis of ['x', 'y']) {
            config[axis] = { stems: [...this.panel.querySelectorAll(`[data-axis="${axis}"][data-stem]:checked`)].map(input => input.dataset.stem) };
            for (const prop of ['min', 'max', 'inverted']) {
                const input = this.panel.querySelector(`[data-axis="${axis}"][data-prop="${prop}"]`);
                config[axis][prop] = prop === 'inverted' ? input.checked : Number(input.value);
            }
        }
        return config;
    }
    writeConfig(config) {
        for (const input of this.panel.querySelectorAll('[data-axis]')) {
            const mapping = config[input.dataset.axis];
            if (input.dataset.stem) input.checked = mapping.stems.includes(input.dataset.stem);
            else if (input.dataset.prop === 'inverted') input.checked = mapping.inverted;
            else input.value = mapping[input.dataset.prop];
        }
        this.panel.querySelector('#cameraStemMargin').value = config.margin * 100;
        this.panel.querySelector('#cameraStemSmoothing').value = config.smoothing * 1000;
    }
    async startCamera() {
        if (this.active || this.pending) return;
        const epoch = ++this.epoch; this.pending = true; this.render();
        try {
            const success = await startCameraControl(this.elements, (sample, ctx, width, height) => {
                this.lastSample = sample;
                if (this.input.value === 'camera') this.modulator.frame(sample, performance.now());
                this.draw(this.input.value === 'pointer' ? this.pointer : sample, ctx, width, height);
            }, () => this.stopCamera('Camera ended — manual mix restored.'));
            if (epoch !== this.epoch) return;
            this.active = success;
            this.modulator.status = success ? 'Camera ready — Arm when prepared stems are selected.' : 'Camera unavailable or cancelled.';
        } catch (error) { this.modulator.disarm(error.message); }
        finally { if (epoch === this.epoch) { this.pending = false; this.render(); } }
    }
    stopCamera(reason = 'Camera stopped — manual mix restored.') {
        ++this.epoch; this.active = this.pending = false;
        this.modulator.disarm(reason); stopCameraControl(); this.input.value = 'camera';
        this.dragId = null;
        this.lastSample = { x: .5, y: .5, confidence: 0, detected: false };
        this.elements.videoContainer.style.display = this.mode.value === 'stems' ? 'block' : 'none'; this.render(); this.redraw();
    }
    render() {
        this.start.disabled = this.active || this.pending;
        this.stop.disabled = !this.active && !this.pending;
        const target = this.getTransport(Number(this.deck.value));
        let valid = true;
        try { this.readConfig(); } catch (_) { valid = false; }
        // configure() also checks min <= max; retain that guard when arming.
        for (const axis of ['x', 'y']) {
            const min = Number(this.panel.querySelector(`[data-axis="${axis}"][data-prop="min"]`).value);
            const max = Number(this.panel.querySelector(`[data-axis="${axis}"][data-prop="max"]`).value);
            if (min > max) valid = false;
        }
        this.arm.disabled = (!this.active && this.input.value !== 'pointer') || !valid || !target || target.destroyed || target.mode !== 'stems';
        this.arm.textContent = this.modulator.armed ? 'Disarm' : 'Arm';
        this.freeze.disabled = !this.modulator.armed;
        this.freeze.textContent = this.modulator.frozen ? 'Resume' : 'Freeze';
        this.arm.setAttribute('aria-pressed', String(this.modulator.armed));
        this.freeze.setAttribute('aria-pressed', String(this.modulator.frozen));
        let text = this.pending ? 'Waiting for camera permission…' : this.modulator.status;
        if (!this.pending && (!target || target.destroyed)) text += ' Prepare stems on the selected deck first. Detecting a hand alone does not control audio.';
        else if (!this.pending && target.mode !== 'stems') text += ' Switch the selected deck to stems mode, then Arm.';
        else if (!this.pending && !this.modulator.armed && this.input.value === 'pointer') text = 'Pointer ready — click Arm to modulate the selected deck.';
        if (this.modulator.armed && !target?.playing) text += ' Deck is paused — press its Play button to hear changes.';
        if (this.status.textContent !== text) this.status.textContent = text;
        for (const name of STEM_NAMES) {
            const output = this.levels.querySelector(`[data-level="${name}"]`);
            const label = !target || target.destroyed ? `${name}: —` : `${name}: control ${Math.round((target.cameraFactors[name] ?? 1) * 100)}% · effective gain ${Math.round(target.gains[name].gain.value * target.cameraGains[name].gain.value * 100)}%`;
            if (output.textContent !== label) output.textContent = label;
        }
    }
    draw(sample, ctx, width, height) {
        const config = this.modulator.config, m = config.margin;
        ctx.save(); ctx.clearRect(0, 0, width, height);
        ctx.strokeStyle = this.modulator.armed ? '#65ffba' : '#ffffff'; ctx.lineWidth = 2;
        ctx.strokeRect(m * width, m * height, (1 - 2 * m) * width, (1 - 2 * m) * height);
        ctx.fillStyle = '#ffffff'; ctx.font = '14px sans-serif';
        ctx.fillText(`X → ${config.x.stems.join(', ') || 'none'} | Y → ${config.y.stems.join(', ') || 'none'}`, 12, 22);
        const target = this.getTransport(Number(this.deck.value));
        const state = this.modulator.frozen ? 'FROZEN' : this.modulator.armed ? 'ARMED' : 'DISARMED — click Arm to control audio';
        ctx.fillText(`${this.input.value === 'pointer' ? 'POINTER' : 'CAMERA'} · ${state}`, 12, height - 36);
        ctx.fillText(STEM_NAMES.map(name => `${name} ${Math.round((target?.cameraFactors[name] ?? 1) * 100)}%`).join('  '), 12, height - 12);
        const inside = sample.x >= m && sample.x <= 1 - m && sample.y >= m && sample.y <= 1 - m;
        ctx.strokeStyle = sample.detected && inside && this.modulator.armed ? '#65ffba' : '#ffca70';
        ctx.beginPath(); ctx.arc(sample.x * width, sample.y * height, 14, 0, 2 * Math.PI); ctx.stroke();
        ctx.fillText(this.input.value === 'pointer' ? 'Drag me' : sample.detected && !inside ? 'Outside control region' : 'Drag for pointer control', 12, 44);
        ctx.restore();
    }
    destroy() {
        this.stopCamera(); clearInterval(this.watchdog);
        document.removeEventListener('visibilitychange', this.visibility);
        const canvas = this.elements.canvasElement;
        canvas.removeEventListener('pointerdown', this.pointerDown);
        canvas.removeEventListener('pointermove', this.pointerMove);
        for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.removeEventListener(event, this.pointerUp);
        canvas.removeEventListener('keydown', this.pointerKey);
        canvas.classList.remove('stem-xy-pad'); canvas.tabIndex = -1;
        this.panel.remove(); this.modeLabel.remove();
    }
}
