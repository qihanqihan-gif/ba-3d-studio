"""Supplemental primitive assignment only, on a temporary metadata proxy. Keep the shared 8-point seam and compiler unchanged."""
from batch import *
import batch,copy
class Extra(Actual):
 def partition(self,strip):
  try:return super().partition(strip)
  except ValueError as ex:
   if not str(ex).startswith('unverified material '):raise
  base={'face','body','eyebrow','eyemouth','hair'}
  proxy=copy.copy(self);proxy.g=dict(self.g);proxy.m=dict(self.m)
  proxy.m['parts']=[dict(x)for x in self.m['parts']]
  proxy.g['materials']=[dict(x)for x in self.g['materials']]
  seen=set();extra=[]
  for i,(pr,p) in enumerate(zip(self.main,proxy.m['parts'],strict=True)):
   mat=proxy.g['materials'][pr['material']]
   assert mat['name']==p['name']
   tag=p['name'].rsplit('_',1)[-1].lower()
   if tag in base:
    if tag in seen:raise ValueError('duplicate primary role')
    seen.add(tag)
   else:
    if len(self.main)==1:raise ValueError('combined single material')
    if pr['attributes']!=self.main[0]['attributes'] or pr.get('targets') or pr.get('mode',4)!=4:raise ValueError('different vertex stream or morph')
    if not re.search(r'_(?:(?:body_|hair_)?alpha_?\d*|eyebrow_?0?2|eye\d*|eyelashes|eyeline|eyemouth02|hair_2|sunglass|frill|body_arms|body02|eyemouth_mouth_\d+|eyemouth / character_mouth)$',p['name'],re.I):
     raise ValueError('other extra material '+p['name'])
    vertices=np.unique(self.get(pr['indices']))
    if not len(vertices):raise ValueError('empty extra')
    v=self.score[vertices];assert np.isfinite(v).all()
    if v.min()>=.99999 and p['head']==p['triangles'] and not p['mixed'] and not p['body']:tag='eyebrow'
    elif v.max()<=.00001 and p['body']==p['triangles'] and not p['mixed'] and not p['head']:tag='body'
    else:raise ValueError('mixed supplementary material')
    if tag=='body' and re.search('eye|hair|sunglass',p['name'],re.I):raise ValueError('contradictory face material')
    extra.append({'index':i,'name':p['name'],'side':'body' if tag=='body' else 'head','faces':p['triangles']})
   mat['name']=p['name']='role_'+tag
  if not {'face','body','hair'}<=seen:raise ValueError('missing primary material')
  assert extra
  self.extra=extra
  return r.Input.partition(proxy,strip)
 def ring(self,debug=False):
  super().ring(debug)
  used={q for s in self.slots.values() for side in (0,1) for q in s[side]}
  for e in getattr(self,'extra',[]):
   i=e['index'];side=int(e['side']=='body')
   if len(self.parts[i][side])!=e['faces'] or len(self.parts[i][1-side]):raise ValueError('ambiguous assignment')
   if not used.isdisjoint(self.parts[i][side].ravel()):raise ValueError('extra touches seam')
batch.Actual=Extra
