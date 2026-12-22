"""Linux integration check, for a private Xvfb display only. No desktop settings are changed."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time


def run(executable, sample, home):
    import pyatspi
    from gi.repository import GLib

    base = ['gdbus', 'call', '--session', '--dest', 'org.a11y.Bus',
            '--object-path', '/org/a11y/bus', '--method', 'org.freedesktop.DBus.Properties.Set']
    for prop in ['IsEnabled', 'ScreenReaderEnabled']:
        subprocess.run(base + ['org.a11y.Status', prop, '<true>'], check=True, stdout=subprocess.DEVNULL)
    os.environ.update(ACCESSIBILITY_ENABLED='1', GTK_MODULES='atk-bridge')
    desktop = pyatspi.Registry.getDesktop(0)
    context = GLib.MainContext.default()

    def find(parent, role, name, depth=0):
        if depth > 40:
            return None
        try:
            if parent.name == name and (not role or parent.getRoleName() == role):
                return parent
            for index in range(parent.childCount):
                node = find(parent[index], role, name, depth+1)
                if node is not None:
                    return node
        except (GLib.Error, LookupError, RuntimeError, TypeError, AttributeError):
            # Nodes can be detached while a PDF page is being replaced.
            pass
        return None

    def wait(role, name):
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            if reader.poll() is not None:
                raise RuntimeError(f'Reader exited with {reader.returncode}')
            while context.pending():
                context.iteration(False)
            node = find(desktop, role, name)
            if node is not None:
                return node
            time.sleep(.15)
        raise TimeoutError(f'AT-SPI missing {role} {name}')

    def click(name):
        action = wait('button', name).queryAction()
        if not action.doAction(0):
            raise RuntimeError(f'Could not activate {name}')

    def speech(phrase):
        log = os.environ.get('READER_ORCA_LOG')
        if not log:
            return
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            messages = Path(log).read_text(encoding='utf-8', errors='replace').splitlines()
            if any('SPEECH: Speak' in line and phrase in line for line in messages):
                print('Orca:', phrase)
                return
            time.sleep(.15)
        raise TimeoutError(f'Orca did not announce {phrase}')

    reader = subprocess.Popen([executable, '--force-renderer-accessibility',
                               '--user-data-dir=' + str(home / 'profile'), sample])
    try:
        wait('page tab', sample.name)
        wait('static', 'Lettura nativa')
        click('Strumenti')
        click('Lettura testo')
        wait('dialog', 'Lettura testo')
        wait(None, 'Pagina 1 di 2')
        speech('Lettura nativa')
        click('Successiva')
        wait(None, 'Pagina 2 di 2')
        wait('static', 'Seconda pagina')
        speech('Seconda pagina')
        click('Chiudi')
        wait('page tab', sample.name)
        print('AT-SPI: document, reading dialog, next page and focus controls OK')
    finally:
        if reader.poll() is None:
            reader.terminate()
        reader.wait(timeout=12)


if __name__ == '__main__':
    if len(sys.argv) != 3 or not os.environ.get('DISPLAY') or os.environ['DISPLAY'] in (':0', ':0.0'):
        raise SystemExit('Use xvfb-run -a python3 accessibility.py executable sample.pdf')
    if not os.environ.get('PDF_PRIVATE_ATSPI'):
        with tempfile.TemporaryDirectory() as work:
            env = dict(os.environ, HOME=work, XDG_RUNTIME_DIR=work, GSETTINGS_BACKEND='memory',
                       XDG_CONFIG_HOME=work, XDG_CACHE_HOME=work, PDF_PRIVATE_ATSPI='1', LANG='C.UTF-8')
            for key in ['AT_SPI_BUS_ADDRESS', 'DBUS_SESSION_BUS_ADDRESS', 'WAYLAND_DISPLAY']:
                env.pop(key, None)
            subprocess.run(['dbus-run-session', '--', sys.executable, *sys.argv], env=env, check=True)
    else:
        run(Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve(), Path.home())
