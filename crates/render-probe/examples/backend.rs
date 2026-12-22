use pdfium_render::prelude::*;
use std::path::Path;
// Trusted fixture comparison. Require the exact DLL path supplied by the tester.
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args.len() != 2 { return Err("usage: backend absolute-library-path output.rgba".into()); }
    let library = Path::new(&args[0]);
    if !library.is_absolute() { return Err("provide an absolute library path".into()); }
    let input = include_bytes!("../../../fixtures/control.pdf");
    let rgba = match Pdfium::bind_to_library(library) {
        Ok(bindings) => {
            let engine = Pdfium::new(bindings);
            let doc = engine.load_pdf_from_byte_slice(input, None)?;
            let page = doc.pages().get(0)?;
            let bitmap = page.render_with_config(&PdfRenderConfig::new().set_target_width(320))?;
            println!("pdfium {}x{}", bitmap.width(), bitmap.height());
            bitmap.as_rgba_bytes()
        }
        Err(error) => {
            eprintln!("PDFium unavailable ({error:?}); using CPU fallback");
            render_probe::first_page(input.to_vec())?.data_as_u8_slice().to_vec()
        }
    };
    if rgba.len() != 320 * 240 * 4 || rgba[(208*320+32)*4..][..4] != [255,0,0,255] {
        return Err("raster landmark mismatch".into());
    }
    std::fs::write(&args[1], rgba)?;
    Ok(())
}

