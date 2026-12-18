// TreadX controller setup — screens and flow.

import { WebBleTransport } from './transport/ble-web.js';
import { DemoTransport } from './transport/demo.js';
import { VescClient, VescTimeoutError } from './vesc/client.js';
import { UnsupportedConfigError, supportedFirmware } from './vesc/config.js';
import { ROBOTS, KEY_MCCONF, KEY_APPCONF, describe } from './profiles.js';
import {
  SetupError, runSettingsOnly, detectMotor, hallsFound, spinMotor, setInvert,
  preparePpmReading, writeDriveSettings,
} from './setup.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const DEMO = params.has('demo');
const Transport = DEMO ? DemoTransport : WebBleTransport;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// How long Bluefy's own "connected" pop-up stays up (measured roughly; adjust if needed).
const BLUEFY_POPUP_MS = 3000;

// ---- staff log -----------------------------------------------------------------
const logEl = $('log');
function log(msg) {
  const t = new Date().toLocaleTimeString();
  logEl.textContent += `[${t}] ${msg}\n`;
  logEl.scrollTop = logEl.scrollHeight;
  console.log('[setup]', msg);
}

// ---- rendering -----------------------------------------------------------------
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
let screenId = 0; // bumps on every screen change, so loops know when to stop

function render(html, handlers = {}) {
  screenId++;
  const view = $('view');
  view.innerHTML = html;
  for (const [id, fn] of Object.entries(handlers)) {
    const el = view.querySelector(`#${id}`);
    if (el) el.addEventListener('click', fn);
  }
  window.scrollTo(0, 0);
  return screenId;
}

function busy(text, sub = '') {
  render(`<div class="spinner"></div><p class="center">${esc(text)}</p>${sub ? `<p class="hint center">${esc(sub)}</p>` : ''}`);
}

function settingsTable(mc, app, keysMc = KEY_MCCONF, keysApp = KEY_APPCONF) {
  const rows = [];
  for (const k of keysMc) if (mc?.has(k)) rows.push(describe(k, mc.get(k)));
  for (const k of keysApp) if (app?.has(k)) rows.push(describe(k, app.get(k)));
  return `<table class="settings">${rows.map(([l, v]) => `<tr><td>${esc(l)}</td><td>${esc(v)}</td></tr>`).join('')}</table>`;
}

// ---- connection state ------------------------------------------------------------
const S = { transport: null, client: null, fw: null, deviceName: '', robot: null, role: null };
let disconnecting = false;

const isIOS =
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

async function connect(showAll) {
  S.transport = new Transport({ log });
  S.client = new VescClient(S.transport, { log });
  S.transport.onDisconnect = () => {
    S.client?.abortAll();
    setConn(null);
    if (!disconnecting) {
      showError('The Bluetooth connection was lost. Check the controller still has power, move closer, and connect again.', showStart);
    }
  };
  try {
    busy('Pick your controller from the list…');
    const { deviceName } = await S.transport.connect({ showAll });
    const connectedAt = Date.now();
    busy('Talking to the controller…');
    S.fw = await S.client.getFirmwareVersion();
    S.deviceName = deviceName;
    log(`Firmware ${S.fw.version}, hardware "${S.fw.hwName}", ID ${S.fw.uuid ?? '?'}` + (S.fw.fwName ? `, build "${S.fw.fwName}"` : ''));
    // Bluefy (iPhone) shows its own "connected" pop-up over the middle of the
    // screen for a few seconds. Show our own "Connected" screen until it has
    // gone, so it never covers buttons.
    if (isIOS && !DEMO) {
      render(`<div class="result ok" style="margin-top:20px">✓ Connected</div>
        <p class="center">${esc(S.fw.hwName || 'Controller')} · firmware ${esc(S.fw.version)}</p>`);
      await sleep(Math.max(0, BLUEFY_POPUP_MS - (Date.now() - connectedAt)));
    }
    showHome();
  } catch (e) {
    log(`Error: ${e.name}: ${e.message}`);
    await safeDisconnect();
    const msg = friendlyError(e);
    if (msg) showError(msg, showStart);
    else showStart(); // user just closed the picker
  }
}

