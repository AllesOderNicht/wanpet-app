(() => {
  "use strict";
  const $=id=>document.getElementById(id);
  const {esc,icon,dock,btn}=window.UI;
  const groups={
    '小屋与照料':['home','care','profile','journal','weather'],
    '聊天与记忆':['chat','create','memories','deletechat'],
    '旅途与信箱':['bag','trip','reward','collection','detail'],
    '图片与系统弹窗':['viewer','permission'],
    '启动与账号':['launch','login','register','restore','readerror','settings','account','password','logout'],
    '按钮与动效':['controls']
  };
  const descriptions={home:'健康、活力和饱腹值在左上角。点气泡进入对应聊天，底栏随时打开照料、相册和行囊。',care:'照料用品与软垫可直接操作。用上方返回键收起抽屉，底部可切换相册和行囊。',profile:'从照料查看宠物资料，或在聊天里继续认识它。',journal:'查看近况、主动表达与已发生的生活记录。',weather:'同步城市需要定位授权；系统返回后更新天气和授权状态。',bag:'每种物品选一份，最多两种。缺货和待确认时无法出发。',trip:'旅行到时后核对状态，收到归来确认再领取礼物。',reward:'查看本次带回的东西，可前往旅行信箱。',collection:'切换明信片与纪念品，点开对应详情。',detail:'从信箱进入详情；返回时回到来源。',chat:'使用输入框、附件、语音和更多菜单。长按一条消息可查看删除确认。',create:'在聊天中描述想画的画面，确认提议后开始绘制。',memories:'查看已记住的事情，纠正或忘记会回填聊天草稿。',viewer:'查看、缩放并保存原图。保存结果显示在当前画面。',permission:'原型本地演示系统授权、取消和回流。',deletechat:'展示原生删除确认、操作范围和取消路径。',launch:'保留已有小猫队列。可用画板目录直接检查动画和静帧。',login:'输入邮箱和密码，字段有效后可以进入小屋。',register:'填写注册信息，字段有效后可创建演示会话。',restore:'恢复上次连接或重新登录。',readerror:'存档暂不可用时，原地重新读取。',settings:'查看主人账号、城市天气与减少动态设置。',account:'进入改密或退出确认。',password:'校验当前密码与新密码，完成后返回登录。',logout:'确认后结束演示会话并清空未出发的行囊选择。',controls:'触摸、键盘焦点与异步状态可分别检查。'};
  const homeCases=[['home','窗边小屋',{bubble:true}],['home-quiet','小屋 · 安静陪伴',{}],['home-away','小屋 · 宠物旅行中',{jTrip:'travel'}],['home-ready','小屋 · 归来待领取',{jTrip:'ready'}],['home-offline','小屋 · 离线',{jOffline:true}],['home-pending','小屋 · 待确认操作',{jPending:true}],['home-art-loading','小屋 · 动作更新中',{homeArt:'loading'}],['home-art-fail','小屋 · 动作更新失败',{homeArt:'failed'}]].map(([id,title,state])=>({id,page:'home',title,state}));
  const noticeCases=[
    ['settings-offline','暂时离线',{jOffline:true}],
    ['settings-pending','交易操作待确认',{jPending:true}],
    ['settings-pet-pending','照顾操作待确认',{jPetPending:true}],
    ['settings-invalid','待确认记录无法读取',{jInvalid:true}]
  ].map(([id,title,state])=>({id,page:'settings',title:'连接与存档 · '+title,state}));
  const controlCases=['按钮与触摸反馈','按钮 · 减少动态'].map((title,i)=>({id:i?'controls-reduced':'controls',page:'controls',title,state:i?{reduced:true}:{}}));
  function home(s){
    const warn=s.jOffline?'暂时离线':s.jPending?'有一项操作待确认':'';
    const away=['travel','checking'].includes(s.jTrip);
    return '<div class="home-room '+(away?'away':'')+'"><div class="room-back"></div><div class="vitals" aria-label="宠物体征">'+[['健康',82,'#679b8b'],['活力',77,'#d99871'],['饱腹度',64,'#7aa9bf']].map(([key,num,fill])=>'<div><b>'+key+'</b><i><span style="width:'+num+'%;background:'+fill+'"></span></i><em>'+num+'%</em></div>').join('')+'</div><button class="room-settings" data-act="go:settings" aria-label="设置">'+icon('settings',23)+'</button>'+
    (!away?'<button data-act="observe-cat" class="pet-zone" aria-label="观察小丸"></button>':'')+
    (s.bubble&&!away?'<div class="pet-talk"><button data-act="open-thought">窗边有青草香。</button><button data-act="dismiss-thought" aria-label="收起宠物气泡" class="bubble-close">'+icon('close',13)+'</button></div>':'')+
    (warn?'<button class="home-notice" data-act="go:settings">'+icon('warning',15)+warn+' · 查看'+icon('chevron',13)+'</button>':s.homeArt?'<div class="home-notice" role="status">'+(s.homeArt==='loading'?'正在更新动作…':'新动作画面暂未更新，仍在这里陪你')+'</div>':'')+
    dock('')+(s.jTrip==='ready'?'<i class="home-ready-dot" aria-label="有归来礼物"></i>':'')+'</div>';
  }
  function controls(s){
    const sample=(label,content)=>'<div class="spec-row"><span>'+label+'</span>'+content+'</div>';
    return window.UI.page('按钮交互', '<div class="control-sheet"><h2>触摸反馈</h2>'+sample('可用',btn('添满清水','sample-fill'))+sample('按住',btn('添满清水','sample-fill','held'))+sample('键盘焦点',btn('继续','sample-fill','focused'))+sample('选中','<button class="btn selected" data-act="sample-check" aria-pressed="'+!!s.specCheck+'">'+icon(s.specCheck?'check':'bag',17)+(s.specCheck?'已装进行囊':'装进行囊')+'</button>')+sample('提交中',btn('正在打开…','sample-fill','primary','disabled aria-busy="true"'))+sample('用完',btn('旅行食物已用完','sample-fill','primary','disabled'))+sample('危险操作',btn('退出登录','go:logout','danger'))+sample('减少动态','<button class="btn secondary" data-act="spec-motion">'+(s.reduced?'已开启':'已关闭')+'</button>')+'</div>','go:home');
  }
  const cases=[...homeCases,...(window.journeyCases||[]),...(window.chatCases||[]),...(window.accountCases||[]),...noticeCases,...controlCases];
  const views={home,controls,...window.JourneyViews,...window.ChatViews,...window.AccountViews};
  const langGroups=Object.entries(groups);
  let tripTimer;
  let current='home',s={},stack=[],board=cases[0],manual=false,sideGroup=langGroups[0][0],serial=0,toastTimer,launchTimer,interactionCleanup=0;
  const exportMode=new URLSearchParams(location.search).has('export');
  const captureMode=exportMode||new URLSearchParams(location.search).has('capture');
  const size=()=>Number($('size').value);
  let story=0,previousPage='';
  let sysReduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.body.classList.toggle('exporting',exportMode);
  const skin=document.createElement('style');
  skin.textContent=[window.AccountCSS,window.JourneyCSS,window.ChatCSS].filter(Boolean).join('\n');document.head.append(skin);
  $('brandmark').innerHTML=icon('care',22);
  $('systembar').innerHTML='<span>9:41</span><svg width="62" height="14" viewBox="0 0 62 14" fill="currentColor" aria-hidden="true"><path d="M1 9h3v4H1zm5-3h3v7H6zm5-2h3v9h-3zm5-3h3v12h-3zM24 5q7-7 14 0l-1.6 1.6q-5.4-5.3-10.8 0zM27 8q4-4.6 8 0l-1.7 1.7q-2.3-2.4-4.6 0zm3 3 1.3 1.4L33 11z"/><rect x="43" y="3" width="16" height="9" rx="2" fill="none" stroke="currentColor"/><rect x="45" y="5" width="12" height="5" rx="1"/><rect x="60" y="5" width="1.4" height="5" rx=".5"/></svg>';
  function fit(){
    const mobile=innerWidth<=640&&!exportMode;
    const w=mobile?innerWidth:size(), h=mobile?innerHeight:Math.round(w*844/390);
    const stage=document.querySelector('.stage'),scale=mobile||exportMode?1:Math.min((stage.clientWidth-42)/w,(stage.clientHeight-42)/h,1.05);
    const frame=$('phone');frame.style.width=w+'px';frame.style.height=h+'px';frame.style.transform='scale('+scale+')';
    $('scaler').style.width=w*scale+'px';$('scaler').style.height=h*scale+'px';
  }
  const groupOf=page=>langGroups.find(([,ps])=>ps.includes(page))?.[0]||'';
  function matching(key){
    const ranked=cases.filter(c=>c.page===key&&Object.entries(c.state).every(([k,v])=>JSON.stringify(v)===JSON.stringify(s[k]))).sort((a,b)=>Object.keys(b.state).length-Object.keys(a.state).length);
    return ranked[0]||cases.find(c=>c.page===key);
  }
  function catalog(){
    const q=$('search').value.toLowerCase().trim();
    $('catalog').innerHTML=langGroups.map(([group,pages])=>{
      const list=cases.filter(c=>pages.includes(c.page)&&(!q||[c.id,c.title,c.page,group].join(' ').toLowerCase().includes(q)));
      if(!list.length)return '';
      return '<details '+(group===sideGroup||q?'open':'')+'><summary>'+group+'<small>'+list.length+'</small></summary>'+list.map(c=>'<button class="catalog-button" aria-current="'+(c.id===board.id)+'" data-case="'+c.id+'">'+esc(c.title)+'</button>').join('')+'</details>';
    }).join('')||'<p>没有匹配的画板</p>';
  }
  function inspect(){
    if(!board)return;
    $('boardpos').textContent=groupOf(current)+'  /  '+String(cases.indexOf(board)+1).padStart(3,'0')+' · '+cases.length;
    $('boardtitle').textContent=board.title;
    $('boarddesc').textContent=descriptions[current]||'';
    $('launchPreview').hidden=current!=='launch';
    $('svgfile').href='boards/'+board.id+'.svg';$('pngfile').href='boards/'+board.id+'.png';
    $('longfiles').innerHTML=(window.longBoards||[]).includes(board.id)?'<a href="boards/'+board.id+'-long.svg">全长 SVG ↗</a><a href="boards/'+board.id+'-long.png">全长 PNG ↗</a>':'';
    $('siblings').innerHTML=cases.filter(c=>c.page===current).map(c=>'<button data-case="'+c.id+'" class="sibling '+(c.id===board.id?'siblingsel':'')+'">'+esc(c.title)+'</button>').join('');
    $('motion').checked=!!s.reduced;catalog();
  }
  function render(resetScroll=false){
    const surf=$('surface'), old=resetScroll?[]:Array.from(surf.querySelectorAll('.scroll,.ch-log,.ac-scroll')).map(n=>n.scrollTop);
    $('phone').dataset.page=current;
    $('phone').classList.toggle('reduced',!!s.reduced||sysReduced);
    surf.innerHTML=views[current](s);
    const front=surf.querySelector('.ch-menu,.ch-overlay');
    if(front){
      for(const sibling of front.parentElement.children){
        if(sibling!==front&&!sibling.classList.contains('ch-scrim'))sibling.inert=true;
      }
      const dialog=front.querySelector('[role="dialog"],[role="alertdialog"]');
      if(dialog)dialog.setAttribute('aria-modal','true');
    }
    if(current==='settings'){
      const area=surf.querySelector('.scroll');
      const lines=[];
      if(s.jOffline)lines.push('暂时离线，回忆仍在这里。'+btn('重新连接','resolve-network','secondary'));
      if(s.jPetPending)lines.push('有一条照顾操作还没确认。'+btn('核对宠物操作','resolve-pet','secondary',s.jOffline?'disabled':''));
      if(s.jPending)lines.push('有一个操作尚待确认，核对后再继续。'+btn('核对并重试','resolve-write','secondary',s.jOffline?'disabled':''));
      if(s.jInvalid)lines.push('待确认记录损坏，请保留文件以便检查。');
      if(lines.length)area.insertAdjacentHTML('afterbegin',lines.map(l=>'<div class="connection-note" role="status">'+l+'</div>').join(''));
    }
    surf.querySelectorAll('.scroll,.ch-log,.ac-scroll').forEach((n,i)=>{if(old[i])n.scrollTop=old[i]});
    if(manual){board=matching(current)||board;sideGroup=groupOf(current)}
    inspect();fit();clearTimeout(tripTimer);
    if(current==='trip'&&s.jTrip==='travel'&&s.jTravelUntil&&!s.jRefresh){
      const seconds=Math.max(0,Math.ceil((s.jTravelUntil-Date.now())/1000));
      const copy=surf.querySelector('.j-triptext p');
      if(copy&&seconds>0)copy.textContent='约 '+seconds+' 秒后归来';
      tripTimer=setTimeout(()=>{if(current!=='trip'||s.jTrip!=='travel')return;if(Date.now()>=s.jTravelUntil)s.jTrip='checking';render()},Math.min(1000,Math.max(25,s.jTravelUntil-Date.now())));
    }
  }
  function syncHash(method='replaceState'){
    if(captureMode)return;
    const record={wanpet:true,story,board:board.id,page:current,stack:[...stack],previousPage};
    history[method](record,'','#'+encodeURIComponent(board.id));
  }
  const parent={settings:'home',account:'settings',password:'account',logout:'account',weather:'settings',profile:'care',journal:'care',trip:'care',reward:'trip',detail:'collection',permission:'chat',viewer:'chat',memories:'chat',create:'chat',deletechat:'chat'};
  function parents(page){let chain=[],p=page;while(parent[p]){p=parent[p];chain.unshift(p)}if(page!=='home'&&!['login','register','readerror','restore','launch'].includes(page)&&chain[0]!=='home')chain.unshift('home');return chain;}
  function selectCase(id){
    const c=cases.find(c=>c.id===id)||cases.find(c=>c.page===id)||cases[0];clearTimeout(launchTimer);serial++;manual=false;current=c.page;
    board=c;s=structuredClone(c.state);stack=parents(current);story++;previousPage='';
    if(current==='permission')stack=s.permissionKind==='location'?['home','settings','weather']:s.permissionKind==='save'?['home','chat','viewer']:['home','chat'];
    if(current==='viewer'&&s.viewerSrc)stack=['home','collection','detail'];
    sideGroup=groupOf(current);close();$('toast').textContent='';$('phone').classList.remove('enter');render(true);syncHash();document.body.classList.remove('nav-open');
  }
  function go(page,replace=false){
    if(!views[page])return false;
    if(page===current&&!replace)return true;
    if(replace||page==='home'){stack=[]}
    else if(['bag','care','collection'].includes(page))stack=['home'];
    else if(stack.includes(page)){stack=stack.slice(0,stack.lastIndexOf(page))}
    else stack.push(current);
    const origin=current;current=page;previousPage=replace?'':origin;manual=true;serial++;clearTimeout(launchTimer);close();$('toast').textContent='';render(true);syncHash(replace?'replaceState':'pushState');animateEntry();
    if(page==='launch'&&!captureMode)launchTimer=setTimeout(()=>go(s.acTarget||'login',true),1200);
    return true;
  }
  function animateEntry(){if(captureMode)return;$('phone').classList.remove('enter');void $('phone').offsetWidth;$('phone').classList.add('enter');clearTimeout(interactionCleanup);interactionCleanup=setTimeout(()=>$('phone').classList.remove('enter'),225)}
  function back(){if($('overlay').childElementCount){close();return}if(!stack.length){go('home',true);return}const target=stack.pop(),nativeBack=!captureMode&&history.state?.story===story&&previousPage===target;current=target;manual=true;serial++;render(true);animateEntry();if(nativeBack)history.back();else{previousPage='';syncHash()}}
  function close(){$('overlay').innerHTML=''}
  function notify(msg){clearTimeout(toastTimer);$('toast').textContent=msg;toastTimer=setTimeout(()=>{$('toast').textContent=''},1650)}
  function modal(title,body){$('overlay').innerHTML='<div class="simple-overlay"><div class="simple-dialog" role="dialog" aria-label="'+esc(title)+'"><h2>'+esc(title)+'</h2>'+body+'</div></div>'}
  function dispatch(act){
    if(!act)return false;
    if(act==='back'){back();return true}
    if(act.startsWith('go:'))return go(act.slice(3));
    const ref=s;
    const ctx={go:(k)=>ref===s&&go(k),back:()=>ref===s&&back(),render:()=>ref===s&&render(),reset:(k)=>ref===s&&go(k,true),close,modal,notify:(m)=>ref===s&&notify(m),update:obj=>{if(ref!==s)return;Object.assign(s,obj);manual=true;render();syncHash()}};
    for(const handle of [window.chatAction,window.journeyAction,window.accountAction])if(handle&&handle(act,s,ctx))return true;
    switch(act){
      case 'resolve-network':ctx.update({jOffline:false});notify('已重新连接');break;
      case 'resolve-write':ctx.update({jPending:false});notify('已核对旅行记录');break;
      case 'resolve-pet':ctx.update({jPetPending:false});notify('已核对照顾操作');break;
      case 'close':close();break;
      case 'observe-cat':ctx.update({bubble:true});break;
      case 'dismiss-thought':ctx.update({bubble:false});break;
      case 'open-thought':s.bubble=false;s.chFocusThought=true;go('chat');requestAnimationFrame(()=>{const t=$('surface').querySelector('[data-turn="thought"]');t?.focus({preventScroll:true});t?.scrollIntoView({block:'nearest'});});break;
      case 'sample-fill':notify('已完成');break;
      case 'sample-check':ctx.update({specCheck:!s.specCheck});break;
      case 'spec-motion':ctx.update({reduced:!s.reduced});break;
      default:return false;
    }
    return true;
  }
  window.Wanpet={get state(){return s},get current(){return current},get board(){return board},get serial(){return serial},cases,views,dispatch,go,back,render,selectCase,fit,groups,descriptions};
  let press=null,cancelClick=null;
  const inHit=(e,node)=>{const b=node.getBoundingClientRect();return e.clientX>=b.left&&e.clientX<=b.right&&e.clientY>=b.top&&e.clientY<=b.bottom};
  document.addEventListener('pointerdown',e=>{cancelClick=null;const b=e.target.closest('#phone button');press=b&&!b.disabled?{b,id:e.pointerId}:null});
  document.addEventListener('pointermove',e=>{if(press?.id===e.pointerId)press.b.classList.toggle('press-out',!inHit(e,press.b))});
  document.addEventListener('pointercancel',()=>{if(press){cancelClick=press.b;press.b.classList.remove('press-out')}press=null});
  document.addEventListener('pointerup',e=>{if(press?.id===e.pointerId){if(!inHit(e,press.b))cancelClick=press.b;press.b.classList.remove('press-out');press=null}});
  document.addEventListener('click',e=>{
    if(cancelClick&&cancelClick.contains(e.target)){cancelClick=null;e.preventDefault();return}
    const boardLink=e.target.closest('[data-case]');if(boardLink){selectCase(boardLink.dataset.case);return}
    const act=e.target.closest('#phone [data-act]');if(act&&!act.disabled&&act.getAttribute('aria-disabled')!=='true')dispatch(act.dataset.act);
  });
  document.addEventListener('input',e=>{const f=e.target.dataset.field;if(f){s[f]=e.target.value;window.accountInput?.(f,e.target.value,s)}});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();if(document.body.classList.contains('nav-open'))document.body.classList.remove('nav-open');else if(s.chMenu)dispatch('ch-dismiss');else if(current==='chat'&&s.chKeys)dispatch('ch-hide-keys');else back()}});
  $('search').addEventListener('input',catalog);$('size').addEventListener('change',fit);
  $('motion').onchange=e=>{s.reduced=e.target.checked;render()};$('large').onchange=e=>{$('phone').classList.toggle('large',e.target.checked);fit()};
  $('prev').onclick=()=>selectCase(cases[(cases.indexOf(board)-1+cases.length)%cases.length].id);
  $('next').onclick=()=>selectCase(cases[(cases.indexOf(board)+1)%cases.length].id);
  $('launchPreview').onclick=()=>{clearTimeout(launchTimer);launchTimer=setTimeout(()=>go('login',true),1200);};
  $('mobileindex').onclick=()=>document.body.classList.toggle('nav-open');
  addEventListener('resize',fit);
  addEventListener('popstate',e=>{
    const r=e.state;
    if(!r?.wanpet||r.story!==story){selectCase(r?.board||decodeURIComponent(location.hash.slice(1)));return}
    current=r.page;stack=[...r.stack];previousPage=r.previousPage;serial++;manual=true;close();render(true);syncHash();animateEntry();
  });
  selectCase(decodeURIComponent(location.hash.slice(1))||'home');
})();
