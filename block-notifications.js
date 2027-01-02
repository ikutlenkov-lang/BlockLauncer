(() => {
  'use strict';
  if (window.__BLOCK_NOTIFICATIONS_CENTER__) return;
  window.__BLOCK_NOTIFICATIONS_CENTER__ = true;

  const style = document.createElement('style');
  style.textContent = `
    .top-actions #pushBtn{display:none!important}
    #blockNotificationsButton{position:relative;display:inline-flex;align-items:center;justify-content:center;width:38px;height:38px;min-width:38px;padding:0;border:1px solid rgba(148,177,220,.2);border-radius:13px;background:rgba(26,43,68,.72);color:#edf4ff;font-size:19px;cursor:pointer}
    #blockNotificationsButton[hidden]{display:none!important}
    #blockNotificationsButton .bn-badge{position:absolute;right:-5px;top:-5px;min-width:17px;height:17px;padding:0 4px;border:2px solid #101a2b;border-radius:99px;background:#ff5268;color:#fff;font:700 10px/13px system-ui;text-align:center}
    #blockNotificationsOverlay{position:fixed;inset:0;z-index:100020;display:none;align-items:flex-start;justify-content:flex-end;padding:76px 18px 18px;background:rgba(3,8,17,.48);backdrop-filter:blur(7px);-webkit-backdrop-filter:blur(7px)}
    #blockNotificationsOverlay.open{display:flex}
    .bn-panel{width:min(440px,100%);max-height:min(720px,calc(100dvh - 96px));display:flex;flex-direction:column;overflow:hidden;border:1px solid rgba(150,183,230,.2);border-radius:22px;background:linear-gradient(160deg,#17243a,#0d1728 72%);color:#edf4ff;box-shadow:0 24px 80px rgba(0,0,0,.48)}
    .bn-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:18px 18px 12px}
    .bn-heading{font:750 19px/1.2 system-ui;letter-spacing:-.35px}.bn-subtitle{margin-top:4px;color:#93a8c7;font:12px system-ui}
    .bn-iconbtn{width:34px;height:34px;border:1px solid rgba(160,185,220,.17);border-radius:11px;background:rgba(255,255,255,.055);color:#dbe8ff;font-size:19px;cursor:pointer}
    .bn-toolbar{display:flex;align-items:center;gap:7px;padding:4px 16px 13px;border-bottom:1px solid rgba(160,185,220,.12)}
    .bn-filter{padding:7px 12px;border:1px solid transparent;border-radius:99px;background:transparent;color:#9eb1ce;font:600 12px system-ui;cursor:pointer}
    .bn-filter.active{border-color:rgba(111,163,255,.3);background:rgba(83,139,230,.16);color:#e7f0ff}
    .bn-spacer{flex:1}
    .bn-markall{border:0;background:transparent;color:#8db9ff;font:600 11px system-ui;cursor:pointer}
    .bn-list{overflow:auto;padding:8px 10px 12px;overscroll-behavior:contain}
    .bn-item{position:relative;display:flex;gap:11px;padding:12px 10px;margin:3px 0;border:1px solid transparent;border-radius:15px;background:rgba(255,255,255,.025)}
    .bn-item.unread{border-color:rgba(104,157,245,.17);background:rgba(82,133,216,.095)}
    .bn-item.unread:before{content:"";position:absolute;left:0;top:17px;width:3px;height:28px;border-radius:4px;background:#6ea8ff}
    .bn-typeicon{flex:0 0 36px;width:36px;height:36px;display:grid;place-items:center;border-radius:12px;background:rgba(112,157,225,.13);font-size:17px}
    .bn-main{min-width:0;flex:1;cursor:pointer}
    .bn-itemtitle{font:700 13px/1.35 system-ui;color:#f0f5ff}
    .bn-body{margin-top:4px;color:#b2c0d6;font:12px/1.45 system-ui;overflow-wrap:anywhere}
    .bn-time{margin-top:6px;color:#778daE;font:10px system-ui}
    .bn-actions{display:flex;flex-direction:column;gap:4px}
    .bn-action{width:27px;height:27px;border:0;border-radius:8px;background:transparent;color:#91a7c8;font-size:14px;cursor:pointer}
    .bn-action:hover{background:rgba(255,255,255,.08);color:#fff}
    .bn-empty{padding:48px 18px;text-align:center;color:#9aacc7;font:13px/1.6 system-ui}
    .bn-emptyicon{display:block;margin-bottom:10px;font-size:30px}
    .bn-loading{padding:28px;text-align:center;color:#9aacc7;font:12px system-ui}
    @media(max-width:600px){
      #blockNotificationsOverlay{padding:0;align-items:stretch;justify-content:stretch;background:rgba(3,8,17,.62)}
      .bn-panel{width:100%;height:100dvh;max-height:100dvh;border-radius:0;border:0;padding-top:env(safe-area-inset-top)}
      .bn-head{padding:18px 16px 12px}
      .bn-list{padding-bottom:calc(16px + env(safe-area-inset-bottom))}
    }
    @media(prefers-reduced-motion:no-preference){.bn-panel{animation:bn-enter .18s ease-out}@keyframes bn-enter{from{opacity:.7;transform:translateY(-7px) scale(.99)}to{opacity:1;transform:none}}}
  `;
  document.head.appendChild(style);

  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const icons = {direct_message:'💬',group_message:'👥',game_invite:'🎮',incoming_call:'📞',blovita:'🛍️',system:'✨'};
  const labels = {direct_message:'Сообщения',group_message:'Группы',game_invite:'Игры',incoming_call:'Звонки',blovita:'BloVita',system:'BLOCK'};
  let client = null, userId = null, channel = null, rows = [], filter = 'all', loading = false;
  let overlay, list, badge, button, count = 0;
  let realtimeRefreshTimer = 0, refreshVersion = 0;

  function scheduleRealtimeRefresh(){
    if (realtimeRefreshTimer) clearTimeout(realtimeRefreshTimer);
    realtimeRefreshTimer = setTimeout(() => {
      realtimeRefreshTimer = 0;
      void refresh();
    }, 180);
  }

  function mountUi(){
    if (document.getElementById('blockNotificationsButton')) return;
    const oldButton = document.getElementById('pushBtn');
    const actions = oldButton?.parentElement || document.querySelector('.top-actions');
    if (!actions) return;
    button = document.createElement('button');
    button.id = 'blockNotificationsButton';
    button.type = 'button';
    button.title = 'Центр уведомлений';
    button.setAttribute('aria-label','Открыть центр уведомлений');
    button.innerHTML = '<span aria-hidden="true">🔔</span><span class="bn-badge" hidden></span>';
    button.hidden = true;
    badge = button.querySelector('.bn-badge');
    actions.insertBefore(button, oldButton || actions.firstChild);
    button.addEventListener('click', openPanel);

    overlay = document.createElement('div');
    overlay.id = 'blockNotificationsOverlay';
    overlay.innerHTML = `
      <section class="bn-panel" role="dialog" aria-modal="true" aria-labelledby="bnHeading">
        <header class="bn-head">
          <div><div class="bn-heading" id="bnHeading">Уведомления</div><div class="bn-subtitle" id="bnSubtitle">Все события BLOCK в одном месте</div></div>
          <button class="bn-iconbtn" type="button" data-bn-close aria-label="Закрыть">×</button>
        </header>
        <div class="bn-toolbar">
          <button class="bn-filter active" type="button" data-bn-filter="all">Все</button>
          <button class="bn-filter" type="button" data-bn-filter="unread">Непрочитанные</button>
          <span class="bn-spacer"></span>
          <button class="bn-markall" type="button" data-bn-markall>Прочитать все</button>
        </div>
        <div class="bn-list" id="bnList" aria-live="polite"><div class="bn-loading">Загружаем уведомления…</div></div>
      </section>`;
    document.body.appendChild(overlay);
    list = overlay.querySelector('#bnList');
    overlay.addEventListener('click', event => {
      if (event.target === overlay || event.target.closest('[data-bn-close]')) closePanel();
      const filterButton = event.target.closest('[data-bn-filter]');
      if (filterButton) { filter = filterButton.dataset.bnFilter; render(); }
      if (event.target.closest('[data-bn-markall]')) markAllRead();
      const action = event.target.closest('[data-bn-action]');
      if (action) { event.stopPropagation(); handleAction(action.dataset.bnAction, action.dataset.id); }
      const item = event.target.closest('[data-bn-item]');
      if (item && !action) openNotification(item.dataset.id);
    });
    document.addEventListener('keydown', event => { if (event.key === 'Escape' && overlay.classList.contains('open')) closePanel(); });
  }

  function openPanel(){ if (!userId || !overlay) return; overlay.classList.add('open'); refresh(); }
  function closePanel(){ overlay?.classList.remove('open'); }
  function formatTime(value){
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return '';
    const now = new Date();
    const sameDay = date.toDateString() === now.toDateString();
    return (sameDay ? 'Сегодня, ' : date.toLocaleDateString('ru-RU',{day:'numeric',month:'short'}) + ', ') + date.toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});
  }
  function render(){
    if (!list || !overlay?.classList.contains('open')) return;
    overlay.querySelectorAll('[data-bn-filter]').forEach(el => el.classList.toggle('active',el.dataset.bnFilter===filter));
    const visible = filter==='unread' ? rows.filter(row=>!row.read_at) : rows;
    overlay.querySelector('#bnSubtitle').textContent = count ? count + ' непрочитанных' : 'Вы всё посмотрели';
    if (loading) { list.innerHTML='<div class="bn-loading">Обновляем…</div>'; return; }
    if (!visible.length) {
      list.innerHTML='<div class="bn-empty"><span class="bn-emptyicon">🔕</span>'+(filter==='unread'?'Непрочитанных уведомлений нет.':'Пока здесь тихо. Новые события появятся здесь.')+'</div>';
      return;
    }
    list.innerHTML = visible.map(row => `
      <article class="bn-item ${row.read_at?'':'unread'}" data-bn-item data-id="${escapeHtml(row.id)}">
        <div class="bn-typeicon">${icons[row.type]||'🔔'}</div>
        <div class="bn-main">
          <div class="bn-itemtitle">${escapeHtml(row.title)}</div>
          <div class="bn-body">${escapeHtml(row.body)}</div>
          <div class="bn-time">${escapeHtml(labels[row.type]||'BLOCK')} · ${escapeHtml(formatTime(row.created_at))}</div>
        </div>
        <div class="bn-actions">
          ${row.read_at?'':'<button class="bn-action" type="button" data-bn-action="read" data-id="'+escapeHtml(row.id)+'" title="Отметить прочитанным" aria-label="Отметить прочитанным">✓</button>'}
          <button class="bn-action" type="button" data-bn-action="delete" data-id="${escapeHtml(row.id)}" title="Удалить" aria-label="Удалить">×</button>
        </div>
      </article>`).join('');
  }
  async function refresh(){
    if (!client || !userId) return;
    const requestVersion = ++refreshVersion;
    const requestClient = client;
    const requestUserId = userId;
    loading = true; render();
    try {
      const panelOpen = !!overlay?.classList.contains('open');
      const [itemsResult, countResult] = await Promise.all([
        panelOpen
          ? requestClient.from('block_notifications').select('id,type,title,body,url,metadata,read_at,created_at').eq('user_id',requestUserId).order('created_at',{ascending:false}).limit(60)
          : Promise.resolve({data:null,error:null}),
        requestClient.from('block_notifications').select('id',{count:'exact',head:true}).eq('user_id',requestUserId).is('read_at',null)
      ]);
      if (requestVersion !== refreshVersion || requestUserId !== userId) return;
      if (itemsResult?.error) {
        loading = false;
        if (panelOpen && list) list.innerHTML='<div class="bn-empty"><span class="bn-emptyicon">⚠️</span>Не удалось загрузить уведомления.<br>Проверь подключение и попробуй ещё раз.</div>';
        console.warn('[BLOCK notifications]',itemsResult.error);
        return;
      }
      if (panelOpen) rows = itemsResult.data || [];
      if (!countResult.error) count = countResult.count || 0;
      else if (panelOpen) count = rows.filter(row=>!row.read_at).length;
      loading = false;
      updateBadge();
      if (panelOpen) render();
    } catch (error) {
      if (requestVersion !== refreshVersion || requestUserId !== userId) return;
      loading = false;
      list.innerHTML='<div class="bn-empty"><span class="bn-emptyicon">⚠️</span>Нет соединения. Попробуем обновить при следующем событии.</div>';
      console.warn('[BLOCK notifications network]',error);
    }
  }
  function updateBadge(){
    if (!badge) return;
    badge.hidden = count < 1;
    badge.textContent = count > 99 ? '99+' : String(count);
    button?.setAttribute('aria-label',count ? 'Уведомления, непрочитанных: '+count : 'Уведомления');
  }
  async function handleAction(action,id){
    if (!client || !userId || !id) return;
    if (action==='read') {
      const {error}=await client.from('block_notifications').update({read_at:new Date().toISOString()}).eq('id',id).eq('user_id',userId);
      if (error) console.warn('[BLOCK notification read]',error);
    } else if (action==='delete') {
      const {error}=await client.from('block_notifications').delete().eq('id',id).eq('user_id',userId);
      if (error) console.warn('[BLOCK notification delete]',error);
    }
    await refresh();
  }
  async function markAllRead(){
    if (!client || !userId || count===0) return;
    const {error}=await client.from('block_notifications').update({read_at:new Date().toISOString()}).eq('user_id',userId).is('read_at',null);
    if (error) { console.warn('[BLOCK notifications mark all]',error); return; }
    await refresh();
  }
  async function openNotification(id){
    const row=rows.find(item=>String(item.id)===String(id));
    if (!row) return;
    if (!row.read_at) await handleAction('read',id);
    closePanel();
    const target=String(row.url||'./');
    if (target!=='./') {
      try { const url=new URL(target,location.href); if(url.origin===location.origin) location.assign(url.href); } catch {}
    }
  }
  function stopUser(){
    refreshVersion++;
    loading = false;
    if (realtimeRefreshTimer) clearTimeout(realtimeRefreshTimer);
    realtimeRefreshTimer=0;
    if (channel && client) client.removeChannel(channel);
    channel=null; userId=null; rows=[]; count=0;
    if (button) button.hidden=true;
    updateBadge();
    if (overlay) overlay.classList.remove('open');
  }
  async function startUser(id){
    if (!id || !client) { stopUser(); return; }
    if (String(id)===String(userId) && channel) { if (button) button.hidden=false; return; }
    stopUser(); userId=String(id); button.hidden=false;
    channel=client.channel('block-notifications-'+userId)
      .on('postgres_changes',{event:'*',schema:'public',table:'block_notifications',filter:'user_id=eq.'+userId},scheduleRealtimeRefresh)
      .subscribe(status=>{ if(status==='CHANNEL_ERROR'||status==='TIMED_OUT') console.warn('[BLOCK notifications realtime]',status); });
    await refresh();
  }
  function connect(){
    client=window.BLOCK_SUPABASE_CLIENT;
    if (!client || !client.auth) return false;
    mountUi();
    client.auth.onAuthStateChange((event,session)=>{
      if (session?.user?.id) void startUser(session.user.id);
      else if (event==='SIGNED_OUT' || event==='INITIAL_SESSION') stopUser();
    });
    client.auth.getSession().then(({data,error})=>{
      if (!error && data?.session?.user?.id) void startUser(data.session.user.id);
      else stopUser();
    }).catch(error=>console.warn('[BLOCK notifications session]',error));
    return true;
  }
  mountUi();
  if (!connect()) {
    let attempts=0;
    const maxAttempts=16;
    let delay=250;
    const scheduleConnectRetry=()=>{
      const timer=setTimeout(()=>{
        attempts++;
        if (connect() || attempts>=maxAttempts) return;
        delay=Math.min(delay*2,2000);
        scheduleConnectRetry();
      },delay);
    };
    scheduleConnectRetry();
  }
})();