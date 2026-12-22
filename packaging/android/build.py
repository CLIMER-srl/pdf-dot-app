"""Package the ARM64 CPU probe as a development APK and an unsigned AAB (Windows host)."""
import argparse, os, shutil, subprocess, zipfile
from pathlib import Path
src=Path(__file__).resolve().parent
def run(*args):
    subprocess.run([str(x) for x in args],check=True)
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('library',type=Path);p.add_argument('bundletool',type=Path)
    p.add_argument('out',type=Path);p.add_argument('--platform',default='android-37.0');p.add_argument('--build-tools',default='36.0.0')
    a=p.parse_args();d=a.out.resolve();d.mkdir(parents=True,exist_ok=False)
    sdk=Path(os.environ['ANDROID_HOME']);bt=sdk/'build-tools'/a.build_tools
    jar=sdk/'platforms'/a.platform/'android.jar'
    classes=d/'classes';classes.mkdir();dex=d/'dex';dex.mkdir()
    run('javac','--release','8','-classpath',jar,'-d',classes,src/'Probe.java')
    run(bt/'d8.bat','--min-api','26','--lib',jar,'--output',dex,*classes.rglob('*.class'))
    for proto,name in [(False,'base.apk'),(True,'proto.apk')]:
        run(bt/'aapt2.exe','link',*(['--proto-format'] if proto else []),'-I',jar,'--manifest',src/'AndroidManifest.xml','-o',d/name)
    with zipfile.ZipFile(d/'base.apk','a') as z:
        z.write(dex/'classes.dex','classes.dex');z.write(a.library,'lib/arm64-v8a/librender_probe.so')
    run(bt/'zipalign.exe','-P','16','-f','4',d/'base.apk',d/'aligned.apk')
    run('keytool','-genkeypair','-keystore',d/'lab-only.p12','-storepass','local-probe','-keypass','local-probe',
        '-alias','probe','-keyalg','RSA','-keysize','2048','-validity','14','-dname','CN=Temporary PDF Probe')
    run(bt/'apksigner.bat','sign','--ks',d/'lab-only.p12','--ks-pass','pass:local-probe','--out',d/'render-probe.apk',d/'aligned.apk')
    run(bt/'apksigner.bat','verify','--verbose',d/'render-probe.apk')
    with zipfile.ZipFile(d/'proto.apk') as base, zipfile.ZipFile(d/'module.zip','w') as z:
        for entry in base.namelist(): z.writestr(('manifest/' if entry=='AndroidManifest.xml' else '')+entry,base.read(entry))
        z.write(dex/'classes.dex','dex/classes.dex');z.write(a.library,'lib/arm64-v8a/librender_probe.so')
    run('java','-jar',a.bundletool,'build-bundle','--modules='+str(d/'module.zip'),'--output='+str(d/'render-probe.aab'))
    run('java','-jar',a.bundletool,'validate','--bundle='+str(d/'render-probe.aab'))

