function save(blob, extension) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `scope-${Date.now()}.${extension}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

export function scopeExport(canvas, masterStream, notify, refresh) {
    let recorder, monitor, mirror;
    function photo() {
        canvas.toBlob(blob => blob ? save(blob,'png') : notify('Snapshot failed'));
    }
    function record() {
        if (recorder) {
            if (recorder.state !== 'inactive') recorder.stop();
            return;
        }
        const audio = masterStream()?.getAudioTracks().find(track => track.readyState === 'live');
        if (!audio) return notify('Start audio first to record the master mix.');
        let stream;
        function finish() {
            stream?.getTracks().forEach(track => track.stop());
            recorder = null;
            refresh();
        }
        try {
            stream = canvas.captureStream(30);
            // Stop only tracks owned by this export, never the mixer's recording track.
            stream.addTrack(audio.clone());
            const type = ['video/webm;codecs=vp8,opus','video/webm','video/mp4'].find(t => MediaRecorder.isTypeSupported(t));
            recorder = new MediaRecorder(stream,type ? {mimeType:type} : {});
            const chunks = [];
            recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
            recorder.onstop = () => {
                const mime = chunks[0]?.type || recorder.mimeType;
                finish();
                if (chunks.length) save(new Blob(chunks,{type:mime}),mime.includes('mp4') ? 'mp4' : 'webm');
                else notify('No video captured.');
            };
            recorder.onerror = () => notify('Video recording interrupted.');
            recorder.start(1000);
            refresh();
        } catch {
            finish();
            notify('Video recording unavailable in this browser.');
        }
    }
    function popout() {
        if (monitor && !monitor.closed) return monitor.focus();
        // No URL or user input: draw into a new, same-origin blank document.
        monitor = window.open();
        if (!monitor) return notify('Allow pop-ups for the scope monitor.');
        monitor.opener = null;
        monitor.document.title = 'Browser Jockey · Scope';
        monitor.document.body.style.cssText = 'margin:0;background:black;overflow:hidden';
        const screen = monitor.document.createElement('canvas');
        screen.style.cssText = 'width:100vw;height:100vh;object-fit:contain;cursor:none';
        monitor.document.body.append(screen);
        screen.ondblclick = () => screen.requestFullscreen?.();
        mirror = screen.getContext('2d');
        copy();
        refresh();
    }
    function copy() {
        if (!monitor || monitor.closed) return;
        if (mirror.canvas.width !== canvas.width || mirror.canvas.height !== canvas.height) {
            mirror.canvas.width = canvas.width;
            mirror.canvas.height = canvas.height;
        }
        mirror.drawImage(canvas,0,0);
    }
    return {photo, record, popout, copy,
        get recording() { return Boolean(recorder); },
        get active() { return Boolean(recorder || (monitor && !monitor.closed)); },
        destroy() {
            if (recorder?.state === 'recording') recorder.stop();
            monitor?.close();
        }
    };
}
