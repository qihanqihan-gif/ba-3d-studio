"""R27.097 immutable inputs / outputs and shared identifiers. No shared server state."""
from pathlib import Path
import os,sys,json,hashlib,itertools,collections,functools,csv,gzip,time
from datetime import datetime,timezone,timedelta
A=Path(__file__).resolve(strict=True).parent
Q=S=G=D=A
def need(ok,label):
    if not ok:raise RuntimeError(str(label))
for key in ['OPENBLAS_NUM_THREADS','MKL_NUM_THREADS','NUMEXPR_NUM_THREADS','BLIS_NUM_THREADS','OMP_NUM_THREADS']:os.environ[key]='1'
def when():return datetime.now(timezone(timedelta(hours=8))).isoformat(timespec='seconds')
def pack(v):return json.dumps(v,ensure_ascii=False,separators=(',',':'),allow_nan=False,sort_keys=True).encode('utf8')
def read(p):return json.loads(p.read_bytes())
def digest(data):return hashlib.sha256(data).hexdigest()
def sha(p):return digest(p.read_bytes())
pool={r['id']:r for r in read(A/'registry.json')}
idx={k:i for i,k in enumerate(pool)}
leg=read(A/'legs.json')
def named(n):
    k,=[k for k,v in pool.items() if v['label']==n];return k
def name(k):return pool[k]['label'] if k in pool else k
def label(h,b):return name(h)+' → '+name(b)
def nseam(k):return pool[k].get('seamN',8)
def key(h,b):return h+'|'+b
