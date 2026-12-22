use hayro::hayro_interpret::InterpreterSettings;
use hayro::hayro_syntax::Pdf;
use hayro::vello_cpu::color::palette::css::WHITE;
use hayro::vello_cpu::Pixmap;
use hayro::{PixmapSettings, RenderCache, RenderSettings};

#[cfg(target_os = "android")]
mod android;

/// Render the built-in fixture for the iOS probe.
///
/// # Safety
/// The caller supplies a writable, non-aliasing region of at least capacity bytes.
#[cfg(target_os = "ios")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pdf_probe_control_rgba(destination: *mut u8, capacity: usize) -> i32 {
    let Ok(raster) = first_page(include_bytes!("../../../fixtures/control.pdf").to_vec()) else { return -1 };
    let rgba = raster.data_as_u8_slice();
    if destination.is_null() || capacity < rgba.len() { return -2; }
    unsafe { std::ptr::copy_nonoverlapping(rgba.as_ptr(), destination, rgba.len()); }
    0
}

#[test]
fn control_raster() {
    let pixels = first_page(include_bytes!("../../../fixtures/control.pdf").to_vec()).unwrap();
    assert_eq!((pixels.width(), pixels.height()), (320, 240));
    let red = (208 * 320 + 32) * 4;
    assert_eq!(&pixels.data_as_u8_slice()[red..red + 4], &[255, 0, 0, 255]);
    assert!(first_page(Vec::new()).is_err());
}

/// CPU-only raster at one pixel per PDF point. Trusted feasibility fixtures only.
pub fn first_page(bytes: Vec<u8>) -> Result<Pixmap, &'static str> {
    let pdf = Pdf::new(bytes).map_err(|_| "invalid PDF")?;
    let pages = pdf.pages();
    let page = pages.first().ok_or("no pages")?;
    let bounds = page.render_dimensions();
    if !(1.0..=4096.0).contains(&bounds.0) || !(1.0..=4096.0).contains(&bounds.1) {
        return Err("unsupported raster dimensions");
    }
    Ok(hayro::render(page, &RenderCache::new(), &InterpreterSettings::default(),
        &RenderSettings::default(), &PixmapSettings { x_scale: 1.0, y_scale: 1.0, bg_color: WHITE }))
}

