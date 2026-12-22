"""One-time online setup. Never called by the app or the offline test runner."""
from pathlib import Path
import hashlib, urllib.request
URL='https://raw.githubusercontent.com/ralovich/prc-db/63af60d04b281d6715e35f33ec657dd9042e7e84/prcs/simple_cube.prc'
EXPECTED='bc23da9fc464950a128bb2904bfe7895123819c0521102f3ab6a6008b5d446d8'
out=Path(__file__).resolve().parents[1]/'lab/input/simple_cube.prc'
out.parent.mkdir(parents=True,exist_ok=True)
data=out.read_bytes() if out.exists() else urllib.request.urlopen(URL,timeout=30).read()
if hashlib.sha256(data).hexdigest()!=EXPECTED: raise ValueError('PRC fixture checksum mismatch')
if not out.exists():out.write_bytes(data)

