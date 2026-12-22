"""Check public endpoints cited in the design discussion. HTTP alone verifies reachability."""
import concurrent.futures, json, urllib.request, urllib.error
from pathlib import Path
URLS=["https://github.com/Woffluon/BarePDF","https://github.com/Woffluon/BarePDF/releases","https://github.com/Dethon/folio","https://github.com/Dethon/folio/releases","https://github.com/storytold/pdfcraft","https://www.getartcraft.com/apps/pdfcraft","https://github.com/scrambletoolsllc/prev","https://prev.run","https://github.com/LaurenzV/hayro","https://www.sumatrapdfreader.org/download-free-pdf-viewer","https://okular.kde.org/","https://www.pdf-xchange.com/product/downloads","https://community.adobe.com/questions-9/how-can-turn-off-the-ai-assistant-1294887/index3.html","https://github.com/sumatrapdfreader/sumatrapdf","https://github.com/ahrm/sioyek","https://github.com/x3n-network/FolikPDF","https://github.com/FanFeast/anonpdf","https://github.com/acc-studio/egpdf","https://github.com/theJamess/3dpdf-viewer","https://github.com/storytold/pdfcraft/blob/main/docs/gaps.md","https://github.com/storytold/pdfcraft/blob/main/docs/target-app-parity.md","https://crates.io/crates/pdf_signer","https://github.com/fdimarh/rust_pdf_signing","https://github.com/mvrhel/nanoPRC","https://github.com/pboutan/u3d","https://github.com/J-F-Liu/lopdf","https://github.com/gfx-rs/wgpu","https://github.com/ajrcarey/pdfium-render","https://developer.apple.com/account/","https://developer.apple.com/enroll/duns-lookup/","https://support.google.com/googleplay/android-developer/answer/14151465?hl=it","https://play.google.com/console/"]
def check(url):
    try:
        req=urllib.request.Request(url,headers={'User-Agent':'Mozilla/5.0 PDF research'})
        with urllib.request.urlopen(req,timeout=18) as r:
            return dict(url=url,http=r.status,resolved=r.url)
    except Exception as exc: return dict(url=url,error=str(exc))
if __name__=='__main__':
    with concurrent.futures.ThreadPoolExecutor(8) as pool: rows=list(pool.map(check,URLS))
    Path('docs/evidence/previous-links.json').write_text(json.dumps(rows,indent=2))

