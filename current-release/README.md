# Current Release Notes

- [v3.35.0 — Performance oscilloscope](RELEASE_NOTES_v3.35.0.md) — current release
- [Unreleased changes](UNRELEASED_STABILIZATION.md)
- [Experimental stems: linked sequencer groups and guarded deck playback](../docs/guides/STEM_SEPARATION_GUIDE.md) — paused, opt in with `?stems=1`; shared-clock deck controls are experimental; file exports remain restricted and musical transform quality needs validation

Release notes older than the current release are stored in [`docs/archive/releases/`](../docs/archive/releases/). The canonical chronological summary is [`CHANGELOG.md`](../CHANGELOG.md).

## Maintenance rule

When publishing a release:

1. Move the previous current release note to `docs/archive/releases/`.
2. Promote the unreleased notes to `RELEASE_NOTES_vX.Y.Z.md`.
3. Create a fresh `UNRELEASED_STABILIZATION.md`.
4. Update `README.md`, `CHANGELOG.md`, and this index in the same commit.
