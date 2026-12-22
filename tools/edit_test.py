"""Round-trip checks and a fixture-only offline signature-permission experiment."""
import argparse, io, subprocess, warnings
from datetime import datetime, timedelta, timezone
from pathlib import Path
from asn1crypto import x509 as ax509, keys
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization as ser
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID
from pyhanko.pdf_utils import generic as g
from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
from pyhanko.pdf_utils.reader import PdfFileReader
from pyhanko.sign import fields, signers
from pyhanko.sign.validation import validate_pdf_signature
from pyhanko_certvalidator import ValidationContext
from pyhanko_certvalidator.registry import SimpleCertificateStore
from pypdf import PdfReader
import pypdfium2 as pdfium
ROOT=Path(__file__).resolve().parents[1]
def identity():
    key=rsa.generate_private_key(public_exponent=65537,key_size=2048)
    name=x509.Name([x509.NameAttribute(NameOID.COMMON_NAME,"Ephemeral spike test signer")])
    now=datetime.now(timezone.utc)
    cert=(x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key())
          .serial_number(x509.random_serial_number()).not_valid_before(now-timedelta(days=1))
          .not_valid_after(now+timedelta(days=1))
          .add_extension(x509.KeyUsage(True,True,False,False,False,False,False,False,False),critical=True)
          .sign(key,hashes.SHA256()))
    anchor=ax509.Certificate.load(cert.public_bytes(ser.Encoding.DER))
    priv=keys.PrivateKeyInfo.load(key.private_bytes(ser.Encoding.DER,ser.PrivateFormat.PKCS8,ser.NoEncryption()))
    return signers.SimpleSigner(anchor,priv,SimpleCertificateStore()),ValidationContext(trust_roots=[anchor],allow_fetching=False)
def inspect(data,trust):
    reader=PdfFileReader(io.BytesIO(data))
    sig,=reader.embedded_signatures
    status=validate_pdf_signature(sig,signer_validation_context=trust)
    return sig,status
def certified(original,signer,level,locked):
    writer=IncrementalPdfFileWriter(io.BytesIO(original))
    lock=fields.FieldMDPSpec(action=fields.FieldMDPAction.INCLUDE,fields=["Owner"]) if locked else None
    spec=fields.SigFieldSpec(sig_field_name="Certification",field_mdp_spec=lock)
    meta=signers.PdfSignatureMetadata(field_name="Certification",certify=True,
        docmdp_permissions=level,subfilter=fields.SigSeedSubFilter.PADES)
    return signers.PdfSigner(meta,signer=signer,new_field_spec=spec).sign_pdf(writer).getvalue()
def permitted(sig, status, operation):
    # This harness issues its own single certification signature on a known fixture.
    if not (status.intact and status.valid and status.trusted and status.docmdp_ok): return False
    if operation!="fill" or sig.docmdp_level not in (fields.MDPPerm.FILL_FORMS,fields.MDPPerm.ANNOTATE): return False
    return not (sig.fieldmdp and sig.fieldmdp.is_locked("Owner"))
def fill(data):
    writer=IncrementalPdfFileWriter(io.BytesIO(data))
    field=writer.root["/AcroForm"]["/Fields"][0].get_object()
    assert field["/T"]=="Owner"
    field[g.pdf_name("/V")]=g.pdf_string("After")
    prev=field["/AP"]["/N"]
    ap=g.StreamObject(stream_data=b"q 1 g 0 0 160 24 re f 0 g BT /Helv 12 Tf 4 7 Td (After) Tj ET Q")
    for k in ("/Type","/Subtype","/BBox","/Resources"): ap[g.pdf_name(k)]=prev[k]
    field[g.pdf_name("/AP")]=g.DictionaryObject({g.pdf_name("/N"):writer.add_object(ap)})
    writer.update_container(field)
    out=io.BytesIO();writer.write(out);return out.getvalue()
def suite(binary,out):
    out.mkdir(parents=True,exist_ok=False)
    source=ROOT/'fixtures/control.pdf';original=source.read_bytes()
    target=out/'edited.pdf'
    subprocess.run([binary,source,target],check=True)
    assert subprocess.run([binary,source,target],capture_output=True).returncode
    pdf=PdfReader(target);page=pdf.pages[0]
    assert len(pdf.pages)==2 and page.rotation==90 and pdf.pages[1].rotation==0
    assert "Round-trip sentinel" in pdf.pages[1].extract_text() and pdf.outline[0].title=="Appendix"
    assert pdf.get_fields()["Owner"]["/V"]=="After"
    widget,highlight,note=[r.get_object() for r in page["/Annots"]]
    assert widget["/V"]=="After" and b"(After)" in widget["/AP"]["/N"].get_data()
    assert highlight["/Subtype"]=="/Highlight" and len(highlight["/QuadPoints"])==8 and note["/Subtype"]=="/Text"
    with pdfium.PdfDocument(target) as doc:
        doc.init_forms()
        im=doc[0].render(scale=1,draw_annots=True).to_pil()
        assert im.size==(240,320)
        im.save(out/'edited.png')
    signer,trust=identity()
    for level in fields.MDPPerm:
        for locked in ([False,True] if level==fields.MDPPerm.FILL_FORMS else [False]):
            before=certified(original,signer,level,locked)
            sig,status=inspect(before,trust)
            assert status.intact and status.valid and status.trusted and status.docmdp_ok
            if level==fields.MDPPerm.NO_CHANGES:
                token=b"Searchable control text"
                assert before.count(token)==1
                altered,invalid=inspect(before.replace(token,b"Searchable altered text"),trust)
                assert not invalid.intact and not permitted(altered,invalid,"fill")
            assert not permitted(sig,status,"rotate") and not permitted(sig,status,"annotate")
            path=out/f"cert-{level.value}-{int(locked)}.pdf"
            path.write_bytes(before)
            forbidden=out/'forbidden.pdf'
            assert subprocess.run([binary,path,forbidden],capture_output=True).returncode and not forbidden.exists()
            allow=permitted(sig,status,"fill")
            assert allow==(level!=fields.MDPPerm.NO_CHANGES and not locked)
            if allow:
                after=fill(before);assert after.startswith(before)
                verified,new=inspect(after,trust)
                assert new.intact and new.valid and new.trusted and new.docmdp_ok and new.modification_level.name=="FORM_FILLING"
                assert PdfReader(io.BytesIO(after)).get_fields()["Owner"]["/V"]=="After"
                path.with_suffix('.filled.pdf').write_bytes(after)
            print("P",level.value,"field locked",locked,"fill",allow,"rotation and annotation refused")
    assert source.read_bytes()==original
    print("Round-trip, source preservation, signed policy and independent PDFium render passed.")
if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument('binary',type=Path);p.add_argument('out',type=Path)
    a=p.parse_args();suite(a.binary,a.out)

