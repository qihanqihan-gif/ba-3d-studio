"""Source clip sampler from 071, vectorized in time."""
import numpy as np
from rig46 import matrix

norm=lambda x:np.linalg.norm(x,axis=-1)
def sample(s,c,sm,t):
 q=c['target']['path']=='rotation'
 x=s.get(sm['input']).ravel().astype(float);y=s.get(sm['output']).astype(float)
 assert np.all(np.diff(x)>0)
 mode=sm.get('interpolation','LINEAR')
 if len(x)==1:return np.broadcast_to(y[int(mode=='CUBICSPLINE')],(len(t),y.shape[1]))
 i=np.searchsorted(x,np.clip(t,x[0],x[-1]),side='right')-1
 if mode=='STEP':return y[i]
 i=i.clip(0,len(x)-2)
 h=(x[i+1]-x[i])[:,None];u=(((t-x[i])[:,None])/h).clip(0,1)
 if mode=='CUBICSPLINE':
  v=(2*u**3-3*u**2+1)*y[3*i+1]+(-2*u**3+3*u**2)*y[3*i+4]+h*((u**3-2*u**2+u)*y[3*i+2]+(u**3-u**2)*y[3*i+3])
 else:
  assert mode=='LINEAR'
  p,b=y[i],y[i+1]
  if not q:return p+(b-p)*u
  dot=(p*b).sum(1,keepdims=True);b=np.where(dot<0,-b,b);angle=np.arccos(abs(dot).clip(0,1))
  v=np.where(angle>1e-6,(np.sin((1-u)*angle)*p+np.sin(u*angle)*b)/np.maximum(np.sin(angle),1e-12),p+(b-p)*u)
 return v/norm(v)[:,None] if q else v
def worlds(s,take,t):
 cache={};tracks={}
 for c in take['channels']:
  target=c['target'];key=target['node'],target['path']
  assert key not in tracks
  tracks[key]=c
 def get(n):
  if n in cache:return cache[n]
  obj=s.ns[n]
  def v(k,defval):
   c=tracks.get((n,k))
   if c:return sample(s,c,take['samplers'][c['sampler']],t)
   return np.broadcast_to(obj.get(k,defval),(len(t),len(defval)))
  if 'matrix' in obj:
   assert not any(i==n for i,_ in tracks)
   m=np.broadcast_to(matrix(obj),(len(t),4,4))
  else:
   q=v('rotation',[0,0,0,1]);x,y,z,w=(q/norm(q)[:,None]).T
   m=np.zeros((len(t),4,4))
   m[:,:3,:3]=np.array([[1-2*(y*y+z*z),2*(x*y-z*w),2*(x*z+y*w)],[2*(x*y+z*w),1-2*(x*x+z*z),2*(y*z-x*w)],[2*(x*z-y*w),2*(y*z+x*w),1-2*(x*x+y*y)]]).transpose(2,0,1)*v('scale',[1]*3)[:,None]
   m[:,:3,3]=v('translation',[0]*3);m[:,3,3]=1
  if n in s.parents:m=get(s.parents[n])@m
  cache[n]=m;return m
 return get
