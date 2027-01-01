"""Deterministic recipe execution in an isolated interpreter. Certified inputs only.
The optional offline search library is intentionally NOT imported here."""
from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parent))
import core97 as a
from core97 import need
import stock97 as s,skin97 as sw
def build(h,b,trace,rec):
    mode=rec.get('path')
    if mode=='socket':
        return s.build(h,b,trace,inherit=rec.get('inherited'))
    if mode=='divide':
        import divide97
        return s.build(h,b,trace,inherit=rec.get('inherited'),split=divide97.split)
    raise ValueError('route not registered')
def adjust(data,item,weights):
    if weights is not None:
        data=sw.apply(data,weights)
        item.update(sha256=a.digest(data),bytes=len(data))
        item['notes'].insert(0,'已调整接缝随动作的变化，仍建议查看大幅度动作。')
    return data,item
