import { test, expect } from '@playwright/test';

// Browser picker is OS-controlled. Supply a real synthetic MediaStream at that
// boundary, then exercise the app's click handler, initialization and stream cleanup.
// This does not test native picker permissions or recorded/audio output fidelity.
for (const deck of [1, 2]) {
    test(`tab capture on an empty Deck ${deck} initializes and stops the supplied stream`, async ({ page }) => {
        const errors = [], dialogs = [];
        page.on('pageerror', error => errors.push(error.message));
        page.on('dialog', async dialog => { dialogs.push(dialog.message()); await dialog.accept(); });
        await page.addInitScript(() => {
            navigator.mediaDevices.getDisplayMedia = async () => {
                window.captureRequested = true;
                const context = new AudioContext(); await context.resume();
                const oscillator = context.createOscillator();
                const destination = context.createMediaStreamDestination();
                oscillator.connect(destination); oscillator.start();
                const canvas = document.createElement('canvas'); canvas.width = canvas.height = 16;
                const stream = canvas.captureStream();
                stream.addTrack(destination.stream.getAudioTracks()[0]);
                window.captureFixture = { context, oscillator, stream };
                return stream;
            };
        });
        await page.goto('/browser_jockey/');
        await page.locator(`#captureTabAudio${deck}`).click();
        await expect.poll(() => page.evaluate(() => !!window.captureRequested)).toBe(true);
        await expect.poll(() => dialogs.at(-1)).toContain(`now streaming to Track ${deck}`);
        expect(errors).toEqual([]);
        await expect(page.locator(`#stopBtn${deck}`)).toBeEnabled();
        await page.locator(`#stopBtn${deck}`).click();
        expect(await page.evaluate(() => window.captureFixture.stream.getTracks().every(track => track.readyState === 'ended'))).toBe(true);
    });
}
