// Milestone 1: connect over Bluetooth, show firmware version + controller name.

import { WebBleTransport } from './transport/ble-web.js';
import { DemoTransport } from './transport/demo.js';
import { VescClient, VescTimeoutError } from './vesc/client.js';

const $ = (id) => document.getElementById(id);
const DEMO = new URLSearchParams(location.search).has('demo');
const Transport = DEMO ? DemoTransport : WebBleTransport;

// ---- staff log -------------------------------------------------------------
const logEl = $('log');
function log(msg) {
  const t = new Date().toLocaleTimeString();
  logEl.textContent += `[${t}] ${msg}\n`;
  logEl.scrollTop = logEl.scrollHeight;
  console.log('[setup]', msg);
}

// ---- screens ---------------------------------------------------------------
function show(name) {
  for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== `screen-${name}`;
}
function busy(text) {
  $('busy-text').textContent = text;
  show('busy');
}
function fail(text) {
  $('error-text').textContent = text;
  show('error');
}

const isIOS =
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// ---- connection ------------------------------------------------------------
let transport = null;
let client = null;
let disconnecting = false;

async function connect(showAll) {
  transport = new Transport({ log });
  client = new VescClient(transport, { log });
  transport.onDisconnect = () => {
    client?.abortAll();
    if (!disconnecting) fail('The Bluetooth connection was lost. Check the controller still has power, move closer, and try again.');
  };

  try {
    busy('Pick your controller from the list…');
    const { deviceName } = await transport.connect({ showAll });
    busy('Talking to the controller…');
    const fw = await client.getFirmwareVersion();
    log(`Firmware ${fw.version}, hardware "${fw.hwName}", ID ${fw.uuid ?? '?'}` + (fw.fwName ? `, build "${fw.fwName}"` : ''));
    showConnected(deviceName, fw);
  } catch (e) {
    log(`Error: ${e.name}: ${e.message}`);
    await safeDisconnect();
    const msg = friendlyError(e);
    if (msg) fail(msg);
    else show('start'); // user just closed the picker
  }
}

function showConnected(deviceName, fw) {
  $('f-hw').textContent = fw.hwName || 'Unknown';
  $('f-fw').textContent = fw.version;
  $('f-ble').textContent = deviceName;
  $('f-uuid').textContent = fw.uuid || '—';
  const warn = $('fw-warning');
  warn.hidden = fw.known;
  warn.textContent = fw.known
    ? ''
    : `Firmware ${fw.version} hasn't been tested with this app yet. Setup will not be able to change settings on this controller. Please contact TreadX.`;
  show('connected');
}

async function safeDisconnect() {
  disconnecting = true;
  try {
    await transport?.disconnect();
  } catch (e) {
    log(`Disconnect: ${e.message}`);
  }
  client?.abortAll();
  disconnecting = false;
}

// Turn technical errors into plain language. Returns null for "user cancelled".
function friendlyError(e) {
  if (e instanceof VescTimeoutError) {
    return "Bluetooth connected, but the controller didn't answer. Check the controller is powered on and the Bluetooth module is plugged in firmly, then try again.";
  }
  switch (e.name) {
    case 'NotFoundError':
      // Chrome uses this both for "user closed the picker" and "no devices".
      if (/cancel/i.test(e.message)) return null;
      if (/service/i.test(e.message)) return "That device isn't a motor controller Bluetooth module. Try again and pick a different one.";
      return null;
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Bluetooth permission was refused. Allow Bluetooth for this page in your browser settings, then try again.';
    case 'NetworkError':
      return "Couldn't connect to the controller. Move the phone closer, make sure nothing else (like VESC Tool) is connected to it, and try again.";
    case 'NotSupportedError':
      return "This phone's browser doesn't support the controller's Bluetooth. Use Chrome on Android or Bluefy on iPhone.";
    default:
      return `Couldn't connect: ${e.message}`;
  }
}

// ---- wiring ----------------------------------------------------------------
$('connect').addEventListener('click', () => connect(false));
$('connect-all').addEventListener('click', () => connect(true));
$('continue-anyway').addEventListener('click', () => show('start'));
$('retry').addEventListener('click', () => show('start'));
$('disconnect').addEventListener('click', async () => {
  await safeDisconnect();
  log('Disconnected');
  show('start');
});
$('copy-link').addEventListener('click', async (ev) => {
  try {
    await navigator.clipboard.writeText(location.href);
    ev.target.textContent = 'Link copied ✓';
  } catch {
    prompt('Copy this link:', location.href);
  }
});

async function init() {
  if (DEMO) $('demo-badge').hidden = false;
  log(`App start. ${DEMO ? 'Demo mode. ' : ''}${navigator.userAgent}`);

  if (!DEMO && !('bluetooth' in navigator)) {
    $('no-ble-ios').hidden = !isIOS;
    $('no-ble-other').hidden = isIOS;
    show('no-ble');
    return;
  }
  if (!(await Transport.isAvailable())) {
    $('no-ble-off').hidden = false;
    show('no-ble');
    return;
  }
  show('start');
}

if ('serviceWorker' in navigator && !DEMO) {
  navigator.serviceWorker.register('sw.js').catch((e) => log(`Offline cache not available: ${e.message}`));
}

init();
