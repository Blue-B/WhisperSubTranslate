# Security Policy

## Supported versions

Only the latest release on the [Releases page](https://github.com/Blue-B/WhisperSubTranslate/releases/latest) receives security fixes.

## Reporting a vulnerability

Please report privately through GitHub: **Security → Report a vulnerability** on this repository.
If that option is not available, open an issue that only asks for a private contact. Do not post details, proof-of-concept files or API keys in public issues.

Include the app version, Windows version, steps to reproduce and the impact you expect.

## Local checks for maintainers

- `npm run security:check`: `npm audit` for shipped dependencies (high and above), `osv-scanner` on `package-lock.json` if it is installed, and Electronegativity on `src/`. Exits non-zero if any check fails.
- `npm run sbom`: writes a CycloneDX SBOM to `dist2/sbom.cdx.json` (git-ignored).

Executables and models the app downloads or bundles (whisper.cpp, ffmpeg-static, Whisper/GGUF models, the sync engine) are pinned by size and SHA-256 in `scripts/postinstall.js` and `src/main/services/`. Update the pins together with the version.
