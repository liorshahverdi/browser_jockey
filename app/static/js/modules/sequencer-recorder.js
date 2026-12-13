// One session owns its stream, chunks and callbacks through the final dataavailable.
export class SequencerRecorder {
    constructor(sequencer) {
        this.owner = sequencer;
        this.session = null;
    }

    async start() {
        if (this.session) return;
        const seq = this.owner;
        const session = { output: seq.outputGain, chunks: [] };
        this.session = session;
        if (seq.recordBtn) seq.recordBtn.disabled = true;
        if (seq.stopRecordBtn) seq.stopRecordBtn.disabled = false;
        if (seq.recordingSection) seq.recordingSection.style.display = 'block';
        if (seq.recordingTime) seq.recordingTime.textContent = '0:00';
        try {
            // A project restored from IndexedDB may not have opened live audio yet.
            if (!session.output) {
                await seq.ensureAudio?.();
                if (this.session !== session) return;
                session.output = seq.outputGain;
                if (!session.output) throw new Error('Sequencer audio unavailable.');
            }
            const context = session.output.context;
            if (context.state !== 'running') await context.resume();
            if (this.session !== session) return;
            if (seq.outputGain !== session.output) throw new Error('Audio routing changed. Please retry.');
            const destination = session.destination = context.createMediaStreamDestination();
            session.output.connect(destination);
            const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(type => MediaRecorder.isTypeSupported(type));
            const recorder = session.recorder = new MediaRecorder(destination.stream, {
                ...(mimeType && { mimeType }), audioBitsPerSecond: 128000
            });
            recorder.ondataavailable = event => {
                if (event.data.size) session.chunks.push(event.data);
            };
            recorder.onerror = event => this.fail(session, event.error);
            recorder.onstop = () => {
                if (this.session !== session) return;
                this.release();
                if (!session.started) return;
                if (!session.chunks.length) return alert('No recording data was captured.');
                seq.recordedBlob = new Blob(session.chunks, { type: recorder.mimeType });
                seq.showRecordedAudio();
            };
            recorder.onstart = () => {
                if (this.session !== session || session.stopping) return;
                try {
                    session.started = true;
                    const start = context.currentTime;
                    session.timer = setInterval(() => {
                        const elapsed = Math.floor(context.currentTime - start);
                        if (seq.recordingTime) seq.recordingTime.textContent = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`;
                    }, 250);
                    if (!seq.isPlaying) seq.play();
                } catch (error) { this.fail(session, error); }
            };
            recorder.start();
        } catch (error) { this.fail(session, error); }
    }

    stop() {
        const session = this.session;
        if (!session || session.stopping) return;
        session.stopping = true;
        if (this.owner.stopRecordBtn) this.owner.stopRecordBtn.disabled = true;
        if (!session.started) return this.release();
        clearInterval(session.timer);
        if (session.recorder.state !== 'inactive') session.recorder.stop();
    }

    fail(session, error) {
        if (session !== this.session) return;
        this.release();
        alert('Recording failed: ' + (error?.message || 'Audio recorder unavailable'));
    }

    release() {
        const session = this.session;
        if (!session) return;
        this.session = null;
        clearInterval(session.timer);
        const { recorder, output, destination } = session;
        if (recorder) {
            recorder.onstart = recorder.onerror = recorder.onstop = recorder.ondataavailable = null;
            if (recorder.state !== 'inactive') recorder.stop();
        }
        if (destination) {
            try { output.disconnect(destination); } catch { /* routing already removed */ }
            for (const track of destination.stream.getTracks()) track.stop();
        }
        if (this.owner.recordBtn) this.owner.recordBtn.disabled = false;
        if (this.owner.stopRecordBtn) this.owner.stopRecordBtn.disabled = true;
    }
}
