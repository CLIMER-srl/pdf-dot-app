use lopdf::{dictionary, Document, Object, Stream};
use std::io::{Error, ErrorKind};
use std::path::Path;

pub fn edit(input: &Path, output: &Path) -> Result<(), Box<dyn std::error::Error>> {
    // Deliberately allowlist the fixture. A scan for /Sig in the latest revision
    // cannot establish that a general PDF is safe to rewrite.
    let bytes = std::fs::read(input)?;
    if bytes != include_bytes!("../../../fixtures/control.pdf") {
        return Err(Error::new(ErrorKind::PermissionDenied, "full rewrite is restricted to the unsigned control fixture").into());
    }
    let mut doc = Document::load_mem(&bytes)?;
    let page = doc.get_pages()[&1];
    let widget = doc.get_dictionary(page)?.get(b"Annots")?.as_array()?[0].as_reference()?;
    let font = doc.add_object(dictionary!{"Type"=>"Font", "Subtype"=>"Type1", "BaseFont"=>"Helvetica"});
    let ap = doc.add_object(Stream::new(dictionary!{
        "Type"=>"XObject", "Subtype"=>"Form", "BBox"=>vec![0.into(),0.into(),160.into(),24.into()],
        "Resources"=>dictionary!{"Font"=>dictionary!{"F1"=>font}}
    }, b"q 1 g 0 0 160 24 re f 0 g BT /F1 12 Tf 4 7 Td (After) Tj ET Q".to_vec()));
    let field = doc.get_dictionary_mut(widget)?;
    field.set("V", Object::string_literal("After"));
    field.set("AP", dictionary!{"N"=>ap});
    let highlight = doc.add_object(dictionary!{
        "Type"=>"Annot", "Subtype"=>"Highlight", "P"=>page, "F"=>4,
        "Rect"=>vec![30.into(),177.into(),162.into(),192.into()],
        "QuadPoints"=>vec![30.into(),192.into(),162.into(),192.into(),30.into(),177.into(),162.into(),177.into()],
        "C"=>vec![1.into(),1.into(),0.into()], "Contents"=>Object::string_literal("Review")
    });
    let note = doc.add_object(dictionary!{"Type"=>"Annot","Subtype"=>"Text","P"=>page,"F"=>4,
        "Rect"=>vec![200.into(),165.into(),218.into(),183.into()],"Contents"=>Object::string_literal("Check this value")});
    let dict = doc.get_dictionary_mut(page)?;
    dict.set("Rotate", 90);
    let annotations = dict.get_mut(b"Annots")?.as_array_mut()?;
    annotations.extend([Object::Reference(highlight), Object::Reference(note)]);
    let mut buffer = Vec::new();
    doc.save_to(&mut buffer)?;
    Document::load_mem(&buffer)?;
    let mut dest = std::fs::OpenOptions::new().create_new(true).write(true).open(output)?;
    std::io::Write::write_all(&mut dest, &buffer)?;
    Ok(())
}
