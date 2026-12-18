// Navi – Electron-huvudprocess.
// Visar appen från src/ via ett eget protokoll (app://navi/), vilket ger en "säker" webbmiljö
// (https-liknande) utan att behöva köra någon lokal webbserver.

const { app, BrowserWindow, protocol, session, ipcMain, dialog, Menu, shell, powerSaveBlocker } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { spawn } = require('node:child_process');

const SRC = path.join(__dirname, '..', 'src');
const ORIGIN = 'app://navi';
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let win = null;
let locProc = null;
let sleepBlockId = null;

// ---------------------------------------------------------------------------
// Fönster
// ---------------------------------------------------------------------------

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 420,
    minHeight: 520,
    title: 'Navi',
    backgroundColor: '#dfe6ee',
    autoHideMenuBar: true,
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadURL(`${ORIGIN}/index.html`);

  // Länkar (t.ex. kartattribution) öppnas i vanliga webbläsaren, aldrig i appen.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(ORIGIN)) {
      e.preventDefault();
      if (/^https?:/i.test(url)) shell.openExternal(url);
    }
  });
  win.on('closed', () => {
    win = null;
    stopLocation();
  });
}

function buildMenu() {
  const template = [
    {
      label: 'Visa',
      submenu: [
        { role: 'togglefullscreen', label: 'Helskärm' },
        { role: 'reload', label: 'Ladda om' },
        { type: 'separator' },
        { role: 'zoomIn', label: 'Zooma in' },
        { role: 'zoomOut', label: 'Zooma ut' },
        { role: 'resetZoom', label: 'Standardzoom' },
        { type: 'separator' },
        { role: 'toggleDevTools', label: 'Utvecklarverktyg' },
      ],
    },
    {
      label: 'Hjälp',
      submenu: [
        {
          label: `Om Navi ${app.getVersion()}`,
          click: () =>
            dialog.showMessageBox(win, {
              type: 'info',
              title: 'Om Navi',
              message: `Navi ${app.getVersion()}`,
              detail:
                'Navigering med öppen kartdata.\nKartor © OpenStreetMap-bidragsgivare, OpenFreeMap. Rutter: Valhalla. Sök: Nominatim.',
            }),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------------------------------------------------------------------------
// Behörigheter, serieport (USB-GPS)
// ---------------------------------------------------------------------------

function setupSession() {
  const ses = session.defaultSession;
  // Identifiera appen ärligt mot de öppna tjänsterna (Nominatim m.fl. begär det).
  ses.setUserAgent(`Navi/${app.getVersion()} (open-source navigation app) ${ses.getUserAgent()}`);

  const allowed = new Set(['geolocation', 'fullscreen', 'serial']);
  ses.setPermissionRequestHandler((wc, permission, cb) => cb(allowed.has(permission) && wc.getURL().startsWith(ORIGIN)));
  ses.setPermissionCheckHandler((wc, permission) => allowed.has(permission));
  ses.setDevicePermissionHandler((details) => details.deviceType === 'serial');

  ses.on('select-serial-port', (event, portList, _wc, callback) => {
    event.preventDefault();
    if (!portList.length) return callback('');
    if (portList.length === 1) return callback(portList[0].portId);
    const labels = portList.map((p) => `${p.displayName || 'Seriell enhet'} (${p.portName})`);
    const choice = dialog.showMessageBoxSync(win, {
      type: 'question',
      title: 'Välj GPS-mottagare',
      message: 'Vilken port är din GPS-mottagare?',
      buttons: [...labels, 'Avbryt'],
      cancelId: labels.length,
      noLink: true,
    });
    callback(choice < portList.length ? portList[choice].portId : '');
  });
}

function registerProtocol() {
  protocol.handle('app', async (request) => {
    try {
      let p = decodeURIComponent(new URL(request.url).pathname);
      if (p === '/' || p === '') p = '/index.html';
      const file = path.normalize(path.join(SRC, p));
      if (!file.startsWith(SRC)) return new Response('Forbidden', { status: 403 });
      const data = await fs.readFile(file);
      return new Response(data, { headers: { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' } });
    } catch {
      return new Response('Hittades inte', { status: 404 });
    }
  });
}

// ---------------------------------------------------------------------------
// Windows plats-tjänst (GPS-mottagare om en finns, annars Wi-Fi) via PowerShell
// ---------------------------------------------------------------------------

const PS_SCRIPT = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Device
$w = New-Object System.Device.Location.GeoCoordinateWatcher([System.Device.Location.GeoPositionAccuracy]::High)
$null = $w.TryStart($false, [TimeSpan]::FromSeconds(8))
$last = $null
function Num($v) { if ([double]::IsNaN($v) -or [double]::IsInfinity($v)) { return $null } else { return [math]::Round($v, 6) } }
while ($true) {
  $loc = $w.Position.Location
  if ($w.Permission -eq 'Denied') {
    [Console]::Out.WriteLine('{"status":"denied"}')
  } elseif ($w.Status -eq 'Disabled') {
    [Console]::Out.WriteLine('{"status":"disabled"}')
  } elseif (-not $loc.IsUnknown) {
    $ts = $w.Position.Timestamp.ToUnixTimeMilliseconds()
    if ($ts -ne $last) {
      $last = $ts
      $o = [ordered]@{ lat = (Num $loc.Latitude); lon = (Num $loc.Longitude); accuracy = (Num $loc.HorizontalAccuracy); speed = (Num $loc.Speed); course = (Num $loc.Course); ts = $ts }
      [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress))
    }
  } else {
    [Console]::Out.WriteLine('{"status":"searching"}')
  }
  Start-Sleep -Milliseconds 700
}
`;

function startLocation() {
  stopLocation();
  if (process.platform !== 'win32') {
    send('loc:status', { status: 'unsupported' });
    return;
  }
  const encoded = Buffer.from(PS_SCRIPT, 'utf16le').toString('base64');
  locProc = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    { windowsHide: true },
  );
  let buf = '';
  locProc.stdout.setEncoding('utf8');
  locProc.stdout.on('data', (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        const d = JSON.parse(line);
        if (d.status) send('loc:status', d);
        else send('loc:fix', d);
      } catch {
        /* ignorera brus */
      }
    }
  });
  locProc.stderr.on('data', (c) => {
    const text = String(c);
    if (text.startsWith('#< CLIXML')) return; // PowerShells informationsström, inget fel
    send('loc:status', { status: 'error', message: text.slice(0, 300) });
  });
  locProc.on('exit', () => {
    locProc = null;
  });
}

function stopLocation() {
  if (locProc) {
    locProc.kill();
    locProc = null;
  }
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

ipcMain.handle('loc:start', () => startLocation());
ipcMain.handle('loc:stop', () => stopLocation());
ipcMain.handle('power:keepAwake', (_e, on) => {
  if (on && sleepBlockId == null) sleepBlockId = powerSaveBlocker.start('prevent-display-sleep');
  else if (!on && sleepBlockId != null) {
    powerSaveBlocker.stop(sleepBlockId);
    sleepBlockId = null;
  }
});

// ---------------------------------------------------------------------------

app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

app.whenReady().then(() => {
  registerProtocol();
  setupSession();
  buildMenu();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  stopLocation();
  if (process.platform !== 'darwin') app.quit();
});
app.on('before-quit', stopLocation);
