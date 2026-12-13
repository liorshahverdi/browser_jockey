import { StemSeparationService } from './stem-service.js';
import { STEM_NAMES } from '../stem-spike/config.js';

export const placements = sequencer => sequencer.sequencerTracks.flatMap(track => track.clips);
export function stemPlacementAudible(sequencer, placement) {
    const group = sequencer.stemGroups?.get(placement.stemGroupId);
    if (placement.stemGroupId && !group) return placement.stemRole === 'original';
    return !group || (group.mode === 'original') === (placement.stemRole === 'original');
}

export function drawPlacementWaveform(sequencer, placement, width) {
    const clip = placement.sourceClip;
    const buffer = clip.fullBuffer || clip.audioBuffer;
    const offset = clip.startTime || 0;
    const tail = Math.max(0, buffer.duration - offset - clip.duration);
    sequencer.drawWaveform(placement.element, buffer, width,
        offset + (placement.trimStart || 0), tail + (placement.trimEnd || 0));
}

export function syncStemPlacements(sequencer, changed) {
    if (!changed.stemGroupId) return;
    for (const member of placements(sequencer).filter(p => p.stemGroupId === changed.stemGroupId)) {
        member.barPosition = changed.barPosition;
        member.pixelPosition = changed.barPosition * sequencer.barWidth;
        member.trimStart = changed.trimStart;
        member.trimEnd = changed.trimEnd;
        const width = (member.sourceClip.duration - member.trimStart - member.trimEnd) /
            ((60 / sequencer.currentBPM) * 4) * sequencer.barWidth;
        member.element.style.left = `${member.pixelPosition}px`;
        member.element.style.width = `${Math.max(1, width)}px`;
        drawPlacementWaveform(sequencer, member, width);
        const timeline = member.element.parentElement;
        if (timeline) sequencer.expandTimelineToFitClips(timeline);
    }
}

// Decode everything before mutating the arrangement. Original and derived placements
// share an explicit group; audio lives in normal project storage, not the evictable cache.
export async function insertStemAsset(sequencer, clip, original, asset, check = () => {}) {
    const context = new OfflineAudioContext(2, 1, sequencer.audioContext?.sampleRate || asset.metadata.sampleRate);
    const buffers = [];
    for (const name of STEM_NAMES) {
        const existing = sequencer.clips.get(`stem:${asset.id}:${name}`);
        const buffer = existing?.audioBuffer || await context.decodeAudioData(await asset.wavs[name].arrayBuffer());
        check();
        if (buffer.numberOfChannels !== 2 ||
            Math.abs(buffer.duration - asset.metadata.frames / asset.metadata.sampleRate) > 2 / buffer.sampleRate ||
            (buffers.length && buffer.length !== buffers[0].buffer.length)) throw new Error('Invalid aligned stem output.');
        buffers.push({ name, buffer });
    }
    check();
    const groupId = `stem-group-${crypto.randomUUID()}`;
    const tracks = [], addedClips = [];
    const sourceId = clip.id;
    const bar = original?.barPosition ?? 0;
    let createdOriginal = false;
    try {
        if (!original) {
            const track = sequencer.addSequencerTrack(`Original: ${clip.name}`);
            tracks.push(track.id);
            sequencer.addClipToTrack(track.id, clip, bar * sequencer.barWidth, { id: crypto.randomUUID() });
            original = track.clips.at(-1);
            createdOriginal = true;
        }
        for (const { name, buffer } of buffers) {
            // Reuse source AudioBuffers/IDs when the same asset is placed again.
            const id = `stem:${asset.id}:${name}`;
            if (!sequencer.clips.has(id)) {
                addedClips.push(id);
                sequencer.addClip(id, `${name}: ${clip.name}`, buffer, buffer.duration, 0, null, { detectTempo: false });
                sequencer.clips.get(id).stemAsset = { ...asset.metadata, id: asset.id, name };
            }
            const track = sequencer.addSequencerTrack(`${name}: ${clip.name}`, { volume: 1 });
            tracks.push(track.id);
            sequencer.addClipToTrack(track.id, sequencer.clips.get(id), bar * sequencer.barWidth, {
                id: crypto.randomUUID(), stemGroupId: groupId, stemRole: name,
                trimStart: original.trimStart, trimEnd: original.trimEnd
            });
        }
        // Pin the original independently of mutable source-list IDs, so later
        // source replacement cannot retarget a saved group.
        const originalId = `${groupId}:original`;
        addedClips.push(originalId);
        const pinnedOriginal = { ...clip, id: originalId, name: `Original: ${clip.name}` };
        sequencer.clips.set(originalId, pinnedOriginal);
        original.sourceClip = pinnedOriginal;
        original.element.dataset.sourceClipId = originalId;
        sequencer.stemGroups.set(groupId, { id: groupId, sourceClipId: originalId, originSourceId: sourceId, assetId: asset.id,
            metadata: asset.metadata, mode: 'stems' });
        original.stemGroupId = groupId;
        original.stemRole = 'original';
        // addClipToTrack can change zoom; derive all positions from musical bars.
        original.barPosition = bar;
        syncStemPlacements(sequencer, original);
        sequencer.updateClipsList();
        sequencer.stemPreparation?.refresh();
        return groupId;
    } catch (error) {
        sequencer.stemGroups.delete(groupId);
        if (original && !createdOriginal) {
            delete original.stemGroupId; delete original.stemRole;
            original.sourceClip = clip; original.element.dataset.sourceClipId = clip.id;
        }
        for (const id of tracks) sequencer.deleteTrack(id);
        for (const id of addedClips) sequencer.clips.delete(id);
        sequencer.updateClipsList();
        throw error;
    }
}

