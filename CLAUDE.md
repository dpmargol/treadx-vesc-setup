# TreadX VESC Setup App — Project Brief

## Goal
A phone web app (PWA, not in any app store) that sets up FlipSky / VESC motor controllers for our robots in a few taps, so neither we nor customers have to click through VESC Tool setting by setting.

Proof of concept first. If it works well, we'll wrap the same code as a native iPhone app later (Capacitor + Apple developer account), so keep the Bluetooth code isolated behind one module that can be swapped for a native plugin.

## Who uses it
- Us (TreadX / FOS Robotics) when building robots.
- Customers who replace a controller in the field. They are not technical — the UI must be dead simple, big buttons, clear steps, plain-language errors.

## Platforms
- Android: Chrome, Web Bluetooth works natively. Installed via "Add to Home screen".
- iPhone: Safari has no Web Bluetooth. Users open the app inside the **Bluefy** browser (free, App Store).
- Must be served over HTTPS (Web Bluetooth requirement).

## Landing page / QR code
One QR code → landing page that detects the device:
- Android → go straight to the app, prompt to add to home screen.
- iPhone → step 1 "Get Bluefy" (App Store link), step 2 "Open setup in Bluefy" (use a Bluefy URL scheme if one exists; otherwise one-tap copy link + instructions).

## User flow
1. Pick robot: e.g. Plow / Dozer robot (more robot types later).
2. Pick controller role: **Drive motor** (BLDC) or **Linear actuator** (brushed DC).
3. Power the controller, plug in the Bluetooth module if it needs one (some have it built in).
4. Connect via Bluetooth.
5. Run the profile:
   - **Drive motor:** motor detection/calibration (FOC detect) → write saved settings → input setup (calibrate the drive joystick on our remote, PPM).
   - **Linear actuator (brushed DC):** write saved settings only. No detection, no input setup.
6. Show a clear "Done ✓" or a plain-language error.

## Profile: Plow drive motor (dictated by David)
What David does today in VESC Tool, and the order the app should use.

Settings:
- Motor detection: "Set up motors" wizard, motor = **generic large outrunner**, run detection. **Do not scan for CAN devices.**
- Sensors: detection must find the **Hall sensors**. Show a clear pass/fail screen for this.
- Motor type: **FOC**
- Current: **Motor current max = 45 A**, **Motor current max brake = −45 A**
- App config → General: app to use = **PPM**, UAVCAN raw throttle mode = **Duty cycle**
- App config → PPM: control type **Duty cycle**, **positive ramping time = 1.2 s**, **negative ramping time = 0.8 s**
- Input setup: calibrate the drive joystick on our remote (move stick through full range, app captures PPM min/center/max)
- Direction: one of the two drive controllers always needs its direction inverted.

Order in the app (fastest, and nothing overwrites anything else):
1. Safety warning: "The motor is about to spin. Make sure the robot is lifted / clear." → OK. (Same style as our Robot Console app.)
2. Motor detection (large outrunner, no CAN).
3. Hall sensor check screen — pass/fail. Stop with a plain-language message if no Halls.
4. Direction test: spin the motor briefly in **reverse**. Ask: "Did the track move FORWARD?" Yes → leave direction. No → set invert motor direction. (Later we may replace this with "Which side is this controller, left or right?")
5. Joystick input calibration (live PPM readout, move stick through full range). Save only the pulse min/center/max values.
6. Write the motor config (FOC, 45 A / −45 A, inversion) and app config (PPM, duty cycle, ramps 1.2 / 0.8) **last** — detection and the input wizard in VESC Tool both reset these values (detection sets its own current limits; the input setup resets ramping times), so writing them at the end means nobody re-enters them.
7. Read back and confirm, then "Done ✓".

## Profile: Linear actuator (brushed DC) (dictated by David)
- Motor config: motor type = **DC**. Write.
- App config: app to use = PPM, UAVCAN raw throttle mode = Duty cycle, PPM control type = Duty cycle. Write.
- **Do NOT change ramping times** — leave them as they are.
- Leave everything else (current limits etc.) as is.
- No motor detection, no Hall check, no direction test, no joystick input setup.

Order in the app: connect → write motor config (DC) → write app config → read back → "Done ✓".

## Settings in each profile (to be confirmed from XML exports)
No PC needed: add a **"Save settings from this controller"** button that reads the config from a controller David has already set up by hand and stores it as a profile. Use it to double-check the dictated values above and to capture the linear-actuator profile.

Known changes we make by hand today:
- App to use → PPM (one or two places)
- Current limits
- Ramping time
- Motor detection on drive motors
- Input setup (PPM pulse min/center/max) for the joystick

Only change the fields the profile specifies; keep everything else (especially detected motor parameters) as read from the controller.

## Technical notes
- VESC BLE uses the Nordic UART Service: service `6e400001-b5a3-f393-e0a9-e50e24dcca9e`, write to RX `6e400002-…`, notifications from TX `6e400003-…`. BLE writes must be chunked (~20 bytes unless a larger MTU is negotiated).
- VESC packet framing: start byte (0x02 short / 0x03 long), length, payload, CRC16 (CCITT/XModem), end byte 0x03.
- Relevant commands (verify against the vesc firmware `datatypes.h` for our firmware version): FW version, get/set motor config, get/set app config, detect-and-apply-all FOC, get decoded PPM (for live joystick calibration).
- **Main risk:** the binary layout of motor/app config depends on firmware version. Read the firmware version first and support only the versions we actually ship; refuse cleanly on unknown versions. Use the VESC Tool / firmware sources (config XML / confgenerator) to get field offsets.
- Controllers in use include Flipsky FSESC (some on firmware 5.02 — do not update them) and Autoro AESC V4 (firmware 6.x). Proof of concept: start with whichever is on the bench.

## Proof-of-concept milestones
1. Connect over BLE and show firmware version + controller name (Android Chrome and iPhone Bluefy).
2. Read motor + app config and display the key fields.
3. Write one field (e.g. ramp time), read back, confirm.
4. Apply a full profile (actuator first — simplest).
5. Run motor detection on a drive motor.
6. Joystick input calibration with live PPM readout.
7. Landing page + QR code.

## Stack / hosting
Keep it simple and similar to TreadX Office: vanilla JavaScript PWA, no heavy framework. This is a separate app from TreadX Office — customers must never have access to TreadX Office data. Host on HTTPS (e.g. a subdomain like setup.fosrobotics.com, or Cloudflare Pages).