// Small "● connected" tag in the top bar, out of the way of the buttons.
function setConn(text) {
  const el = $('conn');
  el.textContent = text || '';
  el.hidden = !text;
}

async function safeDisconnect() {
  setConn(null);
  disconnecting = true;
  try {
    await S.transport?.disconnect();
  } catch (e) {
    log(`Disconnect: ${e.message}`);
  }
  S.client?.abortAll();
  disconnecting = false;
}

// Turn technical errors into plain language. Returns null for "user cancelled".
function friendlyError(e) {
  if (e instanceof SetupError) {
    if (e.detail) log(e.detail);
    return e.message;
  }
  if (e instanceof UnsupportedConfigError) {
    return "This controller's firmware isn't supported by the setup app yet, so nothing was changed. Please contact TreadX.";
  }
  if (e instanceof VescTimeoutError) {
    return "The controller stopped answering. Check it still has power and the Bluetooth module is plugged in firmly, then try again.";
  }
  switch (e.name) {
    case 'NotFoundError':
      if (/cancel/i.test(e.message)) return null;
      if (/service/i.test(e.message)) return "That device isn't a motor controller Bluetooth module. Try again and pick a different one.";
      return null;
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Bluetooth permission was refused. Allow Bluetooth for this page in your browser settings, then try again.';
    case 'NetworkError':
      return "Couldn't reach the controller. Move the phone closer, make sure nothing else (like VESC Tool) is connected to it, and try again.";
    case 'NotSupportedError':
      return "This phone's browser doesn't support the controller's Bluetooth. Use Chrome on Android or Bluefy on iPhone.";
    default:
      return `Something went wrong: ${e.message}`;
  }
}

// Run a step; on failure show a plain-language error with a way back.
async function guarded(fn, back = showHome) {
  try {
    await fn();
  } catch (e) {
    log(`Error: ${e.name}: ${e.message}`);
    if (!S.transport?.connected) return; // disconnect handler already showed a message
    showError(friendlyError(e) || 'Cancelled.', back);
  }
}

// ---- screens: getting connected ------------------------------------------------------
function showNoBle(reason) {
  if (reason === 'off') {
    render(`
      <h1>Bluetooth is off</h1>
      <p>Turn on Bluetooth in your phone's settings, then tap below.</p>
      <button class="btn primary big" id="again">Try again</button>
      <button class="btn link" id="anyway">Bluetooth is on — continue anyway</button>`,
    { again: () => location.reload(), anyway: showStart });
    return;
  }
  if (isIOS) {
    render(`
      <h1>This browser can't use Bluetooth</h1>
      <p>On iPhone, open this page in the free <b>Bluefy</b> app.</p>
      <a class="btn primary" href="https://apps.apple.com/app/bluefy-web-ble-browser/id1492822055">1. Get Bluefy</a>
      <button class="btn" id="copy">2. Copy link for Bluefy</button>
      <p class="hint">Open Bluefy, tap the address bar, paste, and go.</p>`,
    {
      copy: async (ev) => {
        try {
          await navigator.clipboard.writeText(location.href);
          ev.target.textContent = 'Link copied ✓';
        } catch {
          prompt('Copy this link:', location.href);
        }
      },
    });
  } else {
    render(`<h1>This browser can't use Bluetooth</h1><p>Please open this page in <b>Chrome</b> on an Android phone.</p>`);
  }
}

function showStart() {
  render(`
    <h1>Connect to the controller</h1>
    <ol class="steps">
      <li>Turn on power to the controller.</li>
      <li>If it has a separate Bluetooth module, plug it in.</li>
      <li>Tap <b>Connect</b> and pick the controller from the list.</li>
    </ol>
    <button class="btn primary big" id="connect">Connect</button>
    <button class="btn link" id="all">My controller isn't in the list</button>`,
  { connect: () => connect(false), all: () => connect(true) });
}

function showError(text, back) {
  render(`
    <div class="result bad">Something went wrong</div>
    <p class="center">${esc(text)}</p>
    <button class="btn primary big" id="back">OK</button>`,
  { back: () => (S.transport?.connected ? back() : showStart()) });
}

