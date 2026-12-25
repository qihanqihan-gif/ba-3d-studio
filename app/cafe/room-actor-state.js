// Shared read model for the list, a single instance and an exact actor lookup.
// Only the seat's sampled track describes an actor who is currently seated.
function furnitureDriver(id,item,sample,elapsed,roleMap){
  const row=item?.row;
  if(!row || !sample || (row.racingSeats && row.groupSeats))return {kind:'unknown'};
  const seats=row.racingSeats??row.groupSeats;
  const roles=seats?Object.keys(seats).filter(key=>seats[key]===id):[];
  if(seats?roles.length!==1:row.occupant!==id)return {kind:'unknown'};
  const role=seats?roles[0]:'occupant';
  let clipName=sample.segment?.clip??null,clipTimeSeconds=sample.segment?.local??null;
  if(seats){
    const tracks=sample.tracks?.filter(t=>t.actor===id && t.asset===role);
    if(tracks?.length!==1 || sample.occupants?.[role]!==id)return {kind:'unknown'};
    clipName=tracks[0].name??null;
    clipTimeSeconds=tracks[0].time??null;
  }
  return {kind:'furniture',itemId:row.id,itemAssetId:row.kind,role,
    roleLabel:roleMap?.[role]?.label??null,donor:sample.donor??null,
    clipName,clipTimeSeconds,timeSeconds:elapsed,localTimeSeconds:sample.localTime,
    durationSeconds:sample.duration,paused:Boolean(row.seatPaused)};
}

function freeDriver(row,playback){
  if(!playback)return {kind:'unknown'};
  const {waiting,walkKind,temporaryClipIndex}=playback;
  const kind=walkKind?'walk':waiting?'wait':row.motionSource===row.model?'own':'borrowed';
  const temporary=kind==='walk'||kind==='wait';
  // Waiting without an idle clip holds a pose. Do not label it with the saved clip.
  if(temporary && temporaryClipIndex==null)return {kind,clipName:null,paused:true};
  return {kind,...(walkKind?{walkKind}:{}),sourceId:temporary?row.model:row.motionSource,
    clipIndex:temporary?temporaryClipIndex:row.clipIndex,clipName:playback.clip||null,
    timeSeconds:playback.time,localTimeSeconds:playback.localTime,
    durationSeconds:playback.duration,paused:temporary?false:!row.playing};
}

export function readActors({cast,items,kinds,seatTime,seatRoles},onlyId){
  const samples=new Map();
  return cast.choices().flatMap(({id,name:displayName,seatId},index)=>{
    if(onlyId!==undefined && id!==onlyId)return [];
    const row=cast.row(id),seat=items.get(seatId),anchor=seat?.row??row;
    if(seat?.group&&!samples.has(seatId))samples.set(seatId,seat.group.inspect());
    const sample=samples.get(seatId);
    // Keep the original motion shape for existing integrations.
    const motion=sample?{itemId:seatId,source:sample.donor,segment:sample.segment,time:sample.localTime}:cast.playback(id);
    const driver=seatId==null?freeDriver(row,motion):
      furnitureDriver(id,seat,sample,seat?.group?seatTime(seat):null,seatRoles(kinds.get(seat?.row.kind)));
    return [{id,name:cast.actorName(id),model:row.model,ordinal:index+1,displayName,
      appearance:cast.actorAppearance(id),seatId,driver,anchor:seat?'item':'actor',
      x:anchor.x,y:anchor.y??0,z:anchor.z,pitch:anchor.pitch??0,yaw:anchor.yaw,roll:anchor.roll??0,
      scale:anchor.scale??1,sx:anchor.sx??1,sy:anchor.sy??1,sz:anchor.sz??1,personalScale:row.scale??1,motion}];
  });
}

const filters=['actorId','model','name','ordinal','head','body','appearance','seatId','role'];
function validFilter(key,value){
  if(key==='ordinal')return Number.isSafeInteger(value)&&value>0;
  if(key==='appearance')return value==='original'||value==='fitted';
  return filters.includes(key)&&typeof value==='string'&&value.trim().length>0;
}

export function resolveActor(actors,query,ready){
  const keys=Object.keys(query);
  if(!keys.length || keys.some(key=>!validFilter(key,query[key]))){
    throw Error('请提供有效的演员查询条件。');
  }
  const matches=[],uncertain=[];
  for(const actor of actors){
    const {id,name,model,ordinal,displayName,appearance,seatId,driver}=actor;
    const known={actorId:id,name,model,ordinal,seatId};
    if(Object.keys(known).some(k=>Object.hasOwn(query,k)&&query[k]!==known[k]))continue;
    if(query.role && driver.kind!=='unknown' && query.role!==driver.role)continue;
    if(query.appearance && appearance.state!=='unknown' && query.appearance!==appearance.state)continue;
    // Missing evidence cannot exclude a second match. Never promote the
    // remaining known candidate to a unique target in that case.
    let missing=driver.kind==='unknown'||appearance.state==='unknown';
    const mismatch=['head','body'].some(key=>{
      const wanted=query[key],part=appearance[key];
      if(!wanted || part?.id===wanted || part?.label===wanted)return false;
      if(!part?.label){missing=true;return false;}
      return true;
    });
    if(mismatch)continue;
    (missing?uncertain:matches).push({id,name,model,ordinal,displayName,appearance,seatId,driver});
  }
  const status=!ready?'busy':uncertain.length?'unknown':matches.length>1?'ambiguous':
    matches.length?'unique':query.actorId?'stale':'none';
  return {status,actorId:status==='unique'?matches[0].id:null,matches,uncertain};
}
