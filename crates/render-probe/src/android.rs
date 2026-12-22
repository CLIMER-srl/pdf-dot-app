use std::ffi::c_void;
#[repr(C)]
#[derive(Default)]
struct BitmapInfo { width: u32, height: u32, stride: u32, format: i32, flags: u32 }

#[link(name = "jnigraphics")]
unsafe extern "C" {
    fn AndroidBitmap_getInfo(env: *mut c_void, bitmap: *mut c_void, info: *mut BitmapInfo) -> i32;
    fn AndroidBitmap_lockPixels(env: *mut c_void, bitmap: *mut c_void, data: *mut *mut u8) -> i32;
    fn AndroidBitmap_unlockPixels(env: *mut c_void, bitmap: *mut c_void) -> i32;
}

/// Called only by the bundled activity with a mutable ARGB_8888 bitmap.
#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_org_example_pdfprobe_Probe_draw(
    env: *mut c_void, _class: *mut c_void, bitmap: *mut c_void,
) -> i32 {
    let Ok(raster) = super::first_page(include_bytes!("../../../fixtures/control.pdf").to_vec()) else {return -1};
    let mut info = BitmapInfo::default();
    let w = usize::from(raster.width());
    let h = usize::from(raster.height());
    // Android guarantees the stride-sized rows remain writable until unlock.
    unsafe {
        if AndroidBitmap_getInfo(env, bitmap, &mut info) != 0 || info.format != 1
            || info.width as usize != w || info.height as usize != h || (info.stride as usize) < 4*w {return -2}
        let mut dest = std::ptr::null_mut();
        if AndroidBitmap_lockPixels(env, bitmap, &mut dest) != 0 {return -3}
        for (row, bytes) in raster.data_as_u8_slice().chunks_exact(4*w).enumerate() {
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), dest.add(row * info.stride as usize), bytes.len());
        }
        AndroidBitmap_unlockPixels(env, bitmap)
    }
}