// ---- screens: menu -------------------------------------------------------------------
function showHome() {
  const fw = S.fw;
  const supported = fw.known;
  setConn(`${fw.hwName || 'Controller'} · ${fw.version}`);
  render(`
    ${supported ? `
      <h1>Which robot is this for?</h1>
      ${ROBOTS.map((r) => `<button class="btn choice" id="robot-${r.id}">${esc(r.name)}</button>`).join('')}
    ` : `
      <p class="warn">Firmware ${esc(fw.version)} isn't supported by this app yet, so it can't change settings on this controller.
      Supported: ${supportedFirmware().join(', ')}. Please contact TreadX.</p>`}
    <button class="btn link" id="save">Save settings from this controller (staff)</button>
    <button class="btn" id="disc">Disconnect</button>`,
  {
    ...Object.fromEntries(ROBOTS.map((r) => [`robot-${r.id}`, () => showRole(r)])),
    save: () => guarded(showSaveSettings),
    disc: async () => {
      await safeDisconnect();
      log('Disconnected');
      showStart();
    },
  });
}

function showRole(robot) {
  S.robot = robot;
  const roles = Object.entries(robot.roles);
  render(`
    <h1>What does this controller run?</h1>
    <p class="sub">${esc(robot.name)}</p>
    ${roles.map(([id, r]) => `<button class="btn choice" id="role-${id}">${esc(r.name)}
      <small>${esc(r.blurb || '')}</small></button>`).join('')}
    <button class="btn link" id="back">Back</button>`,
  {
    ...Object.fromEntries(roles.map(([id, r]) => [`role-${id}`, () => {
      S.role = r;
      if (r.kind === 'drive') showDriveSafety();
      else showSettingsConfirm();
    }])),
    back: showHome,
  });
}

// ---- progress + done -------------------------------------------------------------------
function progressScreen(title, steps) {
  render(`<h1>${esc(title)}</h1><ul class="progress" id="prog">${steps.map((s, i) =>
    `<li class="todo" data-i="${i}"><span class="s">•</span>${esc(s)}</li>`).join('')}</ul>`);
  let current = -1;
  return (label) => {
    const items = [...document.querySelectorAll('#prog li')];
    const idx = steps.indexOf(label);
    if (idx < 0) return;
    for (let i = 0; i < items.length; i++) {
      const li = items[i];
      const s = li.querySelector('.s');
      if (i < idx || (i === idx && i === items.length - 1)) { li.className = 'done'; s.textContent = '✓'; }
      else if (i === idx) { li.className = 'active'; s.innerHTML = '<span class="mini-spin"></span>'; }
    }
    current = idx;
    return current;
  };
}

function showDone(mc, app, keysMc, keysApp) {
  render(`
    <div class="result ok">Done ✓</div>
    <p class="center">The controller is set up and the settings were checked.</p>
    <div class="card">${settingsTable(mc, app, keysMc, keysApp)}</div>
    <button class="btn primary big" id="next">Set up another controller</button>
    <button class="btn link" id="menu">Back to menu</button>`,
  {
    // Straight to the Bluetooth list for the next controller (same tap).
    next: async () => {
      await safeDisconnect();
      connect(false);
    },
    menu: showHome,
  });
}

// ---- Settings only (linear actuator, Cow turn motor) -----------------------------------------
const changeList = (role) => [...Object.entries(role.mcconf), ...Object.entries(role.appconf)]
  .map(([k, v]) => describe(k, v)).map(([l, v]) => `<li>${esc(l)}: <b>${esc(v)}</b></li>`).join('');

