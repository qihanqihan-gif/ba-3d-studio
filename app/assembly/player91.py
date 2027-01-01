"""Launch a single verified direction in one worker with a frozen presentation revision."""
from pathlib import Path
import sys,contextlib
sys.path.insert(0,str(Path(__file__).resolve().parent))
from base91 import *
from choices91 import block
import compute91
def compile_one(h,b,enabled,hint='0'):
    style=hint[-1] if enabled and hint and hint[-1] in '+!^' else ''
    core=hint[:-1] if style else hint
    if enabled and core=='t':
        import split91
        cert=read(V/'异环静态配方.json')[h+'|'+b]
        data,item,ev=split91.solve(h,b,cert)
        need(data and digest(data)==cert['sha256'],'异点数领口复算有差异')
    elif style not in ('!','^'):return compute91.compile_one(h,b,enabled,hint)
    else:data,item,ev=compute91.raw_one(h,b,enabled,core)
    if style:
        if style=='!':import leaf91 as material
        elif style=='^':import pendant91 as material
        else:import adorn91 as material
        need(data,'底模未通过')
        new,report=material.derive(data,h,b)
        need(report['base']==digest(data) and digest(new)!=digest(data),'外观依赖不符')
        if style in ('!','^'):need(report['halo'] and 'bakeProof' in report,'光环证据不全')
        if style=='^':need('parentProof'in report,'缺少父级证明')
        item['base91']=digest(data)
        item.update(sha256=digest(new),bytes=len(new))
        notes=['已保留原光环的形状、位置和朝向']if report['halo']else []
        if report.get('extensions'):notes.append('保留贴图设置')
        item['notes'].insert(0,' · '.join(notes))
        ev.append(dict(rule='isolated-halo'if style!='+'else 'appearance',sha256=digest(new),receipt=report))
        return new,item,ev
    return data,item,ev
if __name__=='__main__':
    h,b,route,hint=sys.argv[1:]
    need(route in ('candidate','legacy') and all(re.fullmatch('[-0-9A-Za-z_~]{1,100}',k) for k in (h,b)),'unexpected id')
    with contextlib.redirect_stdout(sys.stderr):
        blob,item,ev=compile_one(h,b,route=='candidate',hint)
        rec=dict(item=item,evidence=ev)
        if not blob:
            rec['failure']=block(ev[-1].get('error'))
    sys.stdout.buffer.write(packed(rec)+b'\n'+(blob or b''))
