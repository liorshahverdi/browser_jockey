export class SeparationJob {
  constructor({ createWorker = () => new Worker(new URL('./separation-worker.js', import.meta.url), { type: 'module' }),
    timeoutMs = 8 * 60 * 1000 } = {}) {
    this.createWorker = createWorker;
    this.timeoutMs = timeoutMs;
    this.current = null;
    this.sequence = 0;
  }

  run(payload, onProgress = () => {}) {
    this.cancel();
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      let worker;
      try { worker = this.createWorker(); } catch (error) { reject(error); return; }
      const finish = (error, result) => {
        if (this.current?.id !== id) return;
        clearTimeout(this.current.timer);
        this.current = null;
        worker.onmessage = null;
        worker.onerror = null;
        worker.terminate();
        if (error) reject(error); else resolve(result);
      };
      const armTimeout = () => setTimeout(() => finish(new Error('Separation timed out while waiting for progress. Try a different device/backend.')), this.timeoutMs);
      this.current = { id, worker, timer: armTimeout(), finish };
      worker.onerror = event => finish(new Error(event.message || 'Separation worker failed to load.'));
      worker.onmessage = ({ data }) => {
        if (this.current?.id !== id || data.id !== id) return;
        if (data.type === 'progress') {
          clearTimeout(this.current.timer);
          this.current.timer = armTimeout();
          onProgress(data);
        }
        if (data.type === 'result') finish(null, data);
        if (data.type === 'error') finish(new Error(data.message));
      };
      try { worker.postMessage({ ...payload, type: 'separate', id }, [payload.mix.buffer]); }
      catch (error) { finish(error); }
    });
  }

  cancel() {
    this.current?.finish(new DOMException('Cancelled', 'AbortError'));
  }

  destroy() { this.cancel(); }
}
