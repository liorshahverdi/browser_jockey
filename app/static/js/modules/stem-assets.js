// Separate from project storage: eviction must never delete saved project audio.
export const STEM_CACHE_BYTES = 1024 ** 3;
export class StemAssetStore {
    constructor({ indexedDB = globalThis.indexedDB, maxBytes = STEM_CACHE_BYTES } = {}) {
        this.indexedDB = indexedDB;
        this.maxBytes = maxBytes;
    }
    async open() {
        if (!this.promise) this.promise = new Promise((resolve, reject) => {
            if (!this.indexedDB) return reject(new Error('Browser audio cache unavailable.'));
            const request = this.indexedDB.open('browser-jockey-stem-assets-v1', 1);
            request.onupgradeneeded = () => request.result.createObjectStore('sets', { keyPath: 'id' });
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
                const db = request.result;
                db.onversionchange = () => { db.close(); this.promise = null; };
                resolve(db);
            };
        });
        return this.promise;
    }
    async transaction(action) {
        const db = await this.open();
        return new Promise((resolve, reject) => {
            const tx = db.transaction('sets', 'readwrite');
            let result;
            tx.oncomplete = () => resolve(result);
            tx.onerror = tx.onabort = () => reject(tx.error || new Error('Stem cache transaction failed.'));
            action(tx.objectStore('sets'), value => { result = value; });
        });
    }
    get(id) {
        return this.transaction((store, done) => {
            const request = store.get(id);
            request.onsuccess = () => {
                const value = request.result;
                if (value) { value.lastUsed = Date.now(); store.put(value); }
                done(value || null);
            };
        });
    }
    put(asset) {
        const bytes = Object.values(asset.wavs).reduce((sum, blob) => sum + blob.size, 0);
        if (bytes > this.maxBytes) return Promise.reject(new Error('Stem set exceeds the audio cache budget.'));
        return this.transaction((store, done) => {
            const request = store.getAll();
            request.onsuccess = () => {
                const entries = request.result.filter(entry => entry.id !== asset.id).sort((a, b) => a.lastUsed - b.lastUsed);
                let total = entries.reduce((sum, entry) => sum + entry.bytes, bytes);
                for (const entry of entries) {
                    if (total <= this.maxBytes) break;
                    store.delete(entry.id); total -= entry.bytes;
                }
                store.put({ ...asset, bytes, lastUsed: Date.now() });
                done(bytes);
            };
        });
    }
    clear() { return this.transaction(store => store.clear()); }
    async close() { if (this.promise) { try { (await this.promise).close(); } catch (_) {} this.promise = null; } }
}