function showSettingsConfirm() {
  const role = S.role;
  render(`
    <h1>${esc(role.name)}</h1>
    <p class="sub">${esc(S.robot.name)}</p>
    <p>This will set:</p>
    <ul class="steps">${changeList(role)}</ul>
    <p class="hint">Everything else is left as it is. The motor will not move.</p>
    <button class="btn primary big" id="go">Start setup</button>
    <button class="btn link" id="back">Back</button>`,
  {
    go: () => guarded(async () => {
      const steps = ['Saving motor settings', 'Saving app settings', 'Checked ✓'];
      const step = progressScreen('Setting up…', steps);
      const { mc, app } = await runSettingsOnly(S.client, role, { step, log });
      await sleep(400);
      // Show what we set, plus the ramps on PPM controllers (to show they were left alone).
      const appKeys = Object.keys(role.appconf);
      if ('app_ppm_conf.ctrl_type' in role.appconf) appKeys.push('app_ppm_conf.ramp_time_pos', 'app_ppm_conf.ramp_time_neg');
      showDone(mc, app, ['motor_type', 'l_current_max', 'l_current_min'], appKeys);
    }),
    back: () => showRole(S.robot),
  });
}

// ---- Drive motor ------------------------------------------------------------------------
const drive = { invert: false, pulses: null };

function showDriveSafety() {
  render(`
    <div class="danger"><span class="icon">⚠️</span>
      The motor is about to spin. Make sure the robot is lifted or the tracks are clear.</div>
    <p class="hint">Next: the app detects the motor. It will make noises and spin for up to a minute.</p>
    <button class="btn primary big" id="ok">OK — it's clear</button>
    <button class="btn link" id="cancel">Cancel</button>`,
  {
    ok: () => { drive.pulses = null; runDetection(); },
    cancel: () => showRole(S.robot),
  });
}

function runDetection() {
  guarded(async () => {
    const id = render(`
      <div class="spinner"></div>
      <h1 class="center">Detecting the motor…</h1>
      <p class="center">Keep clear. The motor will make noises and spin.</p>
      <p class="timer" id="t">0 s</p>`);
    const t0 = Date.now();
    const timer = setInterval(() => {
      if (screenId !== id) return clearInterval(timer);
      const el = $('t');
      if (el) el.textContent = `${Math.round((Date.now() - t0) / 1000)} s`;
    }, 1000);
    try {
      const mc = await detectMotor(S.client, S.role, S.fw, log);
      drive.invert = !!mc.get('m_invert_direction');
      if (S.role.requireHalls) showHallResult(hallsFound(mc));
      else showDirectionIntro();
    } finally {
      clearInterval(timer);
    }
  }, showHome);
}

function showHallResult(ok) {
  if (ok) {
    render(`
      <div class="result ok">✓ Motor sensors found</div>
      <p class="center">Motor detection worked and the Hall sensors were found.</p>
      <button class="btn primary big" id="next">Next</button>`,
    { next: showDirectionIntro });
  } else {
    render(`
      <div class="result bad">✗ Motor sensors not found</div>
      <p>The motor turned, but its position sensors (Hall sensors) didn't answer.</p>
      <p>Check the small sensor plug (5 or 6 thin wires) between the motor and the controller is pushed in all the way, then try again.</p>
      <p class="hint">Nothing else was changed.</p>
      <button class="btn primary big" id="again">Try again</button>
      <button class="btn link" id="menu">Back to menu</button>`,
    { again: showDriveSafety, menu: showHome });
  }
}

