// Opt-in measurements only. Keep counters, never filenames, audio or an event log.
let activeMonitor = null;

export function performanceSnapshot() {
    return activeMonitor?.snapshot() ?? null;
}

function durationStats() {
    return { count: 0, lastMs: 0, maxMs: 0, totalMs: 0 };
}

function observeDuration(stats, ms) {
    stats.count++;
    stats.lastMs = Math.round(ms);
    stats.maxMs = Math.max(stats.maxMs, stats.lastMs);
    stats.totalMs += stats.lastMs;
}

function sourceBytes(clips) {
    // Deck and sequencer frequently reference the same AudioBuffer.
    const unique = new Set();
    let bytes = 0;
    for (const { audioBuffer } of clips.values()) {
        if (!audioBuffer || unique.has(audioBuffer)) continue;
        unique.add(audioBuffer);
        bytes += audioBuffer.length * audioBuffer.numberOfChannels * 4;
    }
    return bytes;
}

export class PerformanceMonitor {
    constructor() {
        this.loads = durationStats();
        this.decodes = durationStats();
        this.longTasks = null;
        this.recording = null;
    }

    mount(readEngine) {
        activeMonitor = this;
        this.readEngine = readEngine;
        if (globalThis.PerformanceObserver?.supportedEntryTypes.includes('longtask')) {
            this.longTasks = durationStats();
            this.observer = new PerformanceObserver(list => {
                for (const task of list.getEntries()) {
                    observeDuration(this.longTasks, task.duration);
                    const take = this.recording;
                    if (take && task.startTime >= take.startedMs && task.startTime < (take.stoppedMs ?? Infinity)) {
                        observeDuration(take.longTasks, task.duration);
                    }
                }
            });
            this.observer.observe({ type: 'longtask' });
        }

        this.outputChecks = [1, 2].map(deck => mountOutputCheck(deck, readEngine));
        this.panel = document.createElement('details');
        this.panel.id = 'performancePanel';
        const summary = document.createElement('summary');
        summary.textContent = 'Live performance diagnostics';
        const output = document.createElement('pre');
        output.style.whiteSpace = 'pre-wrap';
        this.panel.append(summary, output);
        document.getElementById('trackLibrary').after(this.panel);
        const render = () => { output.textContent = describe(this.snapshot()); };
        this.panel.ontoggle = () => {
            clearInterval(this.timer);
            if (this.panel.open) {
                render();
                this.timer = setInterval(render, 1000);
            }
        };
    }

    deckLoaded(start, decoded) {
        observeDuration(this.decodes, decoded - start);
        observeDuration(this.loads, performance.now() - start);
    }

    beginTake(rate) {
        this.recording = {
            startedMs: performance.now(), stoppedMs: null, finalizeMs: null,
            rate, bytes: 0, pending: 0, maxPending: 0,
            writes: durationStats(), longTasks: this.longTasks ? durationStats() : null
        };
    }

    endTake() {
        if (this.recording) this.recording.stoppedMs ??= performance.now();
    }

    fileClosed() {
        this.recording.finalizeMs = Math.round(performance.now() - this.recording.stoppedMs);
    }

    // This measures the main-thread queue, not undelivered audio-thread messages.
    queuedBlock() {
        const take = this.recording;
        take.pending++;
        take.maxPending = Math.max(take.maxPending, take.pending);
        const queued = performance.now();
        return bytes => {
            take.pending--;
            take.bytes = bytes;
            observeDuration(take.writes, performance.now() - queued);
        };
    }

    discardPending() {
        if (this.recording) this.recording.pending = 0;
    }

    snapshot() {
        const { context, clips, workers, phase } = this.readEngine();
        return structuredClone({
            audio: context?.state ?? 'not started',
            sources: clips.size,
            sourcePcmBytes: sourceBytes(clips),
            keyWorkers: workers,
            loads: this.loads,
            decodes: this.decodes,
            longTasks: this.longTasks,
            phase,
            recording: this.recording
        });
    }

    destroy() {
        for (const remove of this.outputChecks) remove();
        clearInterval(this.timer);
        this.observer?.disconnect();
        this.panel.remove();
        activeMonitor = null;
    }
}

// Compare the deck and the last analyser feeding the speakers. Neither
// reading can establish that the browser or the physical device is audible.
function mountOutputCheck(deck, readEngine) {
    const row = document.createElement('div');
    row.className = 'output-check';
    const levels = document.createElement('span');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Test speakers';
    button.title = 'Play a quiet beep directly to the browser output, bypassing mixer volume and recording';
    row.append(levels, button);
    document.getElementById(`vuMeterRow${deck}`).after(row);

    const refresh = () => {
        const { context, deckMeters, outputMeter, level } = readEngine();
        const meter = deckMeters[deck - 1];
        row.hidden = !meter || !outputMeter;
        if (row.hidden) return;
        const format = db => db < -90 ? 'silent' : `${Math.round(db)} dB`.replace('-', '−');
        levels.textContent = context.state === 'running'
            ? `Deck ${deck} ${format(level(meter))} · Master ${format(level(outputMeter))}`
            : `Audio: ${context.state}`;
    };
    refresh();
    const timer = setInterval(refresh, 250);
    button.onclick = async () => {
        button.disabled = true;
        try {
            await speakerBeep(readEngine().context);
        } catch (error) {
            button.textContent = `Test failed: ${error.name}`;
        } finally {
            button.disabled = false;
        }
    };
    return () => {
        clearInterval(timer);
        row.remove();
    };
}

async function speakerBeep(context) {
    await context.resume();
    const tone = context.createOscillator();
    const volume = context.createGain();
    const start = context.currentTime;
    tone.frequency.value = 880;
    volume.gain.setValueAtTime(0, start);
    volume.gain.linearRampToValueAtTime(.04, start + .025);
    volume.gain.setValueAtTime(.04, start + .65);
    volume.gain.linearRampToValueAtTime(0, start + .7);
    tone.connect(volume);
    volume.connect(context.destination);
    return new Promise(resolve => {
        tone.onended = () => {
            tone.disconnect();
            volume.disconnect();
            resolve();
        };
        tone.start(start);
        tone.stop(start + .7);
    });
}

function describe({ audio, sources, sourcePcmBytes, keyWorkers, loads, decodes, longTasks, phase, recording }) {
    const lines = [
        `Audio: ${audio} · ${keyWorkers} key workers · ${sources} source clips (${(sourcePcmBytes / 1048576).toFixed(1)} MiB PCM)`,
        `Deck loads: ${loads.count} · latest ${loads.lastMs} ms (read/setup/decode ${decodes.lastMs} ms) · worst ${loads.maxMs} ms`,
        longTasks ? `UI tasks ≥50 ms: ${longTasks.count} · worst ${longTasks.maxMs} ms` : 'UI long-task reporting unavailable',
        `Live WAV: ${phase}`
    ];
    if (recording) {
        if (recording.finalizeMs !== null) lines.push(`Stop to file close: ${recording.finalizeMs} ms`);
        if (recording.longTasks) {
            lines.push(`During take: ${recording.longTasks.count} long UI tasks · worst ${recording.longTasks.maxMs} ms`);
        }
        lines.push(`Written: ${(recording.bytes / 1e6).toFixed(1)} MB · pending blocks: ${recording.pending} (peak ${recording.maxPending}) · worst queue + write ${recording.writes.maxMs} ms`);
    }
    return lines.join('\n');
}
