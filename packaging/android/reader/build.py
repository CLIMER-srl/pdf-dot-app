"""Build the offline reader APK and optional unsigned Play bundle from dist/."""
import argparse
import os
from pathlib import Path
import secrets
import subprocess
import tempfile
import zipfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
DIST = ROOT / 'dist'


def run(*args):
    subprocess.run([str(x) for x in args], check=True)


def build():
    parser = argparse.ArgumentParser()
    parser.add_argument('--sdk', type=Path, default=os.getenv('ANDROID_HOME') or
                        Path.home() / 'AppData/Local/Android/Sdk')
    parser.add_argument('--platform', default='android-37.0')
    parser.add_argument('--build-tools', default='36.0.0')
    parser.add_argument('--bundletool', type=Path)
    parser.add_argument('--with-test', action='store_true',
                        help='Also sign a separate instrumentation APK for a test emulator')
    parser.add_argument('--out', type=Path, default=ROOT / 'release/android')
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    jar = args.sdk / 'platforms' / args.platform / 'android.jar'
    tools = args.sdk / 'build-tools' / args.build_tools
    win = os.name == 'nt'
    aapt = tools / ('aapt2.exe' if win else 'aapt2')
    signer = tools / ('apksigner.bat' if win else 'apksigner')
    apk = args.out / 'PDF-Reader-debug.apk'
    for required in ['index.html', 'mobile.js', 'vendor/pdfjs/web/viewer.mjs', 'vendor/pdf-lib.min.js']:
        if not (DIST / required).is_file():
            parser.error('Run npm run build first')
    if 'attachMobile(' not in (DIST / 'app.js').read_text(encoding='utf-8'):
        parser.error('Stale dist directory. Run npm run build first')
    files = [p for p in DIST.rglob('*') if p.is_file() and p.name != 'sw.js']
    with tempfile.TemporaryDirectory(dir=args.out) as temp:
        work = Path(temp)
        classes, dex = work / 'classes', work / 'dex'
        classes.mkdir()
        dex.mkdir()
        run('javac', '--release', '8', '-classpath', jar, '-d', classes, HERE / 'Reader.java')
        run(tools / ('d8.bat' if win else 'd8'), '--min-api', '26', '--lib', jar,
            '--output', dex, *classes.rglob('*.class'))
        for bundle in ([False, True] if args.bundletool else [False]):
            base = work / ('proto.apk' if bundle else 'base.apk')
            run(aapt, 'link', *(['--proto-format'] if bundle else []), '-I', jar,
                '--manifest', HERE / 'AndroidManifest.xml', '-o', base)
            target = work / 'module.zip' if bundle else base
            with zipfile.ZipFile(target, 'w' if bundle else 'a', zipfile.ZIP_DEFLATED) as z:
                if bundle:
                    with zipfile.ZipFile(base) as proto:
                        for item in proto.namelist():
                            prefix = 'manifest/' if item == 'AndroidManifest.xml' else ''
                            z.writestr(prefix + item, proto.read(item))
                z.write(dex / 'classes.dex', 'dex/classes.dex' if bundle else 'classes.dex')
                for file in files:
                    z.write(file, 'assets/reader/' + file.relative_to(DIST).as_posix())
        aligned = work / 'aligned.apk'
        align = tools / ('zipalign.exe' if win else 'zipalign')
        run(align, '-P', '16', '-f', '4', work / 'base.apk', aligned)
        # A throwaway key is used only for local sideload tests.
        key = work / 'debug.p12'
        os.environ['READER_DEBUG_PASS'] = secrets.token_hex(16)
        run('keytool', '-genkeypair', '-keystore', key, '-storepass:env', 'READER_DEBUG_PASS',
            '-keypass:env', 'READER_DEBUG_PASS',
            '-alias', 'debug', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '30',
            '-dname', 'CN=PDF Reader Local Test')
        run(signer, 'sign', '--ks', key, '--ks-pass', 'env:READER_DEBUG_PASS', '--out', apk, aligned)
        run(signer, 'verify', '--verbose', apk)
        run(align, '-c', '-P', '16', '4', apk)
        if args.with_test:
            test = HERE / 'test'
            probe = args.out / 'PDF-Reader-tests.apk'
            test_dex = work / 'instrumentation'
            test_dex.mkdir()
            run('javac', '--release', '8', '-classpath', jar, '-d', test_dex, test / 'ReaderTest.java')
            run(tools / ('d8.bat' if win else 'd8'), '--min-api', '26', '--lib', jar,
                '--output', test_dex, *test_dex.rglob('*.class'))
            base = work / 'test.apk'
            run(aapt, 'link', '-I', jar, '--manifest', test / 'AndroidManifest.xml', '-o', base)
            with zipfile.ZipFile(base, 'a', zipfile.ZIP_DEFLATED) as z:
                z.write(test_dex / 'classes.dex', 'classes.dex')
            run(signer, 'sign', '--ks', key, '--ks-pass', 'env:READER_DEBUG_PASS', '--out', probe, base)
            run(signer, 'verify', probe)
        if args.bundletool:
            bundle = work / 'PDF-Reader-unsigned.aab'
            run('java', '-jar', args.bundletool, 'build-bundle', '--modules=' + str(work / 'module.zip'),
                '--output=' + str(bundle))
            subprocess.run(['java', '-jar', args.bundletool, 'validate', '--bundle=' + str(bundle)],
                           check=True, stdout=subprocess.DEVNULL)
            bundle.replace(args.out / bundle.name)


if __name__ == '__main__':
    build()
