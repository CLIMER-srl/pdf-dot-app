"""Generate the project's two-page, unsigned test document."""
from pathlib import Path
from reportlab.pdfgen.canvas import Canvas
from reportlab.lib.colors import black, white

def create(path):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    c = Canvas(str(path), pagesize=(320, 240), invariant=1, pageCompression=0)
    c.setTitle("Offline PDF feasibility fixture")
    c.setFillColorRGB(1, 0, 0)
    c.rect(16, 16, 48, 36, fill=1, stroke=0)
    c.setFillColor(black)
    c.drawString(32, 180, "Searchable control text")
    c.acroForm.textfield(name="Owner", x=32, y=100, width=160, height=24,
                         value="Before", borderColor=black, fillColor=white)
    c.showPage()
    c.bookmarkPage("appendix")
    c.addOutlineEntry("Appendix", "appendix")
    c.drawString(32, 180, "Round-trip sentinel")
    c.save()

if __name__ == "__main__":
    create(Path(__file__).resolve().parents[1] / "fixtures/control.pdf")

