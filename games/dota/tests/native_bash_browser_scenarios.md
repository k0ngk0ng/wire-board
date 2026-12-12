# Slardar and Faceless Void browser acceptance

Run `python3 -B games/dota/tests/native_bash_browser.py` after building the current registered data. Evidence stays under `.local/dota/validation/native-bash-runtime/browser/`. The scene reuses the discrete operation loopback and the real HUD, renderer, model files, original ability headers and input handlers. It does not substitute a real network game, physical touch device or native Warcraft III observation.

- Reject a stale manifest or missing hero, wrong tavern button or model, a command icon with pixels different from its decoded BLP, passive buttons that accept orders, and any unsupported grid placement.
- Exercise mouse and keyboard on desktop and emulated touch on phone and tablet in both orientations. Verify the browser's trusted event type, binary orders and their maximum payload. Detect hotkey or screen-to-world target loss and unexpected requests after initial loading.
- Observe Slardar Sprint, Slithereen Crush and Amplify Damage using their original models. Check damage and stun, the armor reduction and a visually rendered model at the target. A mesh that exists but contributes no pixels cannot pass.
- Observe Time Walk motion, path slow and the real Chronosphere model. Check enemy pause, proxy detection, removal after expiry and the absence of permanent pause. Require post-cast cooldown progress, frame-synchronized GPU differences, screenshots and checkpoint replay.
