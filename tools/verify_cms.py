"""Independently verify detached CMS over the PDF ByteRange with OpenSSL."""
import argparse, subprocess, tempfile
from pathlib import Path
from asn1crypto.cms import ContentInfo
from pypdf import PdfReader
if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('pdf',type=Path);p.add_argument('--openssl',default='openssl')
    args=p.parse_args()
    data=args.pdf.read_bytes()
    sig=PdfReader(args.pdf).get_fields()['Certification']['/V']
    a,b,c,d=map(int,sig['/ByteRange'])
    assert a==0 and 0<b<c and c+d<=len(data)
    der=ContentInfo.load(bytes(sig['/Contents'])).dump()
    with tempfile.TemporaryDirectory() as temp:
        t=Path(temp);(t/'sig.der').write_bytes(der);(t/'signed.bin').write_bytes(data[:b]+data[c:c+d])
        subprocess.run([args.openssl,'cms','-verify','-binary','-noverify','-inform','DER',
                        '-in',t/'sig.der','-content',t/'signed.bin','-out',t/'checked.bin'],check=True)
    print('CMS integrity verified; trust, revocation and revision permission are separate checks.')

