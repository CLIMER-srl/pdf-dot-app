"""Exercise an embedded stream and emit a self-contained offline preview."""
import argparse, hashlib, json, math, subprocess
from pathlib import Path
from pypdf import PdfWriter
from pypdf.generic import DictionaryObject, NameObject as N, ArrayObject, NumberObject, DecodedStreamObject
ROOT=Path(__file__).resolve().parents[1]
def wrap(payload, subtype, target):
    writer=PdfWriter()
    page=writer.add_blank_page(320,240)
    stream=DecodedStreamObject()
    stream.set_data(payload)
    stream=stream.flate_encode()
    stream.update({N('/Type'):N('/3D'),N('/Subtype'):N('/'+subtype)})
    annot=DictionaryObject({N('/Type'):N('/Annot'),N('/Subtype'):N('/3D'),
        N('/3DD'):writer._add_object(stream),N('/Rect'):ArrayObject(NumberObject(v) for v in [0,0,320,240])})
    page[N('/Annots')]=ArrayObject([writer._add_object(annot)])
    writer.write(target)
def preview(directory):
    vertices,faces=[],[]
    for p in sorted(directory.glob('*.obj')):
        offset=len(vertices)
        for line in p.read_text(encoding='utf-8').splitlines():
            tokens=line.split()
            if tokens[:1]==['v']:
                vertex=list(map(float,tokens[1:4]))
                assert len(vertex)==3 and all(map(math.isfinite,vertex))
                vertices.append(vertex)
            if tokens[:1]==['f']:
                face=[offset+int(t.split('/')[0])-1 for t in tokens[1:]]
                assert len(face)==3 and all(offset<=v<len(vertices) for v in face)
                faces.append(face)
    assert faces and vertices
    template=(ROOT/'tools/viewer.html').read_text(encoding='utf-8')
    (directory/'preview.html').write_text(template.replace('MESH_DATA',json.dumps(dict(vertices=vertices,faces=faces),allow_nan=False)),encoding='utf-8')
    return len(vertices),len(faces)
def check(path, expected):
    assert hashlib.sha256(path.read_bytes()).hexdigest()==expected
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('binary',type=Path);p.add_argument('registry',type=Path);p.add_argument('out',type=Path)
    a=p.parse_args();a.out.mkdir(parents=True,exist_ok=False)
    u=a.registry/'u3d-0.1.0/testdata'
    prc=ROOT/'lab/input/simple_cube.prc'
    check(prc,'bc23da9fc464950a128bb2904bfe7895123819c0521102f3ab6a6008b5d446d8')
    check(u/'OD30-04P850-S064459.stream-8.u3d','b02ce2e0684b9b8a74707d20ef02c0e5666c15a20052fc8324771aa48e79e4e3')
    check(u/'box.u3d','40141e2bba73850a476820c919b48dffeba94232715549ed911471bc22b0cc48')
    for name,kind,source,ok in [('cube','PRC',prc,True),('base','U3D',u/'OD30-04P850-S064459.stream-8.u3d',True),('progressive','U3D',u/'box.u3d',False)]:
        data=source.read_bytes();pdf=a.out/(name+'.pdf');dest=a.out/name
        wrap(data,kind,pdf)
        run=subprocess.run([a.binary,'extract',pdf,dest],timeout=60)
        assert (dest/('payload.'+kind.lower())).read_bytes()==data
        assert (run.returncode==0)==ok
        if ok:
            counts=preview(dest)
            assert counts=={'cube':(8,12),'base':(4116,4658)}[name]
            print(name,'vertices, triangles:',counts)

