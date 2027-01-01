import hashlib, json, re, sys, os, platform, time, csv
from pathlib import Path
from datetime import datetime
C=Path(__file__).resolve().parent
D=R=S=E=V=J=Q=C
F=Path(os.environ['STUDIO_ASSEMBLY_INPUT'])
def need(cond,txt):
    if not cond: raise RuntimeError(str(txt))
def read(p):return json.loads(p.read_bytes())
def packed(d):return json.dumps(d,ensure_ascii=False,allow_nan=False,separators=(',',':'),sort_keys=True).encode()
def digest(b):return hashlib.sha256(b).hexdigest()
def sha(p):return digest(p.read_bytes())
def snapshot():
    for k in ('MKL_NUM_THREADS','OPENBLAS_NUM_THREADS','NUMEXPR_NUM_THREADS','OMP_NUM_THREADS','BLIS_NUM_THREADS'):
        os.environ[k]='1'
    need(Path.cwd()==R,'请在专项根执行')
    sys.path[:0]=[str(E),str(S)]
    import inherit88, engine60 as e
    need(Path(e.__file__).resolve()==S/'engine60.py' and Path(inherit88.__file__).resolve()==E/'inherit88.py','组装入口版本冲突')
    return e,inherit88
def sourcefiles():
    return {r['id']:r for r in read(C/'inputs.json')}
def reason(r):
    e=r.get('error') or {}
    if isinstance(e,str):return r.get('code') or '',e
    return e.get('code',''),e.get('why','')
