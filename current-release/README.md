# Current Release Notes

- [v3.33.0 — Strudel Pattern Deck](RELEASE_NOTES_v3.33.0.md)
- [Unreleased stabilization and experimental work](UNRELEASED_STABILIZATION.md)
- [Experimental stems: linked sequencer groups and guarded deck playback](../docs/guides/STEM_SEPARATION_GUIDE.md) — unreleased; shared-clock deck controls are experimental; file exports remain restricted and musical transform quality needs validation

Release notes older than the current release are stored in [`docs/archive/releases/`](../docs/archive/releases/). The canonical chronological summary is [`CHANGELOG.md`](../CHANGELOG.md).

## Maintenance rule

When publishing a release:

1. Move the previous current release note to `docs/archive/releases/`.
2. Promote the unreleased notes to `RELEASE_NOTES_vX.Y.Z.md`.
3. Create a fresh `UNRELEASED_STABILIZATION.md`.
4. Update `README.md`, `CHANGELOG.md`, and this index in the same commit.
