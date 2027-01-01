"""Freeze the matched cyclic offset for each private 8-point head throughout compilation.
A second ring() call previously reset FlexibleSource only, erasing the measured offset.
"""
import sys,types,copy,functools
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from base91 import *
import loop91 as lp
from loop91 import rg,e,g
import numpy as np
def guard(h,b,H,B,trace):
    # Verify the full ring on a fresh clone. A ring may shift cyclically but never skip or reverse.
    saved=copy.deepcopy(H.slots)
    source=copy.copy(H)
    source.ring()
    match=lp.rings.load()[1]._align_ring_correspondence(source,B)
    need(source.slots==saved and len(saved)==8,'ring mismatch')
    # All corners have already been identified and verified. Leave the order stable
    # during compile_rig() and re-check the same vertices after serialization.
    def confirmed(debug=False):
        need(H.slots==saved,'ring moved')
    H.ring=confirmed
    try:
        blob,item=lp.eight(h,b,H,B,trace)
    except rg.Rejected as exc:
        if exc.code!=rg.Code.FRAME:raise
        trace['firstAttempt']=rg.error(exc)
        graph=types.SimpleNamespace(**{**vars(e),'assemble':rg.inherited()})
        blob,item=rg.clone(lp.eight,e=graph)(h,b,H,B,trace)
        need(any(q.get('anchorNode88')is not None for q in item['bridges']),'no inherited anchor')
        trace['used88']=True
    need(H.slots==saved,'dropped selected order')
    return blob,item
def solve(h,b):
    details={}
    def audited(h,b,H,B,trace):
        try:return guard(h,b,H,B,trace)
        finally:details.update(trace)
    blob,item,tries=rg.clone(lp.solve,eight=audited)(h,b)
    if lp.count(h)==8 and lp.count(b)==8:
        tries[-1]['rule']='ordered'
        if 'firstAttempt'in details:tries[-1]['before88']=details['firstAttempt']
        if blob:
            if details.get('used88'):item['notes'].append('保留原头部所需的局部挂点')
            item['route91']='ordered'
            tries[-1]['inherited']=bool(details.get('used88'))
    return blob,item,tries
