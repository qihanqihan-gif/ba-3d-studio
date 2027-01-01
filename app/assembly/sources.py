import os,sys,json,time,hashlib
from pathlib import Path
P=Path(__file__).resolve().parent
K=Path(os.environ['STUDIO_ASSEMBLY_INPUT'])
sha=lambda b:hashlib.sha256(b).hexdigest()
read=lambda p:json.loads(p.read_text('utf-8-sig'))
