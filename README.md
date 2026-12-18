# TreadX VESC Setup

Phone web app that sets up FlipSky / VESC motor controllers over Bluetooth.
See `CLAUDE.md` for the full brief and milestones.

## Status
- [x] 1. Connect over BLE, show firmware version + controller name (tested on hardware).
- [x] 2–4. Read/write motor + app config with read-back check; linear-actuator profile.
- [x] 5. Drive motor: FOC detection (large outrunner, no CAN) + Hall pass/fail.
- [x] 6. Direction test + joystick (PPM) calibration with live readout.
- [x] Cow Cutter: drive motor (FOC 60/−60 A, UART, no joystick) and turn motor (DC, UART).
- [x] Cow Horse: drive motor only (medium inrunner detection, FOC 65/−70 A, UART, no joystick).
- [x] "Save settings from this controller" — only shown with `?debug`; saves on the phone + download/share JSON.
- [ ] 7. Landing page + QR code.

Milestones 2–6 are tested against a simulated controller (`?demo`) and unit tests,
not yet on hardware.

## Supported firmware
5.02, 5.03, 6.00, 6.02, 6.05, 6.06. Config layouts are generated from the firmware
sources by `tools/gen-layouts.py` into `js/vesc/layouts.js`. Each config starts with
a signature; the app refuses to touch a controller whose signature it doesn't know.
Writes only change the bytes of the fields in the profile — everything else (detected
motor parameters etc.) is sent back exactly as read.

Profiles live in `js/profiles.js`. Demo options: `?demo&fw=6.05`, `&nohall`, `&fast`.

## Layout
```
index.html                 the app (single page, plain JS modules, no build step)
css/app.css
js/app.js                  screens + plain-language errors
tools/gen-layouts.py       regenerate layouts.js from vedderb/bldc sources
js/transport/ble-web.js    Web Bluetooth (the only file using navigator.bluetooth;
                           swap for a Capacitor plugin in the native app)
js/transport/demo.js       simulated controller, for trying the app without hardware
js/vesc/packet.js          VESC framing + CRC16 + stream decoder
js/vesc/commands.js        command ids + enums, firmware-version parser
js/vesc/config.js          config blobs: patch fields in place, read-back compare
js/vesc/layouts.js         GENERATED config layouts per firmware version
js/profiles.js             robot profiles (Plow, Cow Cutter, Cow Horse) — add new robots here
js/setup.js                profile steps (detect, Hall check, spin, write+verify)
js/vesc/client.js          request/response over any transport
sw.js, manifest.webmanifest, icons/   PWA (Add to Home screen, works offline)
tests/                     node tests for the protocol layer
```

## Try it
- Tests: `npm test` (Node 18+, no installs).
- Local: `npm run serve`, then open http://localhost:8080/?demo for the simulator.
- On a phone, Web Bluetooth needs **HTTPS** (or `localhost`). Options:
  - Deploy the folder as-is to Cloudflare Pages / any static HTTPS host.
  - Or Android Chrome + USB debugging: `chrome://inspect` → Port forwarding 8080 → localhost:8080,
    then open http://localhost:8080 on the phone.
- iPhone: open the HTTPS URL in **Bluefy**.

## Bench test checklist (milestone 1)
1. Power the controller, plug in the BLE module.
2. Tap **Connect**, pick the module. If it isn't listed, use "My controller isn't in the list".
3. Expect: Controller (hardware name), Firmware (e.g. 5.02), Bluetooth name, Controller ID.
4. If something fails, open "Details (for TreadX staff)" and send a screenshot of the log.
