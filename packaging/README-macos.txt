SerialKit for macOS (universal)
==============================

Install:
  1. Open SerialKit-<version>-macos-universal.dmg.
  2. Drag SerialKit.app to Applications.
  3. On first launch, right-click SerialKit.app and choose Open.

This build is ad-hoc signed but not notarized, so macOS may show a
Gatekeeper warning. If needed, remove the quarantine attribute:
  xattr -dr com.apple.quarantine /Applications/SerialKit.app

Requires macOS 12 or newer. The bundle contains both Apple Silicon
and Intel binaries.
