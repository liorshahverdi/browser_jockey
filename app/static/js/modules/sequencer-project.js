import { STEM_NAMES } from '../stem-spike/config.js';

function uniqueIds(items, kind) {
    const ids = new Set();
    for (const item of items) {
        if (!item.id || ids.has(item.id)) throw new Error(`Missing or duplicate ${kind} ID.`);
        ids.add(item.id);
    }
    return ids;
}

// Validate the complete reference graph before touching live tracks or their DOM.
export function validateProject(project) {
    const { clips, tracks = [], stemGroups = [] } = project;
    if (![clips, tracks, stemGroups].every(Array.isArray)) throw new Error('Invalid project structure.');
    if ([project.bpm, project.zoomLevel, project.numberOfBars].some(n => n != null && (!Number.isFinite(n) || n <= 0))) {
        throw new Error('Invalid timeline settings.');
    }
    const sources = uniqueIds(clips, 'source');
    uniqueIds(tracks, 'track');
    const groups = uniqueIds(stemGroups, 'stem group');
    const placements = tracks.flatMap(track => track.clips ?? []);
    uniqueIds(placements, 'placement');
    for (const clip of clips) {
        if (!(Number.isFinite(clip.duration) && clip.duration > 0)) throw new Error(`Invalid duration: ${clip.name}`);
    }
    for (const p of placements) {
        const source = p.sourceClipId || p.clipId;
        if (!sources.has(source)) throw new Error(`Missing source: ${source}`);
        if ([p.startBar, p.trimStart, p.trimEnd].some(n => n != null && (!Number.isFinite(n) || n < 0))) {
            throw new Error(`Invalid placement: ${p.id}`);
        }
        if (p.stemGroupId && !groups.has(p.stemGroupId)) throw new Error(`Missing stem group: ${p.stemGroupId}`);
    }
    for (const group of stemGroups) {
        const members = placements.filter(p => p.stemGroupId === group.id);
        const roles = ['original', ...STEM_NAMES];
        const accounted = [...members.map(p => p.stemRole), ...(group.removedRoles ?? [])];
        if (!['original', 'stems'].includes(group.mode) || !members.length ||
            accounted.length !== roles.length || roles.some(role => !accounted.includes(role))) {
            throw new Error(`Incomplete stem group: ${group.id}. Check the original and stem lanes.`);
        }
    }
}

export async function prepareProject(db, project, context) {
    validateProject(project);
    const clips = new Map();
    const decoded = new Map();
    for (const data of project.clips) {
        try {
            const key = data.audioKey ?? data.id;
            if (!decoded.has(key)) decoded.set(key, await db.loadAudioBuffer(key, context));
            const audioBuffer = decoded.get(key);
            clips.set(data.id, {
                startTime: 0, endTime: data.duration, detectedBPM: 0, appliedStretchRatio: 1,
                manualStretch: 1, manualPitch: 0, autoTimestretched: false, renderingStatus: 'pending',
                ...data, audioBuffer, fullBuffer: audioBuffer
            });
        } catch (error) {
            throw new Error(`Cannot restore ${data.name || data.id}: ${error.message}`);
        }
    }
    return clips;
}
