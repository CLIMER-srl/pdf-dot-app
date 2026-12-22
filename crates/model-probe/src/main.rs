mod probe;
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    if args.len() != 3 { return Err("usage: model-probe extract file.pdf fresh-dir".into()); }
    match args[0].as_str() {
        "extract" => probe::extract(args[1].as_ref(), args[2].as_ref()),
        _ => Err("unknown operation".into()),
    }
}