// Direction screen, like VESC Tool's: Reverse / Forward test buttons. Pressing
// REVERSE should make the robot drive FORWARD (as dictated). If not, flip the
// direction (saved to the controller straight away) and test again.
function showDirectionIntro() {
  const id = render(`
    <h1>Direction check</h1>
    <p>Tap <b>Reverse</b>. The motor turns for about 1 second.<br>It should make the robot drive <b>FORWARD</b>.</p>
    <div class="row2">
      <button class="btn big" id="rev">◀ Reverse</button>
      <button class="btn big" id="fwd">Forward ▶</button>
    </div>
    <p class="hint center" id="dirstate"></p>
    <div class="card" id="ask" hidden>
      <p style="margin-top:0"><b>Did it drive FORWARD?</b></p>
      <div class="row2">
        <button class="btn big big-yes" id="yes">Yes</button>
        <button class="btn big big-no" id="flip">No, flip</button>
      </div>
    </div>`);
  const buttons = ['rev', 'fwd', 'yes', 'flip'].map($);
  const lock = (on) => buttons.forEach((b) => { b.disabled = on; });
  const state = (extra = '') => {
    $('dirstate').textContent = `Direction: ${drive.invert ? 'flipped' : 'normal'}${extra ? ` — ${extra}` : ''}`;
  };
  state();

  const spin = (dir) => guarded(async () => {
    lock(true);
    state(dir < 0 ? 'spinning in reverse…' : 'spinning forward…');
    try {
      await spinMotor(S.client, S.role, dir, log);
    } finally {
      if (screenId === id) { lock(false); state(); }
    }
    if (dir < 0 && screenId === id) $('ask').hidden = false;
  }, showHome);

  $('rev').addEventListener('click', () => spin(-1));
  $('fwd').addEventListener('click', () => spin(1));
  $('yes').addEventListener('click', () => {
    log(`Direction confirmed (${drive.invert ? 'flipped' : 'normal'})`);
    afterDirection();
  });
  $('flip').addEventListener('click', () => guarded(async () => {
    lock(true);
    state('saving…');
    await setInvert(S.client, !drive.invert, log);
    drive.invert = !drive.invert;
    if (screenId !== id) return;
    lock(false);
    $('ask').hidden = true;
    state('tap Reverse again to check');
  }, showHome));
}

function afterDirection() {
  if (S.role.joystick) showJoystick();
  else saveDrive();
}

// ---- joystick calibration ----
function showJoystick() {
  guarded(async () => {
    busy('Getting ready to read the remote…');
    await preparePpmReading(S.client, log);
    joystickRange();
  }, showHome);
}

function joystickScreen(title, text, buttonLabel) {
  return render(`
    <h1>${esc(title)}</h1>
    <p>${text}</p>
    <div class="gauge"><div class="range" id="rng"></div><div class="mid"></div><div class="needle" id="ndl"></div></div>
    <div class="readout">
      <div><b id="vmin">–</b><span>min</span></div>
      <div><b id="vnow">–</b><span>now</span></div>
      <div><b id="vmax">–</b><span>max</span></div>
    </div>
    <p class="warn" id="nosig" hidden>No signal from the remote. Make sure the remote is on and its receiver is plugged into the controller.</p>
    <button class="btn primary big" id="next" disabled>${esc(buttonLabel)}</button>
    <button class="btn link" id="cancel">Cancel</button>`,
  { cancel: showHome });
}

const LO = 0.7, HI = 2.3; // gauge scale, ms
const pct = (ms) => `${Math.max(0, Math.min(100, ((ms - LO) / (HI - LO)) * 100))}%`;
const fmt = (ms) => `${ms.toFixed(3)}`;

// Poll the remote input while this screen is showing. onSample(pulseMs) per reading.
async function pollPpm(id, onSample) {
  let misses = 0;
  while (screenId === id && S.transport?.connected) {
    try {
      const { pulseMs } = await S.client.getDecodedPpm();
      if (screenId !== id) break;
      const valid = pulseMs > 0.5 && pulseMs < 2.6;
      $('nosig').hidden = valid;
      if (valid) {
        $('ndl').style.left = pct(pulseMs);
        $('vnow').textContent = fmt(pulseMs);
        onSample(pulseMs);
      }
      misses = 0;
    } catch (e) {
      if (++misses > 5) throw e;
    }
    await sleep(60);
  }
}

function joystickRange() {
  const id = joystickScreen(
    'Calibrate the drive joystick',
    'Turn on the remote. Move the <b>drive stick</b> all the way forward and all the way back, a few times.',
    'Done moving the stick',
  );
  let min = Infinity, max = -Infinity;
  $('next').addEventListener('click', () => joystickCenter(min, max));
  guarded(() => pollPpm(id, (ms) => {
    min = Math.min(min, ms);
    max = Math.max(max, ms);
    $('vmin').textContent = fmt(min);
    $('vmax').textContent = fmt(max);
    $('rng').style.left = pct(min);
    $('rng').style.width = `calc(${pct(max)} - ${pct(min)})`;
    $('next').disabled = max - min < 0.6; // full throw both ways is ~1 ms; one way only is ~0.5
  }), showHome);
}

