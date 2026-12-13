import { detectKey } from './audio-utils.js';

self.onmessage = ({ data: { samples, sampleRate } }) => {
    self.postMessage(detectKey({ sampleRate, getChannelData: () => samples }));
};
