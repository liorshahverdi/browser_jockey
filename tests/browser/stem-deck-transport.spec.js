import { test, expect } from '@playwright/test';

test('native audio rendering sums aligned stems and isolates two deck transports', async ({ page }) => {
    await page.goto('/browser_jockey/');
    const results = await page.evaluate(async () => {
        const { StemDeckTransport } = await import('/browser_jockey/app/static/js/modules/stem-deck-transport.js');
        const results = [];
        for (const scenario of ['original', 'stems', 'solo', 'two-decks']) {
            const context = new OfflineAudioContext(2, 1024, 44100);
            const buffers = Object.fromEntries(['original','drums','bass','other','vocals'].map(name => {
                const buffer = context.createBuffer(2, 1024, 44100);
                for (let channel = 0; channel < 2; channel++) buffer.getChannelData(channel).fill(name === 'original' ? .4 : .1);
                return [name, buffer];
            }));
            const deck = new StemDeckTransport(context, buffers, context.destination);
            if (scenario !== 'original') deck.setMode('stems');
            if (scenario === 'solo') deck.setStem('bass', { gain: .5, solo: true });
            let second;
            if (scenario === 'two-decks') {
                deck.setStem('drums', { muted: true });
                second = new StemDeckTransport(context, buffers, context.destination);
                second.play(0);
            }
            deck.play(0);
            const rendered = await context.startRendering();
            const expected = scenario === 'solo' ? .05 : scenario === 'two-decks' ? .7 : .4;
            let peakError = 0;
            for (let channel = 0; channel < 2; channel++) {
                for (const sample of rendered.getChannelData(channel)) peakError = Math.max(peakError, Math.abs(sample - expected));
            }
            deck.destroy(); second?.destroy();
            results.push({ scenario, peakError });
        }
        return results;
    });
    for (const result of results) expect(result.peakError, result.scenario).toBeLessThan(1e-6);
});

test('native reverse loop renders the selected region in reverse on every stem', async ({ page }) => {
    await page.goto('/browser_jockey/');
    const peakError = await page.evaluate(async () => {
        const { StemDeckTransport } = await import('/browser_jockey/app/static/js/modules/stem-deck-transport.js');
        const context = new OfflineAudioContext(2, 1024, 44100);
        const buffers = Object.fromEntries(['original', 'drums', 'bass', 'other', 'vocals'].map(name => {
            const buffer = context.createBuffer(2, 1024, 44100);
            for (let c = 0; c < 2; c++) buffer.getChannelData(c).set(Float32Array.from({ length: 1024 }, (_, i) => i / 4096));
            return [name, buffer];
        }));
        const deck = new StemDeckTransport(context, buffers, context.destination);
        deck.setMode('stems'); deck.setLoop(256 / 44100, 768 / 44100);
        deck.setReverse(true); deck.seek(768 / 44100); deck.play(0);
        const rendered = await context.startRendering();
        let error = 0;
        for (let c = 0; c < 2; c++) for (let i = 0; i < 1024; i++) {
            error = Math.max(error, Math.abs(rendered.getChannelData(c)[i] - (767 - i % 512) / 1024));
        }
        deck.destroy(); return error;
    });
    expect(peakError).toBeLessThan(1e-6);
});