function joystickCenter(min, max) {
  const id = joystickScreen(
    'Let go of the stick',
    'Let the drive stick spring back to the middle, then tap the button.',
    'The stick is in the middle',
  );
  $('vmin').textContent = fmt(min);
  $('vmax').textContent = fmt(max);
  $('rng').style.left = pct(min);
  $('rng').style.width = `calc(${pct(max)} - ${pct(min)})`;
  const recent = [];
  $('next').addEventListener('click', () => {
    const center = recent.reduce((a, b) => a + b, 0) / recent.length;
    const margin = (max - min) * 0.15;
    if (!(center > min + margin && center < max - margin)) {
      showError("The stick didn't seem to be in the middle. Let go of the stick and try the joystick step again.", joystickRange);
      return;
    }
    drive.pulses = { min, center, max };
    log(`Joystick: min ${fmt(min)} center ${fmt(center)} max ${fmt(max)} ms`);
    saveDrive();
  });
  guarded(() => pollPpm(id, (ms) => {
    recent.push(ms);
    if (recent.length > 10) recent.shift();
    // Only allow capture once the stick has been still for ~10 readings.
    $('next').disabled = recent.length < 10 || Math.max(...recent) - Math.min(...recent) > 0.03;
  }), showHome);
}

function saveDrive() {
  guarded(async () => {
    const steps = ['Saving motor settings', 'Saving app settings', 'Checked ✓'];
    const step = progressScreen('Saving settings…', steps);
    const { mc, app } = await writeDriveSettings(S.client, S.role, drive, { step, log });
    await sleep(400);
    const appKeys = Object.keys(S.role.appconf);
    if (S.role.joystick) appKeys.push('app_ppm_conf.pulse_start', 'app_ppm_conf.pulse_center', 'app_ppm_conf.pulse_end');
    showDone(mc, app, KEY_MCCONF, appKeys);
  }, showHome);
}

// ---- staff: save settings from this controller ------------------------------------------------
async function showSaveSettings() {
  busy('Reading settings…');
  const mc = await S.client.getMcconf();
  const app = await S.client.getAppconf();
  const record = {
    savedAt: new Date().toISOString(),
    controller: S.fw.hwName,
    firmware: S.fw.version,
    controllerId: S.fw.uuid,
    bluetoothName: S.deviceName,
    mcconf: mc.toObject(),
    appconf: app.toObject(),
  };
  const all = JSON.parse(localStorage.getItem('savedControllers') || '[]');
  all.push(record);
  localStorage.setItem('savedControllers', JSON.stringify(all.slice(-20)));
  log(`Saved settings (${Object.keys(record.mcconf).length} motor + ${Object.keys(record.appconf).length} app values)`);

  const fileName = `vesc-${(S.fw.hwName || 'controller').replace(/\W+/g, '_')}-${record.savedAt.slice(0, 10)}.json`;
  render(`
    <div class="result ok">Saved ✓</div>
    <p class="center">Settings read from this controller and saved on this phone.</p>
    <div class="card">${settingsTable(mc, app)}</div>
    <button class="btn primary" id="dl">Download / share file</button>
    <button class="btn link" id="back">Back</button>`,
  {
    dl: async () => {
      const blob = new Blob([JSON.stringify(record, null, 2)], { type: 'application/json' });
      const file = new File([blob], fileName, { type: 'application/json' });
      if (navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: fileName });
          return;
        } catch {
          /* fall back to download */
        }
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = fileName;
      a.click();
    },
    back: showHome,
  });
}

// ---- start --------------------------------------------------------------------------------------
async function init() {
  if (DEMO) $('demo-badge').hidden = false;
  log(`App start. ${DEMO ? 'Demo mode. ' : ''}${navigator.userAgent}`);
  if (!DEMO && !('bluetooth' in navigator)) return showNoBle('missing');
  if (!(await Transport.isAvailable())) return showNoBle('off');
  showStart();
}

if ('serviceWorker' in navigator && !DEMO) {
  navigator.serviceWorker.register('sw.js').catch((e) => log(`Offline cache not available: ${e.message}`));
}

init();
