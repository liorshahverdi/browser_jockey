import { test, expect } from '@playwright/test';

test('both decks render distinct transport symbols with accessible names', async ({page}) => {
    await page.goto('/browser_jockey/');
    for (const deck of [1, 2]) {
        const buttons = page.locator(`#deck${deck} .track-controls button:not(.slip-btn)`);
        const icons = buttons.locator('svg[aria-hidden="true"] use');
        await expect(icons).toHaveCount(6);
        await expect.poll(() => icons.evaluateAll(nodes => nodes.filter(node => node.getBBox().width > 0).length)).toBe(6);
        const symbols = await icons.evaluateAll(nodes => nodes.map(node => node.getAttribute('href')));
        expect(new Set(symbols).size).toBe(6);
        for (const button of await buttons.all()) await expect(button).toHaveAccessibleName(/Track [12]/);
    }
});

test('mixer shortcuts reach each section and keep instructions optional', async ({page}) => {
    await page.goto('/browser_jockey/');
    const shortcuts = page.getByRole('navigation', {name: 'Mixer sections'});
    await expect(shortcuts).toBeVisible();
    const hints = page.locator('.hot-cues-hint').first();
    await expect(hints).toBeHidden();
    await shortcuts.getByLabel('Show tips').check();
    await expect(hints).toBeVisible();
    for (const link of await shortcuts.getByRole('link').all()) {
        const section = page.locator(await link.getAttribute('href'));
        await link.click();
        await expect(section).toBeInViewport();
        await expect(shortcuts).toBeInViewport();
    }
});

test('both decks contain all seven faders across the mixer breakpoint', async ({ page }) => {
    await page.goto('/browser_jockey/?diagnostics=1');
    const rows = page.locator('.tempo-volume-row');
    await expect(rows).toHaveCount(2);
    // Use full-length readouts so moving an EQ slider cannot push Pitch off the deck.
    await rows.evaluateAll(elements => {
        for (const row of elements) {
            for (const value of row.querySelectorAll('.eq-control-inline span')) value.textContent = '+12.0dB';
        }
    });
    for (const width of [1401, 1435, 1600, 1920, 1400, 768, 390]) {
        await page.setViewportSize({ width, height: 820 });
        const decks = await rows.evaluateAll(elements => elements.map(row => ({
            overflow: row.scrollWidth - row.clientWidth,
            faders: row.querySelectorAll('input[type=range]').length,
            lines: new Set(Array.from(row.children, card => card.offsetTop)).size
        })));
        for (const deck of decks) {
            expect(deck.overflow, `deck overflow at ${width}px`).toBe(0);
            expect(deck.faders).toBe(7);
            if (width > 1400) expect(deck.lines, `fader rows at ${width}px`).toBe(1);
        }
    }
});
