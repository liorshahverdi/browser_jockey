import { STEM_NAMES } from '../stem-spike/config.js';

export const defaultCameraMapping = () => ({
    x: { stems: ['drums', 'bass'], min: 0, max: 1, inverted: false },
    y: { stems: ['other', 'vocals'], min: 0, max: 1, inverted: true },
    margin: .1, smoothing: .08
});

export function validateCameraMapping(config) {
    if (!config || !Number.isFinite(config.margin) || config.margin < 0 || config.margin > .4 ||
        !Number.isFinite(config.smoothing) || config.smoothing < .01 || config.smoothing > 1) throw new Error('Invalid camera region or smoothing.');
    for (const axis of ['x', 'y']) {
        const mapping = config[axis];
        if (!mapping || !Array.isArray(mapping.stems) || mapping.stems.some(name => !STEM_NAMES.includes(name)) ||
            !Number.isFinite(mapping.min) || !Number.isFinite(mapping.max) || mapping.min < 0 || mapping.max > 1 || mapping.min > mapping.max) {
            throw new Error('Axis ranges must satisfy 0 ≤ min ≤ max ≤ 1.');
        }
    }
    return structuredClone(config);
}

// Coordinates are normalized to the mirrored preview, not raw camera pixels.
export function mapCameraPosition(position, config) {
    const result = Object.fromEntries(STEM_NAMES.map(name => [name, 1]));
    for (const axis of ['x', 'y']) {
        let value = Math.max(0, Math.min(1, (position[axis] - config.margin) / (1 - 2 * config.margin)));
        if (config[axis].inverted) value = 1 - value;
        const factor = config[axis].min + value * (config[axis].max - config[axis].min);
        for (const name of new Set(config[axis].stems)) result[name] *= factor;
    }
    return result;
}

// No camera, DOM, audio context, routing or timer ownership here. The panel feeds
// tracking samples and a watchdog tick. Manual mix state is never overwritten.
export class StemCameraModulator {
    constructor(getTransport) {
        this.getTransport = getTransport;
        this.config = defaultCameraMapping();
        this.armed = false; this.frozen = false; this.target = null;
        this.status = 'Prepare deck stems, start camera, then Arm.';
        this.lossMs = 350;
    }
    configure(config) {
        const validated = validateCameraMapping(config);
        this.disarm('Mapping changed — Arm to apply.'); this.config = validated;
    }
    arm(now) {
        const target = this.getTransport();
        if (!target || target.destroyed || target.mode !== 'stems') throw new Error('Select a prepared deck in stems mode first.');
        this.disarm(); this.target = target; this.lastSeen = now;
        this.armed = true; this.status = 'Armed — waiting for tracking.';
    }
    disarm(reason = 'Disarmed — manual mix restored.') {
        if (this.target && !this.target.destroyed) this.target.setCameraMix({}, this.config.smoothing);
        this.target = null; this.armed = false; this.frozen = false; this.status = reason;
    }
    tick(now) {
        if (!this.armed) return;
        if (this.target !== this.getTransport() || this.target.destroyed || this.target.mode !== 'stems') {
            this.disarm('Deck changed — Arm again.'); return;
        }
        if (now - this.lastSeen >= this.lossMs) {
            this.target.setCameraMix({}, this.config.smoothing);
            this.frozen = false;
            this.status = 'Tracking lost — manual mix restored; waiting to reacquire.';
        }
    }
    frame(sample, now, { persistent = false } = {}) {
        // A pointer is held intentionally, not evidence of a live camera frame.
        // It still passes the target/mode guards, but cannot expire as tracking loss.
        if (persistent && this.armed) this.lastSeen = now;
        this.tick(now);
        if (!this.armed) return;
        const { x, y, confidence, detected } = sample;
        const margin = this.config.margin;
        if (!detected || !Number.isFinite(confidence) || confidence < .6 ||
            !Number.isFinite(x) || !Number.isFinite(y) || x < margin || x > 1 - margin || y < margin || y > 1 - margin) return;
        this.lastSeen = now;
        if (this.frozen) return;
        this.target.setCameraMix(mapCameraPosition({ x, y }, this.config), this.config.smoothing);
        this.status = 'Armed — tracking.';
    }
    freeze() {
        if (!this.armed) return;
        this.frozen = !this.frozen;
        this.status = this.frozen ? 'Frozen — tracking loss still restores manual mix.' : 'Armed — tracking.';
    }
}
