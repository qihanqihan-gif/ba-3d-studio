"""Isolated single-combination process. Stdout = UTF8 JSON record, newline, optional model."""
from pathlib import Path
import sys,contextlib,time
sys.path.insert(0,str(Path(__file__).resolve().parent))
from base91 import *
from choices91 import block
def raw_one(h,b,enabled,hint='0'):
    if enabled and hint=='9':
        import fixedLoop91
        return fixedLoop91.solve(h,b)
    if enabled and hint=='m':
        import mouth91
        return mouth91.solve(h,b)
    if enabled and hint=='7':
        import rings91
        return rings91.solve(h,b)
    import bound91 as rig
    data,item,ev=rig.run(h,b,enabled)
    if enabled and not data and hint in ('3','8'):
        import fit91 as neck
        data,item,ev=neck.fit(h,b,ev)
        if not data and hint=='8':
            import balance91 as bal
            cert=read(V/'领口静态配方.json')[h+'|'+b]
            need(cert['raw']==ev[-2]['sha256'],'领口前置形状不同')
            data,item,note=bal.evaluate(h,b,ev,cert['weights'])
            ev.append(note)
            need(data and digest(data)==cert['sha256'],'动态领口结果不符')
    if enabled and not data and hint=='s':
        import sweep91 as sw
        need(ev[-1]['rule']=='075' and ev[-1]['error'].get('code')=='collar-gap','变向入口不匹配')
        cert=read(V/'变向静态配方.json')[h+'|'+b]
        data,item,note=sw.attempt(h,b,cert)
        ev.append(note)
        need(data and digest(data)==cert['sha256'],'变向领口不符')
    if data:
        audit=rig.deepread(data,item['sha256'],h,b)
        need(len(audit['clips'])==item['native'],'clip mismatch')
        item['notes']=[n.rstrip('。') for n in item['notes']]
        item.update(check91={k:audit[k] for k in ['weightedJoints','maxWeightError','maxIBError','independentBinds','rigid']})
    return data,item,ev
def compile_one(h,b,enabled,hint='0'):
    data,item,ev=raw_one(h,b,enabled,hint.rstrip('+'))
    if enabled and hint.endswith('+'):
        import adorn91
        need(data,'基础组装不通过')
        derived,a=adorn91.derive(data,h,b)
        need(digest(derived)!=digest(data) and a['base']==digest(data),'外观条件不匹配')
        item['base91']=digest(data)
        item.update(sha256=digest(derived),bytes=len(derived))
        note=['继承头部光环']if a['halo']else []
        if a.get('extensions'):note.append('保留贴图设置')
        item['notes'].insert(0,' · '.join(note))
        ev.append(dict(rule='appearance',sha256=digest(derived),receipt=a))
        data=derived
    return data,item,ev
