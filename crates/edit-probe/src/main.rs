mod unsigned;
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args.len() != 2 { return Err("usage: edit-probe input.pdf new-output.pdf".into()); }
    unsigned::edit(args[0].as_ref(), args[1].as_ref())
}