export class SequencerStemPreparation {
    constructor(sequencer, service = new StemSeparationService()) {
        this.sequencer = sequencer;
        this.service = service;
        this.busy = false;
        this.cancelled = false;
    }
    mount() {
        const anchor = document.getElementById('sequencerStemStatus');
        if (!anchor) return;
        const panel = document.createElement('div');
        panel.className = 'stem-preparation-controls';
        this.cache = document.createElement('input'); this.cache.type = 'checkbox';
        const label = document.createElement('label');
        label.append(this.cache, ' Remember separated audio in this browser (up to 1 GiB; oldest sets evicted)');
        this.cancelButton = document.createElement('button'); this.cancelButton.type = 'button';
        this.cancelButton.textContent = 'Cancel preparation'; this.cancelButton.disabled = true;
        this.cancelButton.onclick = () => this.cancel();
        this.clearButton = document.createElement('button'); this.clearButton.type = 'button';
        this.clearButton.textContent = 'Clear prepared audio cache';
        this.clearButton.onclick = async () => {
            try { await this.service.clearCache(); this.status.textContent = 'Prepared audio cache cleared; saved projects and model cache are unchanged.'; }
            catch (error) { this.status.textContent = error.message; }
        };
        this.status = document.createElement('p'); this.status.setAttribute('role', 'status');
        this.status.id = 'stemPreparationStatus';
        this.status.textContent = 'Prepare stems from a source clip or timeline placement. Raw source audio is used; effects are not baked in.';
        panel.append(label, this.cancelButton, this.clearButton, this.status);
        anchor.after(panel);
    }
    button(clip, placement = null) {
        const button = document.createElement('button'); button.type = 'button';
        button.className = 'prepare-stems-button'; button.textContent = 'Prepare stems';
        button.draggable = false;
        button.addEventListener('mousedown', event => event.stopPropagation());
        button.addEventListener('dblclick', event => event.stopPropagation());
        button.addEventListener('click', event => {
            event.stopPropagation();
            const group = this.sequencer.stemGroups.get(placement?.stemGroupId);
            if (group) {
                if (this.sequencer.isPlaying || this.sequencer.isRecording) {
                    this.status.textContent = 'Stop playback/recording before switching original/stems.'; return;
                }
                group.mode = group.mode === 'stems' ? 'original' : 'stems'; this.refresh();
            } else void this.prepare(clip, placement);
        });
        return button;
    }
    decorate(placement) {
        placement.stemButton = this.button(placement.sourceClip, placement);
        placement.element.append(placement.stemButton);
    }
    refresh() {
        for (const p of placements(this.sequencer)) {
            const group = this.sequencer.stemGroups.get(p.stemGroupId);
            if (p.stemButton) p.stemButton.textContent = group ? `Use ${group.mode === 'stems' ? 'original' : 'stems'}` : 'Prepare stems';
            p.element.style.opacity = stemPlacementAudible(this.sequencer, p) ? '' : '0.45';
        }
    }
    invalidate() {
        if (this.busy && this.sourceClip && (this.sequencer.clips.get(this.sourceClip.id) !== this.sourceClip ||
            (this.sourcePlacement && !placements(this.sequencer).includes(this.sourcePlacement)))) this.cancel();
    }
    // Only explicit edits may reduce the set of roles required on restore.
    removed(placements) {
        for (const { stemGroupId, stemRole } of placements) {
            const group = this.sequencer.stemGroups.get(stemGroupId);
            if (!group) continue;
            group.removedRoles ??= [];
            group.removedRoles.push(stemRole);
            if (group.removedRoles.length === STEM_NAMES.length + 1) {
                this.sequencer.stemGroups.delete(stemGroupId);
            }
        }
        this.restore();
    }
    restore() {
        this.invalidate();
        for (const [id, group] of this.sequencer.stemGroups) {
            const members = placements(this.sequencer).filter(p => p.stemGroupId === id);
            // Missing/corrupt saved stems must never silently enable original + stems.
            if (STEM_NAMES.some(name => members.filter(p => p.stemRole === name).length !== 1)) group.mode = 'original';
            const original = members.find(p => p.stemRole === 'original');
            if (original) syncStemPlacements(this.sequencer, original);
        }
        this.refresh();
    }
    cancel() {
        this.cancelled = true; this.service.cancel();
        if (this.busy && this.status) this.status.textContent = 'Cancelling; waiting for any browser render/decode to finish…';
    }
    async prepare(clip, placement) {
        if (this.busy) return;
        if (this.externalBusy?.()) { this.status.textContent = 'Wait for deck preparation to finish.'; return; }
        const seq = this.sequencer;
        this.busy = true; this.cancelled = false;
        const buffer = clip.fullBuffer || clip.audioBuffer;
        const check = () => {
            if (this.cancelled) throw new DOMException('Cancelled', 'AbortError');
            if (seq.isPlaying || seq.isRecording) throw new Error('Stop sequencer playback/recording before preparing stems.');
            if (seq.clips.get(clip.id) !== clip || (clip.fullBuffer || clip.audioBuffer) !== buffer ||
                (placement && !placements(seq).includes(placement))) throw new Error('Source changed or was removed; result was not inserted.');
        };
        try {
            check();
            if (clip.stemAsset) throw new Error('Choose an original source rather than separating an already derived stem.');
            if (!placement) {
                const existing = placements(seq).filter(p => p.sourceClip === clip);
                if (existing.length > 1) throw new Error('This source has multiple placements. Use Prepare stems on the intended timeline clip.');
                placement = existing[0];
            }
            this.sourceClip = clip; this.sourcePlacement = placement;
            if (placement?.stemGroupId) throw new Error('This placement already has stems. Use its original/stems switch.');
            if (!confirm('Prepare raw-source AI stems locally? This downloads a 166 MB model and runtime from third-party hosts, can use over 2 GB memory and take tens of minutes. Audio is not uploaded. Avoid live performance while processing.')) return;
            this.cancelButton.disabled = false; this.clearButton.disabled = true;
            const asset = await this.service.separate({ buffer, offset: clip.startTime || 0, duration: clip.duration,
                consent: true, cacheAudio: this.cache.checked,
                onProgress: data => { this.status.textContent = data.message; } });
            check();
            this.status.textContent = 'Decoding aligned stems for the sequencer…';
            await insertStemAsset(seq, clip, placement, asset, check);
            this.status.textContent = `${asset.reused ? 'Reused cached' : 'Prepared'} stems. Move/trim edits are linked; original is retained but silent in stems mode. Save the project to keep the group.${asset.cacheWarning ? ` Audio cache unavailable: ${asset.cacheWarning}` : ''}`;
        } catch (error) {
            this.status.textContent = error.name === 'AbortError' ? 'Preparation cancelled; arrangement unchanged.' : `Preparation failed: ${error.message}`;
        } finally {
            this.busy = false; this.sourceClip = null; this.sourcePlacement = null;
            this.cancelButton.disabled = true; this.clearButton.disabled = false;
        }
    }
    destroy() { this.cancel(); this.service.destroy(); }
}
