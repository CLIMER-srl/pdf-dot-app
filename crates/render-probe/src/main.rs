use std::{env, fs, io::{self, Write}};
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = env::args().skip(1);
    let path = args.next().ok_or("usage: render-probe input.pdf [output.png | --sample]")?;
    println!("ready");
    io::stdout().flush()?;
    let pixmap = render_probe::first_page(fs::read(path)?)?;
    println!("raster {} {}", pixmap.width(), pixmap.height());
    io::stdout().flush()?;
    match args.next().as_deref() {
        Some("--sample") => { let mut line = String::new(); io::stdin().read_line(&mut line)?; }
        Some(output) => { fs::write(output, pixmap.into_png()?)?; }
        None => (),
    }
    Ok(())
}
