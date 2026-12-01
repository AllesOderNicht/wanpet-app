/* Account and launch design boards. All interaction state is local to the prototype. */
(() => {
  'use strict';

  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const person = s => s.acOwner || '阿栗';
  const address = s => s.acOwnerEmail || 'ali@example.com';
  const count = value => Array.from(value || '').length;
  const okayEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((value || '').trim());
  const okayPassword = value => count(value) >= 9 && count(value) <= 128;
  const okayName = value => count((value || '').trim()) > 0 && count(value.trim()) <= 32;
  const valid = (kind, s) => kind === 'password'
    ? !!s.acOld && okayPassword(s.acNew)
    : okayEmail(s.acEmail) && okayPassword(s.acPass) && (kind !== 'register' || okayName(s.acName));
  const fields = {
    acEmail: ['邮箱', '用于登录的邮箱', 'email'],
    acName: ['用户名', '希望宠物叫你什么', 'text'],
    acPass: ['密码', '至少 9 个字符', 'password'],
    acOld: ['当前密码', '输入当前密码', 'password'],
    acNew: ['新密码', '至少 9 个字符', 'password']
  };

  const signs = {
    key: '<circle cx="24" cy="21" r="9"/><circle cx="24" cy="21" r="3"/><path d="m30 28 13 13m-5-5 5-5m-9 1 5-5"/>',
    owner: '<circle cx="30" cy="20" r="8"/><path d="M15 42c0-9 6-15 15-15s15 6 15 15z"/>',
    door: '<path d="M12 43h36M19 43V17l19-4v30M19 17l-4 3v23m23-27 5 3v24"/><circle cx="32" cy="31" r="1.4"/>',
    weather: '<circle cx="23" cy="22" r="7"/><path d="M23 10V7M13 13l-2-2M12 22H9m24-9 2-2M17 40h25a7 7 0 0 0 0-14 12 12 0 0 0-22-1 8 8 0 0 0-3 15z"/>',
    waves: '<path d="M9 23c6 0 7-6 13-6 6 0 7 6 13 6s7-6 13-6M9 33c6 0 7-6 13-6 6 0 7 6 13 6s7-6 13-6"/>',
    mail: '<rect x="11" y="16" width="36" height="25" rx="5"/><path d="m13 19 16 12 16-12"/>',
    reconnect: '<path d="M19 26a10 10 0 0 1 19-4m4 5a9 9 0 0 1-1 17H18a8 8 0 0 1-1-16"/><path d="m24 37 5-5 5 5m-5-5v11"/>',
    book: '<path d="M14 12h25a6 6 0 0 1 6 6v27H18a5 5 0 0 1-5-5V16c0-2 0-3 1-4Z"/><path d="M18 37h27m-23-25v25m8-19h8m-8 6h6"/>'
  };
  const glyph = (name, cls='') => '<svg aria-hidden="true" class="ac-glyph '+cls+'" width="58" height="54" viewBox="0 0 58 54" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'+(signs[name] || signs.key)+'</svg>';
  const arrow = () => '<svg class="ac-arrow" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const notice = (s, text) => text ? '<div class="ac-notice '+(s.acSuccess ? 'is-good' : '')+'" role="status">'+esc(text)+'</div>' : '';
  const button = (text, act, kind='primary', disabled=false, attrs='') =>
    '<button type="button" class="ac-btn ac-'+kind+'" data-act="'+act+'" '+(disabled?'disabled ':'')+attrs+'>'+esc(text)+'</button>';
  const signature = () => '<div class="ac-signature"><span class="ac-paw" aria-hidden="true"><i></i><i></i><i></i><i></i></span><span>丸宠</span></div>';
  const pane = () => '<div class="ac-window" aria-hidden="true"><div class="ac-window-glass"></div><i class="ac-window-bar-v"></i><i class="ac-window-bar-h"></i><i class="ac-sill"></i></div>';

  function hintFor(key, value) {
    if (!value) return '';
    if (key==='acEmail' && !okayEmail(value)) return '请填写有效的邮箱地址。';
    if (key==='acName' && !okayName(value)) return '称呼需要填写 1–32 个字符。';
    if ((key==='acPass' || key==='acNew') && !okayPassword(value)) return '密码需要 9–128 个字符。';
    return '';
  }
  function field(key, s) {
    const [title,hint,type] = fields[key];
    const warning = s.acInvalid === key ? hintFor(key, s[key]) : '';
    const className = 'ac-field'+(s.acFocus === key?' is-focused':'')+(warning?' is-invalid':'');
    return '<label class="'+className+'"><span class="ac-label">'+title+'</span><input data-field="'+key+'" type="'+type+'" placeholder="'+hint+'" value="'+esc(s[key])+'" autocomplete="off" autocapitalize="none" spellcheck="false" '+(s.acBusy?'disabled':'')+' aria-invalid="'+!!warning+'"><small class="ac-hint" aria-live="polite">'+esc(warning)+'</small></label>';
  }
  function auth(kind, s) {
    const register = kind === 'register';
    return '<main class="ac-full"><div class="ac-auth" data-ac-form="'+kind+'">'+signature()+
      '<div class="ac-auth-hero">'+pane()+'<h1>'+(register?'留一盏属于你的灯':'推门，回到小屋')+'</h1><p>'+(register?'和小猫开启安静的日常':'窗边的阳光还为你留着')+'</p></div>'+
      notice(s,s.acNotice)+'<div class="ac-fieldset">'+field('acEmail',s)+(register?field('acName',s):'')+field('acPass',s)+'</div>'+
      '<div class="ac-auth-actions">'+button(s.acBusy?'正在打开小屋…':register?'创建账号并回家':'登录并回家','ac-submit-'+kind,'primary',s.acBusy||!valid(kind,s),'data-ac-submit aria-busy="'+!!s.acBusy+'"')+
      button(register?'已有账号，去登录':'第一次来，创建账号',register?'ac-mode-login':'ac-mode-register','quiet',!!s.acBusy)+'</div>'+
      '<p class="ac-footnote">'+glyph('key')+'登录后会记住你，关闭应用后也不用重新登录。</p></div></main>';
  }
  function entry(icon,title,detail,act,kind='') {
    return '<button type="button" class="ac-entry '+kind+'" data-act="'+act+'"><span class="ac-entry-icon">'+glyph(icon)+'</span><span class="ac-entry-text"><strong>'+esc(title)+'</strong>'+(detail?'<small>'+esc(detail)+'</small>':'')+'</span>'+arrow()+'</button>';
  }
  function owner(s, link) {
    return '<'+(link?'button type="button" data-act="go:account"':'div')+' class="ac-owner"><span class="ac-owner-seal">'+glyph('owner')+'</span><span class="ac-owner-copy"><small>主人账号</small><strong>'+esc(person(s))+'</strong>'+(link?'':'<span>'+esc(address(s))+'</span>')+'</span>'+(link?'<span class="ac-manage">管理账号 '+arrow()+'</span>':'')+'</'+(link?'button':'div')+'>';
  }
  function settings(s) {
    const reduced=!!s.reduced;
    return window.UI.sheet('小屋里的小习惯','<div class="ac-sheet">'+owner(s,true)+'<h3 class="ac-section-title">画面偏好</h3><div class="ac-lines">'+
      entry('weather','城市与天气','所在城市与天气同步','go:weather')+
      '<button type="button" class="ac-entry" role="switch" aria-checked="'+reduced+'" aria-label="减少动态" data-act="ac-toggle-motion" '+(s.acPrefBusy?'disabled':'')+'><span class="ac-entry-icon">'+glyph('waves')+'</span><span class="ac-entry-text"><strong>减少动态</strong><small>减少动画播放，宠物的生活仍会继续</small></span><span class="ac-switch '+(reduced?'on':'')+'" aria-hidden="true"><i></i></span></button></div>'+notice(s,s.acNotice)+'</div>');
  }
  function account(s) {
    return window.UI.sheet('这间小屋的主人','<div class="ac-sheet">'+owner(s,false)+'<h3 class="ac-section-title">账号与安全</h3><div class="ac-lines">'+
      entry('key','修改密码','让小屋的钥匙更安心','ac-open-password')+entry('door','退出登录','退出后，下次需要重新登录','go:logout','ac-danger-entry')+'</div></div>');
  }
  function password(s) {
    return window.UI.sheet('换一把小屋的钥匙','<div class="ac-sheet" data-ac-form="password"><div class="ac-sheet-intro"><span class="ac-stamp">'+glyph('key')+'</span><p>修改成功后，需要重新登录。</p></div>'+notice(s,s.acNotice)+
      '<div class="ac-fieldset">'+field('acOld',s)+field('acNew',s)+'</div><div class="ac-task-action">'+
      button(s.acBusy?'正在修改…':'确认修改','ac-submit-password','primary',s.acBusy||!valid('password',s),'data-ac-submit aria-busy="'+!!s.acBusy+'"')+'</div></div>');
  }
  function logout(s) {
    return window.UI.sheet('暂时离开小屋？','<div class="ac-sheet ac-leave"><span class="ac-door-art">'+glyph('door')+'</span><p>退出后需要重新登录。<br>未出发的行囊选择会清空。</p>'+
      button(s.acBusy?'正在退出…':'退出登录','ac-logout','danger',s.acBusy)+button('留在小屋','back','quiet',s.acBusy)+'</div>');
  }
  function gate(kind,s) {
    const restore=kind==='restore';
    return '<main class="ac-full"><div class="ac-gate">'+signature()+'<div class="ac-gate-center"><span class="ac-gate-art">'+glyph(restore?'reconnect':'book')+'</span><h1>'+(restore?'连接后就能回家':'暂时无法读取存档')+'</h1><p>'+(restore?'已保存的账号可以重新连接。':'请检查网络后重试。')+'</p></div><div class="ac-gate-foot">'+
      button(s.acBusy?(restore?'正在连接…':'正在读取…'):(restore?'重新连接':'重新读取存档'),'ac-retry-'+kind,'primary',!!s.acBusy)+
      (restore?button('重新登录','ac-login-again','quiet',!!s.acBusy):'')+'</div></div></main>';
  }
  function launch(s) {
    return '<main class="ac-full ac-launch" role="status" aria-label="正在加载"><picture><source media="(prefers-reduced-motion: reduce)" srcset="assets/pet-parade-poster.png"><img src="assets/pet-parade'+(s.reduced?'-poster.png':'.gif')+'" alt="" width="160" height="47"></picture></main>';
  }

  window.AccountViews = {
    launch, login:s=>auth('login',s), register:s=>auth('register',s),
    restore:s=>gate('restore',s), readerror:s=>gate('readerror',s),
    settings,account,password,logout
  };
  const defaultAccount = {acEmail:'ali@example.com',acPass:'example09'};
  window.accountCases = [
    ['launch','小屋启动',{}],['launch','启动 · 减少动态',{reduced:true}],
    ['login','登录',{}],['login','登录 · 字段聚焦',{acFocus:'acEmail',acEmail:'ali@'}],
    ['login','登录 · 邮箱校验',{acEmail:'ali@',acInvalid:'acEmail'}],
    ['login','登录 · 可以提交',defaultAccount],['login','登录 · 验证中',{acEmail:defaultAccount.acEmail,acBusy:true}],
    ['login','登录 · 凭据错误',{acEmail:defaultAccount.acEmail,acNotice:'邮箱或密码不正确。'}],
    ['login','登录 · 会话失效',{acNotice:'登录已失效，请重新登录。'}],
    ['register','创建账号',{}],['register','注册 · 密码校验',{acEmail:defaultAccount.acEmail,acName:'阿栗',acPass:'abc',acInvalid:'acPass'}],
    ['register','注册 · 可以提交',{...defaultAccount,acName:'阿栗'}],
    ['register','注册 · 邮箱已注册',{acEmail:defaultAccount.acEmail,acName:'阿栗',acNotice:'这个邮箱已注册，请直接登录。'}],
    ['restore','恢复连接',{}],['restore','恢复连接 · 重试中',{acBusy:true}],
    ['readerror','读取存档失败',{}],['readerror','重新读取存档',{acBusy:true}],
    ['settings','小屋设置',{}],['settings','设置 · 减少动态',{reduced:true}],
    ['account','主人账号',{}],['password','修改密码',{}],
    ['password','修改密码 · 可以提交',{acOld:'example09',acNew:'example10'}],
    ['password','修改密码 · 正在修改',{acBusy:true}],
    ['logout','退出确认',{}],['logout','退出确认 · 处理中',{acBusy:true}]
  ].map(([page,title,state],i)=>({id:i===0?'launch':page+'-'+String(i+1).padStart(2,'0'),page,title,state}));

  function syncForm(root) {
    const data={};
    for (const input of root.querySelectorAll('input[data-field]')) data[input.dataset.field]=input.value;
    const submit=root.querySelector('[data-ac-submit]');
    if(submit && submit.getAttribute('aria-busy')!=='true') submit.disabled=!valid(root.dataset.acForm,data);
    return data;
  }
  document.addEventListener('input',event=>{
    const input=event.target, root=input.closest?.('[data-ac-form]');
    if (!root || !fields[input.dataset.field]) return;
    const parent=input.closest('.ac-field');
    parent.classList.remove('is-focused','is-invalid');
    parent.querySelector('.ac-hint').textContent='';
    input.setAttribute('aria-invalid','false');
    syncForm(root);
  });
  document.addEventListener('focusout',event=>{
    const input=event.target, root=input.closest?.('[data-ac-form]');
    if (!root || !fields[input.dataset.field]) return;
    const hint=hintFor(input.dataset.field,input.value.trim());
    const parent=input.closest('.ac-field');
    parent.classList.toggle('is-invalid',!!hint);
    parent.querySelector('.ac-hint').textContent=hint;
    input.setAttribute('aria-invalid',String(!!hint));
  });
  document.addEventListener('keydown',event=>{
    if(event.key!=='Enter'||event.isComposing) return;
    const field=event.target, root=field.closest?.('[data-ac-form]');
    if(!root||!field.matches('input[data-field]')) return;
    event.preventDefault();
    const inputs=[...root.querySelectorAll('input[data-field]')], next=inputs[inputs.indexOf(field)+1];
    if(next) next.focus(); else root.querySelector('[data-ac-submit]:not(:disabled)')?.click();
  });
  let generation=0, pending=0;
  function simulate(s,ctx,finish,ms=620){
    const turn=++generation;
    clearTimeout(pending);
    ctx.update({acBusy:true});
    pending=setTimeout(()=>{
      if(turn!==generation || !s.acBusy) return;
      finish();
    },ms);
  }
  const clearAuth = {acBusy:false,acPass:'',acNew:'',acOld:'',acName:'',acEmail:'',acFocus:'',acInvalid:'',acNotice:'',acSuccess:false};
  function reset(ctx,key){
    if(typeof ctx.reset==='function') ctx.reset(key); else ctx.go(key);
  }
  window.accountAction = (action,s,ctx) => {
    if (!action.startsWith('ac-')) return false;
    if (action.startsWith('ac-mode-')) {
      ctx.update({acPass:'',acFocus:'',acInvalid:'',acNotice:'',acBusy:false,acSuccess:false});
      ctx.go(action.slice(8));return true;
    }
    if(action==='ac-open-password'){
      ctx.update({acNew:'',acOld:'',acBusy:false,acFocus:'',acInvalid:'',acNotice:'',acSuccess:false});ctx.go('password');return true;
    }
    if(action==='ac-login-again'){
      ctx.update(clearAuth);reset(ctx,'login');return true;
    }
    if(action==='ac-toggle-motion'){
      ctx.update({reduced:!s.reduced});return true;
    }
    if(action.startsWith('ac-retry-')){
      if(!s.acBusy)simulate(s,ctx,()=>{ctx.update({acBusy:false,acNotice:''});reset(ctx,'home');});
      return true;
    }
    if(action==='ac-logout'){
      if(!s.acBusy)simulate(s,ctx,()=>{ctx.update({...clearAuth,acOwner:'',acOwnerEmail:'',jPacked:[]});reset(ctx,'login');});
      return true;
    }
    if(action.startsWith('ac-submit-')){
      const kind=action.slice(10),root=document.querySelector('[data-ac-form="'+kind+'"]');
      if(s.acBusy||!root)return true;
      const data=syncForm(root);
      if(!valid(kind,data))return true;
      const email=data.acEmail?.trim().toLowerCase(),name=data.acName?.trim();
      Object.assign(s,data,{acNotice:'',acInvalid:'',acFocus:'',acPass:'',acOld:'',acNew:'',acSuccess:false});
      simulate(s,ctx,()=>{
        if(kind==='password'){
          ctx.update({...clearAuth,acNotice:'密码已修改，请重新登录。',acSuccess:true});reset(ctx,'login');
        } else {
          ctx.update({...clearAuth,acOwner:name||person(s),acOwnerEmail:email});reset(ctx,'home');
        }
      });
      return true;
    }
    return false;
  };
  window.AccountCSS = `
    .ac-full,.ac-sheet{box-sizing:border-box;color:#31485a;font:inherit}
    .ac-full *,.ac-sheet *{box-sizing:border-box}
    .ac-full{height:100%;min-height:0;overflow:auto;background:#fffdf8;overscroll-behavior:contain;scrollbar-width:none}
    .ac-full::-webkit-scrollbar,.ac-sheet::-webkit-scrollbar{display:none}
    .ac-full h1,.ac-full p,.ac-sheet p,.ac-sheet h3{margin:0}
    .ac-full button,.ac-sheet button,.ac-full input,.ac-sheet input{font-family:inherit}
    .ac-auth,.ac-gate{width:min(100%,460px);min-height:100%;margin:0 auto;padding:50px 30px 27px}
    .ac-auth{display:flex;flex-direction:column}
    .ac-signature{display:flex;align-items:center;gap:8px;font-size:16px;letter-spacing:.1em;font-weight:650;color:#4d6875}
    .ac-paw{position:relative;display:inline-block;width:18px;height:18px;color:#7197a4;transform:rotate(-12deg)}
    .ac-paw:after{content:"";position:absolute;bottom:2px;left:4px;width:11px;height:8px;border-radius:60% 60% 43% 43%;background:currentColor}
    .ac-paw i{position:absolute;width:4px;height:5px;border-radius:60%;background:currentColor}
    .ac-paw i:nth-child(1){top:6px;left:1px;transform:rotate(-28deg)}.ac-paw i:nth-child(2){top:2px;left:5px}.ac-paw i:nth-child(3){top:2px;right:4px}.ac-paw i:nth-child(4){top:6px;right:0;transform:rotate(24deg)}
    .ac-auth-hero{padding:28px 0 24px;text-align:center}
    .ac-window{width:130px;height:116px;position:relative;margin:0 auto 19px}
    .ac-window-glass{position:absolute;top:0;bottom:8px;left:12px;right:12px;border:6px solid #d3e9ec;border-radius:63px 63px 8px 8px;background:#dceff0 url("assets/room.webp") 48% 17%/240% auto no-repeat;box-shadow:0 0 0 1px #8baeb9,inset 0 0 0 1px #879fa5,0 4px 10px #607d8312}
    .ac-window-bar-v,.ac-window-bar-h{position:absolute;background:#d3e9ec;box-shadow:0 1px 1px #71929c44}
    .ac-window-bar-v{top:3px;bottom:8px;left:calc(50% - 2px);width:4px}.ac-window-bar-h{left:17px;right:17px;top:55px;height:4px}
    .ac-sill{position:absolute;bottom:4px;height:7px;left:7px;right:7px;border:1px solid #a7c5ce;background:#edf5f3;border-radius:5px;box-shadow:0 3px 4px #546e7215}
    .ac-auth h1,.ac-gate h1{color:#31485a;font-family:var(--kai,"Kaiti SC","STKaiti","Songti SC",serif);font-size:clamp(27px,8vw,35px);font-weight:550;line-height:1.37;letter-spacing:.025em}
    .ac-auth-hero p,.ac-gate-center p{font-size:14px;line-height:1.6;color:#56717c;margin-top:5px}
    .ac-fieldset{display:grid;gap:14px}
    .ac-field{display:grid;gap:6px}
    .ac-label{font-size:13px;line-height:1.5;font-weight:650;color:#3c5361}
    .ac-field input{background:#fff;min-width:0;width:100%;min-height:48px;padding:12px 15px;border:1px solid #c6d4d6;border-radius:13px;color:#31485a;font:inherit;font-size:16px;line-height:1.35;box-shadow:inset 0 1px 2px #4f777b08;outline:0}
    .ac-field input::placeholder{color:#667d87;opacity:1}
    .ac-field input:focus-visible,.ac-field.is-focused input{border-color:#608c9e;box-shadow:0 0 0 3px #d8edf2}
    .ac-field.is-invalid input{border-color:#a86568}
    .ac-hint{color:#914b50;line-height:1.5;font-size:12px}
    .ac-hint:empty{display:none}
    .ac-auth-actions{display:grid;gap:5px;margin-top:24px}
    .ac-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;text-align:center;border:1px solid transparent;border-radius:15px;width:100%;min-height:48px;line-height:1.4;padding:10px 16px;font:inherit;font-weight:650;font-size:16px;color:#31485a;cursor:pointer;touch-action:manipulation;transition:background-color 120ms,transform 120ms}
    .ac-btn.ac-primary{background:#bce7f1;border-color:#a8d0d9;box-shadow:0 2px 0 #8cb5bd62}
    .ac-btn.ac-quiet{background:transparent;color:#476579;font-size:14px}
    .ac-btn.ac-danger{background:#f7dee0;color:#783a44;border-color:#dfb6bd}
    .ac-btn:disabled{background:#eaf0ef;color:#657780;border-color:#d9e2e1;box-shadow:none;cursor:default}
    .ac-btn.ac-quiet:disabled{background:transparent;border-color:transparent}
    .ac-btn:active:not(:disabled),.ac-entry:active:not(:disabled),button.ac-owner:active{transform:translateY(1px);transition-duration:80ms}
    .ac-btn:focus-visible,.ac-entry:focus-visible,.ac-owner:focus-visible{outline:2px solid #446e80;outline-offset:2px}
    .ac-footnote{display:flex;align-items:center;justify-content:center;gap:5px;color:#586e79;font-size:12px;line-height:1.55;text-align:center;margin-top:auto!important;padding-top:23px}
    .ac-footnote svg{width:18px;height:18px;flex:none}
    .ac-notice{background:#fae9e8;border-left:3px solid #ad7176;border-radius:8px;color:#843c47;font-size:13px;line-height:1.55;padding:9px 11px;margin:0 0 15px}
    .ac-notice.is-good{background:#e6f2ed;border-color:#7b9f8e;color:#3c6459}
    .ac-sheet{padding:3px 1px 20px;text-align:left}
    .ac-owner{display:flex;align-items:center;gap:14px;width:100%;color:#31485a;background:#e8f4f5;border:1px solid #ccdee1;border-radius:19px;padding:19px 15px;text-align:left;position:relative}
    button.ac-owner{cursor:pointer}
    .ac-owner-seal,.ac-stamp,.ac-gate-art,.ac-door-art{display:grid;place-items:center;flex:none;background:#fffdf8;color:#52707e;border:1px solid #bdcfd2}
    .ac-owner-seal{width:49px;height:49px;border-radius:50%;box-shadow:0 0 0 3px #fffdf8a1}
    .ac-owner-seal svg{width:35px;height:35px}
    .ac-owner-copy{display:grid;min-width:0;gap:2px;flex:1}.ac-owner-copy small,.ac-entry-text small{color:#536e79;font-size:12px;line-height:1.5}
    .ac-owner-copy strong{font-family:var(--kai,"Kaiti SC","STKaiti","Songti SC",serif);font-size:24px;line-height:1.3;font-weight:550;word-break:break-word}
    .ac-owner-copy>span{color:#456474;font-size:13px;overflow-wrap:anywhere}
    .ac-manage{display:flex;align-items:center;gap:4px;color:#426470;font-size:12px;white-space:nowrap}
    .ac-section-title{font-weight:650;font-size:14px;color:#496576;margin:26px 0 6px!important}
    .ac-lines{border-top:1px solid #d9e3e3}
    .ac-entry{display:flex;align-items:center;gap:11px;background:transparent;color:#31485a;border:0;border-bottom:1px solid #d9e3e3;min-height:65px;width:100%;padding:12px 1px;text-align:left;cursor:pointer;font:inherit}
    .ac-entry-icon{display:grid;place-items:center;width:35px;height:35px;flex:none;border-radius:50%;background:#e7f2f3;color:#547784}
    .ac-entry-icon svg{width:31px;height:30px}
    .ac-entry-text{display:grid;gap:3px;min-width:0;flex:1}.ac-entry-text strong{font-size:15px;font-weight:610;line-height:1.4}
    .ac-arrow{color:#68808b;flex:none}
    .ac-switch{display:flex;align-items:center;width:43px;height:25px;border-radius:20px;background:#dce3e3;border:1px solid #9badae;flex:none;padding:2px}
    .ac-switch i{background:white;width:19px;height:19px;border-radius:50%;box-shadow:0 1px 2px #31485a44}
    .ac-switch.on{background:#668e9c;border-color:#537682;justify-content:flex-end}
    .ac-danger-entry .ac-entry-text strong{color:#8a454d}.ac-danger-entry .ac-entry-icon{background:#f7e9e8;color:#96555e}
    .ac-lines+.ac-notice{margin-top:14px}
    .ac-sheet-intro{display:flex;align-items:center;gap:12px;margin:0 0 23px;color:#496576;font-size:14px;line-height:1.5}
    .ac-stamp{width:46px;height:46px;border-radius:16px;background:#e7f3f4}
    .ac-stamp svg{width:39px;height:39px}
    .ac-task-action{margin-top:26px}
    .ac-leave{text-align:center}
    .ac-door-art{width:88px;height:88px;border-radius:48px 48px 17px 17px;background:#eef5f2;margin:12px auto}
    .ac-door-art svg{width:65px;height:65px}
    .ac-leave p{margin:12px 0 28px;color:#496576;font-size:15px;line-height:1.8}
    .ac-leave .ac-quiet{margin-top:6px}
    .ac-gate{display:flex;flex-direction:column;align-items:stretch}
    .ac-gate-center{text-align:center;margin:auto 0;padding:40px 0}
    .ac-gate-art{width:110px;height:100px;border-radius:52% 52% 23% 23%;background:#e5f3f4;color:#5f8290;margin:0 auto 23px;border-color:#c1d9dd}
    .ac-gate-art svg{width:79px;height:75px}
    .ac-gate-foot{display:grid;gap:5px;padding-bottom:12px}
    .ac-launch{display:grid;place-items:center;overflow:hidden}
    .ac-launch picture,.ac-launch img{display:block}
    #phone.large .ac-label,#phone.large .ac-owner-copy small,#phone.large .ac-entry-text small{font-size:15px}#phone.large .ac-field input,#phone.large .ac-entry-text strong,#phone.large .ac-btn{font-size:19px}#phone.large .ac-notice,#phone.large .ac-footnote,#phone.large .ac-auth-hero p{font-size:16px}
    .ac-launch img{width:160px;height:auto;object-fit:contain}
    @container (max-width:350px){.ac-auth,.ac-gate{padding-left:19px;padding-right:19px}.ac-auth-hero{padding-top:20px}.ac-window{width:112px;height:96px}.ac-window-bar-h{top:47px}.ac-fieldset{gap:11px}.ac-entry-text small{font-size:12px}}
    @media(prefers-reduced-motion:reduce){.ac-btn,.ac-entry,.ac-owner,.ac-btn:active:not(:disabled),.ac-entry:active:not(:disabled),button.ac-owner:active{transition:none;transform:none}}
    #phone.reduced .ac-btn,#phone.reduced .ac-entry,#phone.reduced .ac-owner,#phone.reduced .ac-btn:active:not(:disabled),#phone.reduced .ac-entry:active:not(:disabled),#phone.reduced button.ac-owner:active{transition:none;transform:none}
  `;
})();
