# TreadX VESC Setup

Phone web app that sets up FlipSky / VESC motor controllers over Bluetooth.
See `CLAUDE.md` for the full brief and milestones.

## Status
- [x] **Milestone 1** — connect over BLE, show firmware version + controller name.

## Layout
```
index.html                 the app (single page, plain JS modules, no build step)
css/app.css
js/app.js                  screens + plain-language errors
js/transport/ble-web.js    Web Bluetooth (the only file using navigator.bluetooth;
                           swap for a Capacitor plugin in the native app)
js/transport/demo.js       simulated controller, for trying the app without hardware
js/vesc/packet.js          VESC framing + CRC16 + stream decoder
js/vesc/commands.js        command ids, firmware-version parser, known firmware list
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
