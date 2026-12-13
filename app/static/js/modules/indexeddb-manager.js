/**
 * IndexedDB Manager
 * Handles storage and retrieval of AudioBuffers for sequencer projects
 */

function resultOf(request) {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

// Compute outside the transaction: awaiting Web Crypto would let IndexedDB commit.
// Include rate and channel order, and scope keys to the project for safe deletion.
async function pcmKey(projectId, buffer) {
    const hashes = [];
    for (let i = 0; i < buffer.numberOfChannels; i++) {
        const digest = await crypto.subtle.digest('SHA-256', buffer.getChannelData(i));
        hashes.push(Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join(''));
    }
    return JSON.stringify(['pcm-v1', projectId, buffer.sampleRate, ...hashes]);
}

export class IndexedDBManager {
    constructor(dbName = 'BrowserJockeyDB', version = 1) {
        this.dbName = dbName;
        this.version = version;
        this.db = null;
    }

    /**
     * Initialize the database
     * @returns {Promise<IDBDatabase>}
     */
    async init() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(this.dbName, this.version);

            request.onerror = () => {
                console.error('Failed to open IndexedDB:', request.error);
                reject(request.error);
            };

            request.onsuccess = () => {
                this.db = request.result;
                console.log('✅ IndexedDB opened successfully');
                resolve(this.db);
            };

            request.onupgradeneeded = (event) => {
                const db = event.target.result;

                // Create object stores if they don't exist
                if (!db.objectStoreNames.contains('audioBuffers')) {
                    const audioStore = db.createObjectStore('audioBuffers', { keyPath: 'id' });
                    audioStore.createIndex('projectId', 'projectId', { unique: false });
                    console.log('Created audioBuffers object store');
                }

                if (!db.objectStoreNames.contains('projects')) {
                    db.createObjectStore('projects', { keyPath: 'id' });
                    console.log('Created projects object store');
                }
            };
        });
    }

    /**
     * Store an AudioBuffer
     * @param {string} id - Unique identifier for the buffer
     * @param {AudioBuffer} audioBuffer - The audio buffer to store
     * @param {string} projectId - Associated project ID
     * @param {object} metadata - Additional metadata
     * @returns {Promise<void>}
     */
    async saveAudioBuffer(id, audioBuffer, projectId, metadata = {}, snapshot = null) {
        if (!this.db) await this.init();

        // Convert AudioBuffer to transferable format
        const bufferData = {
            id,
            projectId,
            numberOfChannels: audioBuffer.numberOfChannels,
            length: audioBuffer.length,
            sampleRate: audioBuffer.sampleRate,
            channels: [],
            metadata,
            timestamp: Date.now()
        };

        // Extract channel data
        for (let i = 0; i < audioBuffer.numberOfChannels; i++) {
            bufferData.channels.push(audioBuffer.getChannelData(i));
        }

        // Snapshot callers own the transaction and wait for its final commit below.
        if (snapshot) return resultOf(snapshot.objectStore('audioBuffers').put(bufferData));
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(['audioBuffers'], 'readwrite');
            const store = transaction.objectStore('audioBuffers');
            const request = store.put(bufferData);

            // A successful put request can still be followed by a transaction
            // abort (for example quota failure). Acknowledge durable commit only.
            transaction.oncomplete = () => {
                console.log(`💾 Saved audio buffer: ${id}`);
                resolve();
            };
            transaction.onabort = transaction.onerror = () => reject(transaction.error || request.error || new Error('Audio save aborted.'));

            request.onerror = () => {
                console.error('Failed to save audio buffer:', request.error);
                reject(request.error);
            };
        });
    }

    // Publish PCM, arrangement and the previous revision as one atomic update.
    async saveSnapshot(id, project, buffers) {
        if (!this.db) await this.init();
        const assets = new Map();
        const keys = new Map();
        for (const clip of project.clips) {
            const buffer = buffers.get(clip.id);
            if (!buffer) throw new Error(`Missing audio: ${clip.name}`);
            if (!keys.has(buffer)) keys.set(buffer, await pcmKey(id, buffer));
            clip.audioKey = keys.get(buffer);
            assets.set(clip.audioKey, buffer);
        }

        const tx = this.db.transaction(['projects', 'audioBuffers'], 'readwrite');
        const committed = new Promise((resolve, reject) => {
            tx.oncomplete = () => resolve();
            tx.onabort = () => reject(tx.error || new Error('Project save aborted.'));
        });
        try {
            const projects = tx.objectStore('projects');
            const audio = tx.objectStore('audioBuffers');
            const current = await resultOf(projects.get(id));
            const expired = current?.previous;
            if (current) delete current.previous;
            for (const [key, buffer] of assets) {
                if (await resultOf(audio.getKey(key)) === undefined) {
                    await this.saveAudioBuffer(key, buffer, id, {}, tx);
                }
            }
            const retained = new Set(current?.clips?.map(c => c.audioKey ?? c.id));
            for (const clip of expired?.clips ?? []) {
                const key = clip.audioKey ?? clip.id;
                if (!assets.has(key) && !retained.has(key)) audio.delete(key);
            }
            await resultOf(projects.put({ ...project, id, savedAt: Date.now(), previous: current }));
        } catch (error) {
            try { tx.abort(); } catch { /* already aborted by IndexedDB */ }
            await committed.catch(() => {});
            throw error;
        }
        await committed;
    }

    /**
     * Retrieve an AudioBuffer
     * @param {string} id - Buffer identifier
     * @param {AudioContext} audioContext - Audio context to create buffer
     * @returns {Promise<AudioBuffer>}
     */
    async loadAudioBuffer(id, audioContext) {
        if (!this.db) await this.init();

        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(['audioBuffers'], 'readonly');
            const store = transaction.objectStore('audioBuffers');
            const request = store.get(id);

            request.onsuccess = () => {
                const bufferData = request.result;
                if (!bufferData) {
                    reject(new Error(`Audio buffer not found: ${id}`));
                    return;
                }

                try {
                    const { channels, numberOfChannels, length, sampleRate } = bufferData;
                    if (channels.length !== numberOfChannels || channels.some(c => !(c instanceof Float32Array) || c.length !== length)) {
                        throw new Error('Incomplete PCM channel data.');
                    }
                    const audioBuffer = audioContext.createBuffer(numberOfChannels, length, sampleRate);
                    channels.forEach((channel, i) => audioBuffer.copyToChannel(channel, i));
                    resolve(audioBuffer);
                } catch (error) {
                    reject(error);
                }
            };

            request.onerror = () => {
                console.error('Failed to load audio buffer:', request.error);
                reject(request.error);
            };
            transaction.onabort = () => reject(transaction.error || new Error('Audio read aborted.'));
        });
    }

    /**
     * Save project metadata
     * @param {string} id - Project ID
     * @param {object} projectData - Project data to save
     * @returns {Promise<void>}
     */
    async saveProject(id, projectData) {
        if (!this.db) await this.init();

        const project = {
            id,
            ...projectData,
            savedAt: Date.now()
        };

        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(['projects'], 'readwrite');
            const store = transaction.objectStore('projects');
            const request = store.put(project);

            transaction.oncomplete = () => {
                console.log(`💾 Saved project: ${id}`);
                resolve();
            };
            transaction.onabort = transaction.onerror = () => reject(transaction.error || request.error || new Error('Project save aborted.'));

            request.onerror = () => {
                console.error('Failed to save project:', request.error);
                reject(request.error);
            };
        });
    }

    /**
     * Load project metadata
     * @param {string} id - Project ID
     * @returns {Promise<object>}
     */
    async loadProject(id) {
        if (!this.db) await this.init();

        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(['projects'], 'readonly');
            const store = transaction.objectStore('projects');
            const request = store.get(id);

            request.onsuccess = () => {
                const project = request.result;
                if (!project) {
                    reject(new Error(`Project not found: ${id}`));
                    return;
                }

                console.log(`📂 Loaded project: ${id}`);
                resolve(project);
            };

            request.onerror = () => {
                console.error('Failed to load project:', request.error);
                reject(request.error);
            };
        });
    }

    /**
     * List all projects
     * @returns {Promise<Array>}
     */
    async listProjects() {
        if (!this.db) await this.init();

        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(['projects'], 'readonly');
            const store = transaction.objectStore('projects');
            const request = store.getAll();

            request.onsuccess = () => {
                resolve(request.result);
            };

            request.onerror = () => {
                reject(request.error);
            };
        });
    }

    /**
     * Delete a project and its associated audio buffers
     * @param {string} projectId - Project ID
     * @returns {Promise<void>}
     */
    async deleteProject(projectId) {
        if (!this.db) await this.init();

        // Delete project metadata
        await new Promise((resolve, reject) => {
            const transaction = this.db.transaction(['projects'], 'readwrite');
            const store = transaction.objectStore('projects');
            const request = store.delete(projectId);

            request.onsuccess = () => resolve();
            request.onerror = () => reject(request.error);
        });

        // Delete associated audio buffers
        await new Promise((resolve, reject) => {
            const transaction = this.db.transaction(['audioBuffers'], 'readwrite');
            const store = transaction.objectStore('audioBuffers');
            const index = store.index('projectId');
            const request = index.openCursor(IDBKeyRange.only(projectId));

            request.onsuccess = (event) => {
                const cursor = event.target.result;
                if (cursor) {
                    cursor.delete();
                    cursor.continue();
                } else {
                    resolve();
                }
            };

            request.onerror = () => reject(request.error);
        });

        console.log(`🗑️ Deleted project: ${projectId}`);
    }

    /**
     * Get storage usage statistics
     * @returns {Promise<object>}
     */
    async getStorageStats() {
        if (!this.db) await this.init();

        const stats = {
            projects: 0,
            audioBuffers: 0,
            totalSize: 0
        };

        // Count projects
        const projects = await this.listProjects();
        stats.projects = projects.length;

        // Count and size audio buffers
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(['audioBuffers'], 'readonly');
            const store = transaction.objectStore('audioBuffers');
            const request = store.getAll();

            request.onsuccess = () => {
                const buffers = request.result;
                stats.audioBuffers = buffers.length;
                
                buffers.forEach(buffer => {
                    buffer.channels.forEach(channel => {
                        stats.totalSize += channel.byteLength;
                    });
                });

                stats.totalSizeMB = (stats.totalSize / (1024 * 1024)).toFixed(2);
                resolve(stats);
            };

            request.onerror = () => reject(request.error);
        });
    }
}
