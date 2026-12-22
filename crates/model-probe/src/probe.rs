use lopdf::{Document, Object};
use prc::common::{ParsingOptions, PrcParsingContext};
use std::error::Error;
use std::fs;
use std::io::Cursor;
use std::path::Path;
use u3d::common::{Block, ParsingContext, U3dBlockKind, parse_block};

type Result<T> = std::result::Result<T, Box<dyn Error>>;
const LIMIT: usize = 8 * 1024 * 1024;

fn decode_u3d(bytes: &[u8], dir: &Path) -> Result<()> {
    if !bytes.starts_with(b"U3D\0") { return Err("wrong U3D header".into()); }
    let mut ctx = ParsingContext {file_name: "input.u3d".into(), ..Default::default()};
    let mut cursor = Cursor::new(bytes);
    while cursor.position() < bytes.len() as u64 {
        let start = cursor.position();
        let header = bytes.get(start as usize..start as usize + 12).ok_or("short U3D header")?;
        let size = |at| u32::from_le_bytes(header[at..at + 4].try_into().unwrap()) as u64;
        let end = start + 12 + size(4).next_multiple_of(4) + size(8).next_multiple_of(4);
        if end > bytes.len() as u64 { return Err("truncated U3D block".into()); }
        let block = Block::from_reader(&mut cursor)?;
        if let Ok(kind) = U3dBlockKind::try_from(block.block_type) {
            if matches!(kind, U3dBlockKind::CLODProgressiveMeshContinuation | U3dBlockKind::NewObjectType) {
                return Err("unsupported progressive or extended U3D mesh".into());
            }
            parse_block(kind, start, &block, &mut ctx, true)?;
        }
    }
    if !ctx.meshes2.iter().any(|mesh| !mesh.faces.is_empty()) { return Err("no base triangles".into()); }
    for (i, mesh) in ctx.meshes2.iter().enumerate() {
        mesh.save(dir.join(format!("mesh-{i}.obj")).to_str().ok_or("UTF-8 path required")?)?;
    }
    Ok(())
}

pub fn extract(path: &Path, dir: &Path) -> Result<()> {
    if fs::metadata(path)?.len() > LIMIT as u64 { return Err("fixture too large".into()); }
    let doc = Document::load(path)?;
    for page in doc.get_pages().values() {
        for annot in doc.get_page_annotations(*page)? {
            if annot.get(b"Subtype")?.as_name()? != b"3D" { continue; }
            let mut data = annot.get_deref(b"3DD", &doc)?;
            if let Object::Dictionary(reference) = data {
                if !reference.has_type(b"3DRef") { return Err("unexpected 3DD dictionary".into()); }
                data = reference.get_deref(b"3DD", &doc)?;
            }
            let stream = data.as_stream()?;
            let payload = stream.get_plain_content_with_limit(LIMIT)?;
            let subtype = stream.dict.get(b"Subtype")?.as_name()?;
            fs::create_dir(dir)?;
            match subtype {
                b"PRC" => {
                    let path = dir.join("payload.prc");
                    fs::write(&path, &payload)?;
                    let mut ctx = PrcParsingContext::default();
                    let options = ParsingOptions {
                        verbose: false, all: false, globals: true, tree: false,
                        tess: true, geom: false, extgeom: false, schema: true,
                        modelfile: false, dump_attachments: false,
                    };
                    let model = ctx.load_prc(&payload, "payload", true, &options)?;
                    ctx.save_obj(&dir.join("mesh.obj").to_string_lossy().into_owned(), &model)?;
                }
                b"U3D" => {
                    fs::write(dir.join("payload.u3d"), &payload)?;
                    decode_u3d(&payload, dir)?;
                }
                _ => return Err("unsupported 3D subtype".into()),
            }
            let mut faces = 0;
            for entry in fs::read_dir(dir)? {
                let p = entry?.path();
                if p.extension().is_some_and(|ext| ext == "obj") {
                    faces += fs::read_to_string(p)?.lines().filter(|l| l.starts_with("f ")).count();
                }
            }
            if faces == 0 { return Err("decoder emitted no triangle faces".into()); }
            println!("decoded {faces} local-space triangles");
            return Ok(());
        }
    }
    Err("no 3D annotation".into())
}


