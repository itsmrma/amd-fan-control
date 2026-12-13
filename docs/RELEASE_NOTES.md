Windows x64 and Linux x64 alpha 7, with Linux `amdgpu` PWM readback quantization fixes, modernized UI, and dependency updates.

Changes since alpha 6:

- **Linux `amdgpu` PWM readback quantization fix (#36).** Allow 1% PWM percentage quantization rounding when reading back sysfs PWM values (`0..255` hardware steps) so target verification does not false-fail.
- **Modernized frontend UI and layout fixes (#37).** Updated the frontend styling and markup, resolved layout overlap issues, and updated npm and Cargo dependencies.
- Version metadata is aligned at `0.1.0-alpha7`.

Downloads:
- **Windows x64:** NSIS `-setup.exe` (with `.sig`) and portable GUI/CLI ZIP.
- **Linux x64:** `.deb`, `.rpm`, `.AppImage` (with `.sig`), and `amd-fan-control-linux-x64-cli.tar.gz`.
- **Verification:** `SHA256SUMS.txt` and `latest.json` updater manifest.

Alpha installers are not Authenticode-signed by Windows; the in-app updater requires a valid project signature for NSIS and AppImage updates.

Hardware notes:

- Windows read-only capabilities and telemetry were observed on one RX 5600 XT. Linux `amdgpu` sysfs and Windows fan writes, physical stop/restart, and reboot behavior still require hardware validation per `docs/TESTING.md`. Automated tests use mocked hardware/sysfs fixtures.
- Zero RPM permission does not force physical 0 RPM. If restoration fails, keep the app open and retry **Use driver defaults**.
- Closing hides to tray. Quit attempts driver-default restoration and stays open on failure, retaining the startup preference.
- Forced termination cannot clean up: the native curve/PWM mode and last Zero RPM flag may remain while the software gate stops updating.
