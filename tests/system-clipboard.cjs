// Playwright WebKit on Windows and the Electron app read and write the real
// system clipboard, which every other process shares. Headless Chromium and
// Firefox keep a private clipboard per browser. Hold one lock across test
// processes from copy to the last paste, and on failure say whether another
// process holds or changed the clipboard, instead of retrying.
const net = require('node:net');
const { execFile } = require('node:child_process');

// Windows releases a named pipe when its process ends, even after a crash, so
// a lock is never left over. Only Windows shares the clipboard among tests.
const LOCK = '\\\\.\\pipe\\pdf-reader-system-clipboard';

// Resolves with a release function once this process owns the clipboard.
async function lockSystemClipboard(timeout = 120000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const server = net.createServer(socket => socket.destroy()).unref();
    try {
      await new Promise((resolve, reject) => server.once('error', reject).listen(LOCK, resolve));
      return () => new Promise(resolve => server.close(() => resolve()));
    } catch (error) {
      if (error.code !== 'EADDRINUSE') throw error;
      if (Date.now() > deadline) throw Error('Gli appunti di sistema restano in uso da un altro test: ' + LOCK);
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
}

const PROBE = `
Add-Type -Namespace Probe -Name Clip -MemberDefinition '
[DllImport("user32.dll", SetLastError = true)] public static extern bool OpenClipboard(IntPtr owner);
[DllImport("user32.dll")] public static extern bool CloseClipboard();
[DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();'
if ([Probe.Clip]::OpenClipboard([IntPtr]::Zero)) { [Probe.Clip]::CloseClipboard() | Out-Null; 'free ' + [Probe.Clip]::GetClipboardSequenceNumber() }
else { 'busy ' + [Runtime.InteropServices.Marshal]::GetLastWin32Error() }`;

// Only for the failure message: reads no data and leaves the clipboard as it is.
function describeSystemClipboard() {
  if (process.platform !== 'win32') return Promise.resolve('');
  const command = Buffer.from(PROBE, 'utf16le').toString('base64');
  return new Promise(resolve => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', command],
    { timeout: 15000, windowsHide: true }, (error, stdout) => {
      const [state, value] = String(stdout).trim().split(' ');
      if (state === 'busy') resolve('Gli appunti di sistema sono aperti da un altro processo (errore Windows ' + value + ').');
      else if (state === 'free') resolve('Gli appunti di sistema sono liberi (sequenza ' + value + ').');
      else resolve('Stato degli appunti di sistema non disponibile' + (error ? ': ' + error.message : '.'));
    }));
}

module.exports = { lockSystemClipboard, describeSystemClipboard, LOCK };
