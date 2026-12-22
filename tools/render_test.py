"""Compare raster landmarks, then measure fresh process launch to markers."""
import argparse,json,math,platform,statistics,subprocess,time
from pathlib import Path
import psutil
import pypdfium2 as pdfium
from PIL import Image
ROOT=Path(__file__).resolve().parents[1]
def percentile(rows,k,p):
    return sorted(r[k] for r in rows)[math.ceil(len(rows)*p)-1]
def run(binary,out,n):
    out.mkdir(parents=True,exist_ok=False)
    pdf=ROOT/'fixtures/control.pdf'
    subprocess.run([binary,pdf,out/'hayro.png'],check=True)
    with pdfium.PdfDocument(pdf) as doc:
        oracle=doc[0].render(scale=1).to_pil().convert('RGB')
    with Image.open(out/'hayro.png') as im:
        raster=im.convert('RGB')
    for img in (oracle,raster):
        assert img.size==(320,240) and img.getpixel((32,208))==(255,0,0) and img.getpixel((10,10))==(255,255,255)
        assert any(max(p)<100 for p in img.crop((30,46,170,65)).get_flattened_data())
    rows=[]
    for i in range(n):
        start=time.perf_counter_ns()
        with subprocess.Popen([binary,pdf,'--sample'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as proc:
            try:
                assert proc.stdout.readline().strip()=='ready'
                ready=(time.perf_counter_ns()-start)/1e6
                assert proc.stdout.readline().strip()=='raster 320 240'
                first=(time.perf_counter_ns()-start)/1e6
                child=psutil.Process(proc.pid)
                time.sleep(.15)
                rss=child.memory_info().rss
                rows.append(dict(ready_ms=ready,raster_ms=first,resident_mib=rss/2**20))
            finally:
                proc.communicate('\n',timeout=10)
        assert proc.returncode==0
    report={'platform':platform.platform(),'cpu':platform.processor(),'logical_cpus':psutil.cpu_count(),
            'system_ram_gib':round(psutil.virtual_memory().total/2**30,2),'executable_bytes':binary.stat().st_size,
            'fixture':'control.pdf, 320x240, one CPU raster; process per run; OS cache uncontrolled; no window',
            'p50':{k:statistics.median(r[k] for r in rows) for k in rows[0]},
            'p95':{k:percentile(rows,k,.95) for k in rows[0]},'samples':rows}
    (out/'benchmark.json').write_text(json.dumps(report,indent=2))
    print(report['p50'],report['p95'])
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('binary',type=Path);p.add_argument('out',type=Path);p.add_argument('--runs',type=int,default=20)
    a=p.parse_args();run(a.binary,a.out,a.runs)

