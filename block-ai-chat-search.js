(function(){
 'use strict';
 if(window.BlockAIChatSearch)return;
 const normalize=s=>String(s||'').toLowerCase().replace(/ё/g,'е').replace(/[^\p{L}\p{N}_]+/gu,' ').replace(/\s+/g,' ').trim();
 const stop=new Set('кто мне меня мой моя мои мое последний последняя последнее последнюю последнего было быть есть это вот пожалуйста найди найти поищи покажи скажи сообщение сообщения сообщением чат чате чаты переписка переписку диалог диалоге друг друга друзья писал писала написал написала отправил отправила отправлял отправляла'.split(' '));
 const tokens=s=>normalize(s).split(' ').filter(x=>x.length>2&&!stop.has(x));
 function detect(value){
  const q=String(value||'').trim();
  if(!/(?:чат|сообщен|переписк|диалог|писал|писала|написал|написала|отправил|отправлял|кто мне писал|кто написал)/i.test(q))return null;
  const quoted=q.match(/["«]([^"»]{2,100})["»]/);
  const rawUsername=(q.match(/(?:от|с|у|пользовател[яе]|друг[а-яё]*\s+по имени)\s+([a-z0-9_]{3,24})/i)||q.match(/(?:чат|переписк|диалог)\s+(?:с|от)\s+([a-z0-9_]{3,24})/i)||[])[1]||'';
  const username=/^(?:друг|друга|друзья|какого|какой|кого|него|меня|тебя)$/i.test(rawUsername)?'':rawUsername;
  const lastIncoming=/(?:кто.{0,45}(?:последн|недавно).{0,35}(?:писал|написал)|кто мне (?:писал|написал)|последн.{0,45}сообщен.{0,35}от|сообщен.{0,35}от\s+(?:друг|пользоват))/i.test(q);
  const lastOutgoing=/(?:последн.{0,30}(?:сообщен|писал|отправил).{0,25}(?:я|мной)|что я.{0,30}(?:писал|отправил)|мое последнее сообщение)/i.test(q);
  const searchText=!!quoted||/(?:найди|поищи|отыщи|поиск|содержит|с фразой|со словом)/i.test(q);
  const history=/(?:покажи|найди|посмотри).{0,30}(?:всю перепис|историю перепис|историю чата|сообщения за)|(?:вся переписка|история чата)/i.test(q);
  const group=/(?:групп[а-яё]*|общ[а-яё]* чат)/i.test(q);
  return {username,lastIncoming,lastOutgoing,searchText,history,group,quoted:quoted?.[1]||'',query:q};
 }
 const escLike=s=>String(s).replace(/[\\%_]/g,'\\$&');
 const stamp=s=>{const d=new Date(s);return Number.isNaN(d.getTime())?'дата неизвестна':d.toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'})};
 async function search(question,intent){
  const client=window.BLOCK_SUPABASE_CLIENT;
  if(!client)throw new Error('Подключение к BLOCK ещё не готово. Перезагрузи приложение.');
  const {data:authData,error:authError}=await client.auth.getUser();
  if(authError)throw authError;
  const user=authData?.user;
  if(!user)throw new Error('Сначала войди в аккаунт BLOCK.');
  const uid=user.id;
  let friend=null;
  if(intent.username){
   const {data,error}=await client.from('profiles').select('id,username').ilike('username','%'+escLike(intent.username)+'%').limit(6);
   if(error)throw error;
   const found=data||[];
   if(found.length>1)return 'Нашёл несколько похожих пользователей: '+found.map(x=>'@'+x.username).join(', ')+'. Уточни точный логин.';
   if(!found.length)return 'Не нашёл пользователя «'+intent.username+'» в BLOCK. Проверь его логин.';
   friend=found[0];
  }
  let direct=[];
  const searchTerms=()=>{const source=intent.quoted||String(question||'').replace(/@?[a-z0-9_]{3,24}/gi,' ').replace(/(?:найди|найти|поищи|отыщи|поиск|сообщение|сообщения|в чатах?|в переписке|содержит|фраз[аыуе]|со словом)/gi,' ');return tokens(source).slice(0,3)};
  const cols='id,sender_id,receiver_id,content,attachment_name,created_at';
  const fetchDirect=async(kind)=>{
   let q=client.from('messages').select(cols);
   if(friend){
    if(intent.lastIncoming)q=q.eq('sender_id',friend.id).eq('receiver_id',uid);
    else if(intent.lastOutgoing)q=q.eq('sender_id',uid).eq('receiver_id',friend.id);
    else q=q.or('and(sender_id.eq.'+uid+',receiver_id.eq.'+friend.id+'),and(sender_id.eq.'+friend.id+',receiver_id.eq.'+uid+')');
   }else if(kind==='incoming')q=q.eq('receiver_id',uid).neq('sender_id',uid);
   else if(kind==='outgoing')q=q.eq('sender_id',uid).neq('receiver_id',uid);
   else q=q.or('sender_id.eq.'+uid+',receiver_id.eq.'+uid);
   if(intent.searchText){
    const terms=searchTerms();
    if(intent.quoted)q=q.ilike('content','%'+escLike(intent.quoted)+'%');
    else if(terms.length)q=q.ilike('content','%'+escLike(terms[0])+'%');
   }
   const {data,error}=await q.order('created_at',{ascending:false}).limit(intent.searchText?80:35);
   if(error)throw error;
   return data||[];
  };
  const [directA,directB]=friend?await Promise.all([fetchDirect('incoming'),intent.history?fetchDirect('outgoing'):Promise.resolve([])]):await Promise.all([
   fetchDirect(intent.lastIncoming?'incoming':intent.lastOutgoing?'outgoing':'all'),
   (!intent.lastIncoming&&!intent.lastOutgoing&&!intent.searchText)?Promise.resolve([]):Promise.resolve([])
  ]);
  direct=[...new Map([...directA,...directB].map(m=>[String(m.id),m])).values()];
  let groups=[],groupMessages=[];
  if(!friend){
   const {data:gData,error:gError}=await client.rpc('block_my_groups');
   if(!gError&&Array.isArray(gData))groups=gData;
   if(groups.length){
    let gq=client.from('block_group_messages').select('id,group_id,sender_id,content,created_at');
    if(intent.lastIncoming)gq=gq.neq('sender_id',uid);
    if(intent.lastOutgoing)gq=gq.eq('sender_id',uid);
    if(intent.searchText){
     const terms=tokens(intent.quoted||question).slice(0,3);
     if(intent.quoted)gq=gq.ilike('content','%'+escLike(intent.quoted)+'%');
     else if(terms.length)gq=gq.ilike('content','%'+escLike(terms[0])+'%');
    }
    const groupIds=groups.map(g=>g.group_id).filter(Boolean);
    if(groupIds.length){
     const {data,error}=await gq.in('group_id',groupIds).order('created_at',{ascending:false}).limit(intent.searchText?80:35);
     if(!error)groupMessages=data||[];
    }
   }
  }
  const groupMap=new Map(groups.map(g=>[String(g.group_id),g.group_name||'Группа']));
  const combined=[...direct.map(m=>({...m,_kind:'Личный чат'})),...groupMessages.map(m=>({...m,_kind:'Группа',_group:groupMap.get(String(m.group_id))||'Группа'}))];
  let results=combined;
  if(intent.searchText){
   const wanted=tokens(intent.quoted||question);
   if(wanted.length)results=results.filter(m=>wanted.every(t=>normalize(m.content).includes(t)));
  }
  if(friend)results=results.filter(m=>String(m.sender_id)===uid||String(m.receiver_id)===uid);
  results.sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
  const limited=results.slice(0,intent.history||intent.searchText?12:1);
  if(!limited.length){
   if(intent.searchText)return 'По твоим доступным перепискам ничего не нашёл. Попробуй другое слово или более короткую фразу.';
   return friend?'В переписке с @'+friend.username+' пока нет сообщений.':'В доступных чатах пока нет подходящих сообщений.';
  }
  const ids=[...new Set(limited.map(m=>m.sender_id).filter(Boolean))];
  const {data:profiles}=await client.from('profiles').select('id,username').in('id',ids);
  const names=new Map((profiles||[]).map(p=>[String(p.id),p.username]));
  const format=m=>{
   const mine=String(m.sender_id)===uid;
   const who=mine?'Ты':'@'+(names.get(String(m.sender_id))||'пользователь');
   const where=m._kind==='Группа'?' · '+m._group:friend?' · личный чат':'';
   const body=String(m.content||'').trim()||('Вложение: '+(m.attachment_name||'файл'));
   return '• '+stamp(m.created_at)+' · '+who+where+'\n  '+body.slice(0,420)+(body.length>420?'…':'');
  };
  if(intent.searchText)return 'Нашёл '+results.length+' совпадений'+(friend?' в переписке с @'+friend.username:'')+':\n\n'+limited.map(format).join('\n\n');
  if(intent.history)return 'Последние сообщения'+(friend?' в переписке с @'+friend.username:'')+':\n\n'+limited.map(format).join('\n\n');
  if(intent.lastIncoming)return 'Последнее входящее сообщение'+(friend?' от @'+friend.username:'')+':\n\n'+format(limited[0]);
  if(intent.lastOutgoing)return 'Последнее отправленное тобой сообщение'+(friend?' в чате с @'+friend.username:'')+':\n\n'+format(limited[0]);
  return 'Последнее сообщение в доступных чатах:\n\n'+format(limited[0]);
 }
 window.BlockAIChatSearch={detect,search};
})();