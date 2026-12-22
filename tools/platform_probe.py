"""Run independent builds. Cargo and requested target std libraries must be installed."""
import json, os, subprocess, sys
from pathlib import Path
targets={
 'android':('aarch64-linux-android',['rustc','--lib','--crate-type=cdylib']),
 'linux':('x86_64-unknown-linux-musl',['build','--bin','render-probe']),
 'win32':('i686-pc-windows-msvc',['build','--bin','render-probe']),
 'winarm':('aarch64-pc-windows-msvc',['build','--bin','render-probe']),
 'ios':('aarch64-apple-ios',['rustc','--lib','--crate-type=staticlib']),
 'macarm':('aarch64-apple-darwin',['build','--bin','render-probe']),
 'macintel':('x86_64-apple-darwin',['build','--bin','render-probe'])}
if __name__=='__main__':
    dest=Path('lab/builds');dest.mkdir(parents=True,exist_ok=True)
    env=os.environ.copy()
    failed=[]
    for name in sys.argv[1:] or targets:
        target,command=targets[name]
        args=['cargo',*command,'-p','render-probe','--target',target,'--locked','--offline']
        if name=='linux' and os.name=='nt':env['CARGO_TARGET_X86_64_UNKNOWN_LINUX_MUSL_LINKER']='rust-lld'
        if name=='android' and os.name=='nt':
            ndk=Path(env['ANDROID_NDK_HOME'])/'toolchains/llvm/prebuilt/windows-x86_64/bin'
            env['CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER']=str(ndk/'aarch64-linux-android26-clang.cmd')
            env['CARGO_TARGET_AARCH64_LINUX_ANDROID_RUSTFLAGS']='-C link-arg=-Wl,-z,max-page-size=16384'
        env['IPHONEOS_DEPLOYMENT_TARGET']='17.0';env['MACOSX_DEPLOYMENT_TARGET']='12.0'
        with (dest/(name+'.log')).open('w',encoding='utf-8') as f:
            code=subprocess.run(args,env=env,stdout=f,stderr=subprocess.STDOUT).returncode
        (dest/(name+'.json')).write_text(json.dumps(dict(command=args,status=code,target=target),indent=2))
        print(name,code,flush=True)
        if code: failed.append(name)
    if failed: sys.exit("Builds failed: "+", ".join(failed))

