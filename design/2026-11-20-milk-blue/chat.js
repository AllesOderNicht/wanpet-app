/* Screen studies for the Wanpet companion conversation. All example data is local. */
(() => {
  'use strict';
  const photo = 'assets/postcard.jpg';
  const cat = 'assets/chat-cat.png';
  const memoryText = ['你喜欢靠窗的位置。', '你会在周末收集明信片。'];
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const safeImage = value => /^assets\/[\w./-]+\.(?:png|jpe?g|webp|gif)$/i.test(value || '') && !value.includes('..') ? value : photo;
  const paths = {
    back:'<path d="m14.5 5.5-6 6 6 6"/>', more:'<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>',
    photo:'<rect x="3" y="4" width="18" height="16" rx="4"/><circle cx="8.4" cy="9" r="1.5"/><path d="m5 17 4.4-4.4 2.8 2.6 3.8-5 4.4 5"/>',
    camera:'<path d="M3 8a2 2 0 0 1 2-2h3l1.4-2h5.2L16 6h3a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><circle cx="12" cy="12.5" r="3.6"/>',
    plus:'<path d="M12 4v16M4 12h16"/>', close:'<path d="m6 6 12 12M18 6 6 18"/>', mic:'<rect x="9" y="2.6" width="6" height="12.4" rx="3"/><path d="M5.8 11a6.2 6.2 0 0 0 12.4 0M12 18v3.5M8.7 21.5h6.6"/>',
    send:'<path d="M12 19V5m-6 6 6-6 6 6"/>', stop:'<rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="currentColor" stroke="none"/>',
    pen:'<path d="m15 3.7 5.3 5.3M4 20l5.6-1.5L20 8a2.1 2.1 0 0 0 0-3l-1-1a2.1 2.1 0 0 0-3 0L5.4 14.4 4 20Z"/>',
    book:'<path d="M4 5.2c3.4-1 5.9-.4 8 1.5 2.1-1.9 4.6-2.5 8-1.5v13.5c-3.4-.8-5.9-.1-8 1.6-2.1-1.7-4.6-2.4-8-1.6zM12 7v13"/>',
    paw:'<ellipse cx="6.4" cy="9.4" rx="1.7" ry="2.3" transform="rotate(-24 6.4 9.4)"/><ellipse cx="11.3" cy="6.3" rx="1.7" ry="2.4"/><ellipse cx="16.4" cy="7.3" rx="1.6" ry="2.2" transform="rotate(18 16.4 7.3)"/><ellipse cx="19.6" cy="11.6" rx="1.3" ry="1.9" transform="rotate(28 19.6 11.6)"/><path d="M8.1 14.1c1.3-2.3 2.6-3.6 4.4-3.2 2.4.4 2.5 2.4 4 4.1 2.8 3.5.8 5.7-2.4 4.6-1.6-.6-2.9-.8-4.6-.6-3.7.5-3.8-2.1-1.4-4.9Z"/>',
    save:'<path d="M12 3v12m-4-4 4 4 4-4M4.5 15v3a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3"/>',
    down:'<path d="m6 9 6 6 6-6"/>', check:'<path d="m4.8 12 4.6 4.5L19.3 7"/>', arrow:'<path d="m8 5 7 7-7 7"/>',
    clock:'<circle cx="12" cy="12" r="8.4"/><path d="M12 7v5.3l3.8 1.9"/>',
    pin:'<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 0 1 14 0z"/><circle cx="12" cy="10" r="2"/>',
    cloud:'<path d="M6.5 17a4.2 4.2 0 0 1-.3-8.4 6 6 0 0 1 11.5 1.1 3.7 3.7 0 1 1 .1 7.3z"/>',
    glass:'<circle cx="10.5" cy="10.5" r="6.7"/><path d="m15.5 15.5 5 5M7.5 10.5h6m-3-3v6"/>',
    trash:'<path d="M4.5 7h15M9 7V4.5h6V7m-8 0 1 13h8l1-13m-6 4v5m3-5v5"/>'
  };
  const ic = (name,n=20) => '<svg width="'+n+'" height="'+n+'" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">'+(paths[name]||'')+'</svg>';
  const action = (label,act,cls='',disabled=false) => '<button type="button" class="ch-action '+cls+'" data-act="'+act+'"'+(disabled?' disabled':'')+'>'+label+'</button>';
  const ib = (label,act,icon,extra='',disabled=false) => '<button type="button" class="ch-ib '+extra+'" aria-label="'+label+'" data-act="'+act+'" '+(disabled?'disabled':'')+'>'+ic(icon)+'</button>';
  const attachmentCount = s => s.chCount ?? (s.chUpload ? 1 : 0);
  const isExpanded = s => !!(s.chExpanded || s.chKeys || attachmentCount(s) || s.chVoice || s.chDraft);
  const message = (role,html,kind,id='base') => '<div class="ch-msg '+role+'" data-turn="'+id+'" tabindex="0" aria-label="消息。长按或按 Delete 键删除" data-long-kind="'+kind+'">'+html+'</div>';
  const time = value => '<div class="ch-clock"><span></span><time>'+value+'</time><span></span></div>';
  const menuRow = (icon,text,act,disabled=false) => action(ic(icon,19)+'<span>'+text+'</span>',act,'ch-menu-item',disabled);
  const menu = (s,kind) => '<div class="ch-scrim" data-act="ch-dismiss" aria-label="收起菜单"></div><div class="ch-menu ch-menu-'+kind+'">'+(kind==='add'
    ? menuRow('photo','照片','ch-photo',attachmentCount(s)>=4)+menuRow('camera','拍照','ch-camera',attachmentCount(s)>=4)+menuRow('pen',s.chArt?'取消生图':'画一张','ch-toggle-art')
    : menuRow('book','它记得的事','ch-memory'))+'</div>';
  function imageTask(stage) {
    if (!stage) return '';
    const msg={proposal:'要我把今天的风景画给你吗？',pending:'正在生成图片…',unknown:'结果待确认，重试可能再次计费',failed:'这次没有画好',cancelled:'已取消'};
    if(stage==='ready') return '<button type="button" data-act="ch-view-chat" data-long-kind="picture" data-turn="image-task" class="ch-artprint" aria-label="查看生成的原图"><img src="'+photo+'" alt="旅行风景画"/></button>';
    return '<div class="ch-image-task"><span class="ch-drawing">'+ic('pen',26)+'</span><p>'+msg[stage]+'</p><div class="ch-taskbuttons">'+
      (stage==='proposal'? action('好呀，画一张','ch-draw','ch-blue')+action('这次不画','ch-no-draw'):stage==='pending'?action('取消等待','ch-no-draw'):['unknown','failed'].includes(stage)?action('重新生成图片','ch-redraw','ch-blue'):'')+'</div></div>';
  }
  function thread(s) {
    if(s.chHistory==='loading')return '<div class="ch-empty">'+ic('paw',32)+'<p>正在读取聊天记录…</p></div>';
    if(s.chHistory==='empty')return '<div class="ch-empty"><img src="'+cat+'" alt="小丸"/><p>今天想聊些什么？</p></div>';
    const omit = id => (s.chDeleted||[]).includes(id);
    const expanded = isExpanded(s);
    let content = s.chEarlier? time('昨天  20:16')+message('pet','今晚窗边很安静。','pet','older'):'';
    content += time('今天  09:41');
    if(!omit('thought'))content+=message('pet ch-thought','<span class="ch-thought-mark">'+ic('cloud',16)+'心里想</span>窗边有青草香。','pet','thought');
    if(!omit('base'))content+=message('me','你今天找到什么了？','text','base');
    if(!omit('base'))content+=message('pet','一张明信片。想和你一起看看。','text','base');
    if(!omit('postcard'))content+='<button class="ch-artprint" type="button" data-act="ch-view-chat" data-long-kind="picture" data-turn="postcard" aria-label="查看明信片原图"><img src="'+photo+'" alt="小丸分享的旅行明信片"/></button>';
    const turns = s.chTurns || [];
    for(const t of turns){if(!omit(t.id))content+=message('me',esc(t.text).replace(/\n/g,'<br>')+(t.photo?'<img class="ch-attached" src="'+photo+'" alt="发送的照片"/>':''),'text',t.id)+message('pet',esc(t.reply),'text',t.id);}
    if(s.chLast&&!omit('current'))content+=message('me',esc(s.chLast).replace(/\n/g,'<br>')+(s.chSentPhoto?'<img class="ch-attached" src="'+photo+'" alt="发送的照片"/>':''),'text','current');
    if(s.chStream==='running') content+=message('pet',esc(s.chPartial||'嗯，我在听。')+'<i class="ch-caret"></i>','text','current');
    if(s.chStream==='stopped') content+=message('pet',esc(s.chPartial||'')+'<small>已停止</small>','text','current');
    if(s.chStream==='failed')content+=message('pet','回复未完成','text','current')+action('重试回复','ch-retry','ch-inline');
    if(!omit('image-task'))content+=imageTask(s.chImageJob);
    return '<div class="ch-log '+(expanded?'ch-compact-log':'')+'" tabindex="0" aria-label="聊天记录"><div class="ch-log-inner">'+(!s.chEarlier?action('查看更早的消息','ch-earlier','ch-earlier'):'')+content+'</div></div>';
  }
  function keyboard() {
    return '<div class="ch-keys" data-chat-keyboard><div class="ch-keyrow ch-keycandidates">拼音 <span>中文</span><span>ABC</span><button type="button" data-act="ch-hide-keys" aria-label="收起键盘">'+ic('down',18)+'</button></div>'+
      ['QWERTYUIOP','ASDFGHJKL','ZXCVBNM'].map(line=>'<div class="ch-keyrow">'+line.split('').map(k=>action(k,'ch-key:'+k.toLowerCase(),'ch-key')).join('')+'</div>').join('')+
      '<div class="ch-keyrow">'+action('删除','ch-key:delete','ch-key')+action('空格','ch-key:space','ch-key ch-space')+action('换行','ch-key:enter','ch-key')+'</div></div>';
  }
  function composer(s) {
    const count=attachmentCount(s),expanded=isExpanded(s),voice=s.chVoice;
    const blocked=!!voice || ['uploading','failed'].includes(s.chUpload)||s.chPending||s.chUnavailable;
    const label=s.chArt?'描述想画的画面':'今天想聊些什么？';
    const canSend=s.chStream==='running'||(!blocked&&(!!s.chDraft?.trim()||count>0));
    let previews='';
    if(count)previews='<div class="ch-previews">'+Array.from({length:count},(_,i)=>'<div><img src="'+photo+'" alt="待发送照片 '+(i+1)+'"/>'+ib('移除图片 '+(i+1),'ch-remove:'+i,'close','ch-remove')+(i===0&&s.chUpload==='failed'?action('重试上传','ch-upload','ch-upload'):i===0&&s.chUpload==='uploading'?'<small>上传中…</small>':'')+'</div>').join('')+'</div>';
    const field='<textarea id="ch-input" data-field="chDraft" rows="'+(expanded?2:1)+'" maxlength="4000" aria-label="聊天消息" placeholder="'+label+'" '+(voice||s.chPending?'disabled':'')+'>'+esc(s.chDraft||'')+'</textarea>';
    const add=ib('添加图片','ch-add','plus','ch-plus',!!voice);
    const send=ib(s.chStream==='running'?'停止回复':s.chArt?'发送绘图请求':'发送',s.chStream==='running'?'ch-stop':'ch-send',s.chStream==='running'?'stop':'send','ch-send',!canSend);
    const extras=(s.chArt?action('生图 ×','ch-toggle-art','ch-mode'):'')+(expanded?ib('语音输入','ch-mic','mic','ch-voice',!!voice||s.chStream==='running'):'');
    let stateLine=s.chError?'<div role="alert" class="ch-feedback">'+esc(s.chError)+'</div>':'';
    if(s.chPending)stateLine+=action('核对并重试上次操作','ch-reconcile','ch-reconcile');
    if(s.chUnavailable)stateLine+='<div class="ch-feedback">聊天暂不可用</div>';
    if(voice==='recording')stateLine+='<div class="ch-rec">'+ib('取消录音','ch-voice-cancel','close')+'<span class="ch-wave">▂▃▆▄▂▅▇▃▁</span><time>00:'+String(s.chSeconds??4).padStart(2,'0')+'</time>'+action('完成录音','ch-voice-done','ch-rec-done')+'</div>';
    if(voice==='recognizing')stateLine+='<div role="status" class="ch-feedback">'+ic('mic',16)+' 正在识别语音…</div>';
    return '<div class="ch-foot">'+stateLine+'<div class="ch-compose-host"><img class="ch-pet" src="'+cat+'" alt="小丸的表情"/><div class="ch-compose '+(expanded?'wide':'slim')+'">'+previews+(expanded?field+'<div class="ch-tools">'+add+'<i></i>'+extras+send+'</div>':add+field+extras+send)+'</div></div></div>';
  }
  function chat(s) {
    return '<section class="ch-page" style="--ch-compose-h:'+ (isExpanded(s)?(attachmentCount(s)?186:115):52)+'px" aria-label="聊天"><header class="ch-top">'+ib('返回上一页','back','back')+'<h1>小丸</h1>'+ib('聊天菜单','ch-more','more')+'</header>'+
      '<div class="ch-body">'+thread(s)+'</div>'+composer(s)+(s.chKeys?keyboard():'')+(s.chMenu?menu(s,s.chMenu):'')+'</section>';
  }
  function memories(s) {
    const content=s.chMemory==='empty'?'<div class="ch-empty">'+ic('book',35)+'<p>还没有保存重点记忆。</p></div>':
      s.chMemory==='loading'?'<div class="ch-empty">'+ic('clock',32)+'<p>正在读取记忆…</p></div>':
      s.chMemory==='failed'?'<div class="ch-mem-note">连接中断，正在重新连接。</div>':
      '<div class="ch-mem-list">'+memoryText.map((m,i)=>'<article class="ch-mem"><div class="ch-mem-date">'+ic(i?'clock':'book',15)+'<span>'+(i?'11月8日 · 旧版记忆，待你核对':'11月18日 · 对话中保存')+'</span></div><p>'+m+'</p><div>'+action('聊聊这件事','ch-correct:'+i)+action('请它忘记','ch-forget:'+i)+'</div></article>').join('')+'</div>';
    return '<section class="ch-page ch-mem-page"><header class="ch-top">'+ib('返回聊天','ch-back-chat','back')+'<h1>它记得的事</h1><span></span></header><div class="ch-mem-scroll"><div class="ch-mem-intro">'+ic('book',42)+'<p>只留下值得记住的重点。<br/>想纠正或忘记一件事，告诉它就好。</p></div>'+content+'</div><footer>'+action('回到聊天','ch-back-chat','ch-blue')+'</footer></section>';
  }
  function viewer(s) {
    const status={saving:'正在保存图片…',saved:'已保存到相册',denied:'请允许保存图片到相册后重试。',failed:'原图下载失败，请检查连接后重试。',missing:'原图未能加载，请稍后重新打开。'}[s.chSave];
    return '<section class="ch-view"><header>'+ib('关闭图片','back','close')+'</header><div class="ch-image-stage" data-zoom-surface tabindex="0" aria-label="原图，可双指或双击缩放">'+
      (s.chSave==='missing'?'<span>'+ic('photo',46)+'</span>':'<img draggable="false" src="'+safeImage(s.viewerSrc)+'" style="transform:scale('+(s.chZoom||1)+')" alt="原图"/>')+
      '</div><footer><div>'+ib('调整缩放','ch-zoom','glass')+ib('下载图片','ch-save','save','',s.chSave==='saving'||s.chSave==='missing')+'</div>'+(status?'<p role="status">'+status+'</p>':'')+(s.chSave==='denied'?action('打开系统设置','ch-settings'):'')+'</footer></section>';
  }
  function deleteDialog(s) {
    const desc={text:'删除这一问一答。已保存的记忆可单独管理。',pet:'删除这条宠物消息。已保存的记忆可单独管理。',picture:'一并删除这一问一答及图片。已保存的记忆可单独管理。'};
    return '<div class="ch-base">'+chat({...s,chMenu:null,chKeys:false})+'<div class="ch-overlay"><div role="alertdialog" aria-label="删除对话" class="ch-dialog"><h2>删除对话</h2><p>'+desc[s.chDeleteKind||'text']+'</p><div>'+action('取消','back')+action('删除','ch-delete-confirm','ch-danger')+'</div></div></div></div>';
  }
  const permissions={
    photo:{icon:'photo',label:'照片',ios:'允许“丸宠”访问照片？',android:'允许丸宠访问此设备上的照片和视频吗？'},
    camera:{icon:'camera',label:'相机',ios:'允许“丸宠”使用相机？',android:'允许丸宠拍摄照片吗？'},
    mic:{icon:'mic',label:'麦克风',ios:'允许“丸宠”使用麦克风？',android:'允许丸宠录制音频吗？'},
    save:{icon:'save',label:'照片',ios:'允许“丸宠”将照片添加到你的相簿？',android:'允许丸宠保存图片吗？'},
    location:{icon:'pin',label:'位置',ios:'允许“丸宠”使用你的位置？',android:'允许丸宠访问此设备的位置信息吗？'}
  };
  function permission(s) {
    const k=permissions[s.permissionKind]?s.permissionKind:'photo', p=permissions[k], os=s.chOS||'ios';
    const bg=k==='save'||s.permissionKind==='settings'?viewer(s):k==='location'&&window.JourneyViews?.weather?window.JourneyViews.weather(s):chat({...s,chMenu:null,chKeys:false});
    if(s.chSystem==='picker')return '<section class="ch-system"><header>'+action('取消','ch-perm-cancel')+'<h1>照片</h1>'+action('添加','ch-picked','',!s.chPhotoChosen)+'</header><div class="ch-picker"><button class="ch-pick-thumb" aria-pressed="'+!!s.chPhotoChosen+'" data-act="ch-pick" aria-label="选择照片"><img src="'+photo+'" alt="旅行风景"/>'+(s.chPhotoChosen?'<b>'+ic('check',16)+'</b>':'')+'</button></div></section>';
    if(s.chSystem==='camera')return '<section class="ch-camera"><header>'+ib('取消拍照','ch-perm-cancel','close')+'</header><img src="'+photo+'" alt="取景画面"/><footer>'+action(s.chPhotoChosen?'重拍':'取消',s.chPhotoChosen?'ch-pick':'ch-perm-cancel')+action(s.chPhotoChosen?'使用照片':'拍照',s.chPhotoChosen?'ch-picked':'ch-pick','ch-shutter')+'</footer></section>';
    if(s.chSystem==='settings'&&k==='location')return '<section class="ch-system"><header>'+ib('返回城市天气','ch-perm-cancel','back')+'<h1>丸宠</h1><span></span></header><div class="ch-settings"><h2>位置访问权限</h2>'+action('使用 App 时允许','ch-enable-location','ch-perm-allow')+action('不允许','ch-perm-deny')+'</div></section>';
    if(s.chSystem==='settings')return '<section class="ch-system"><header>'+ib('返回原图','ch-perm-cancel','back')+'<h1>丸宠</h1><span></span></header><div class="ch-settings"><h2>照片访问权限</h2>'+action('仅添加照片','ch-enable-save','ch-perm-allow')+action('不允许','ch-perm-deny')+'</div></section>';
    const copy={photo:'从相册选择要与小丸分享的图片。',camera:'拍摄照片并添加到当前对话。',mic:'把录下的话转成可以编辑的文字。',save:'把这张图片保存到系统相册。',location:'使用所在城市同步小屋天气。'}[k];
    return '<div class="ch-base">'+bg+'<div class="ch-overlay"><div class="ch-permission '+(os==='android'?'android':'ios')+'" role="dialog" aria-label="系统权限"><div class="ch-perm-icon">'+ic(p.icon,28)+'</div><h2>'+p[os]+'</h2><p>'+copy+'</p><div class="ch-perm-actions">'+action(os==='ios'?'不允许':'拒绝','ch-perm-deny')+action(k==='location'||(os==='android'&&['camera','mic'].includes(k))?'使用 App 时允许':'允许','ch-perm-allow','ch-perm-allow')+'</div></div></div></div>';
  }
  window.ChatViews={chat,create:s=>chat({...s,chArt:s.chArt??true}),memories,viewer,permission,deletechat:deleteDialog};
  function board(id,page,title,state={}) { return {id,page,title,state}; }
  const chatBoard = (id,title,state={}) => board('chat-'+id,'chat',title,state);
  const draftSample='今天在窗边看到了什么？\n想听你慢慢说。';
  const sentSample='窗边是不是很暖和？';
  window.chatCases=[
    chatBoard('main','和小丸聊天'),
    chatBoard('empty','聊天 · 初次见面',{chHistory:'empty'}),
    chatBoard('history','聊天 · 更早的消息',{chEarlier:true}),
    chatBoard('history-loading','聊天 · 正在读记录',{chHistory:'loading'}),
    chatBoard('keyboard','输入 · 键盘与多行草稿',{chDraft:draftSample,chKeys:true,chExpanded:true}),
    chatBoard('attach-menu','附件菜单',{chMenu:'add'}),
    chatBoard('attached','输入 · 已选照片',{chCount:1,chUpload:'ready',chDraft:'给你看看今天的天空。'}),
    chatBoard('full','附件菜单 · 已满四张',{chCount:4,chUpload:'ready',chMenu:'add'}),
    chatBoard('uploading','输入 · 图片上传中',{chCount:1,chUpload:'uploading'}),
    chatBoard('upload-retry','输入 · 图片上传失败',{chCount:1,chUpload:'failed',chError:'上传中断，可以重试。'}),
    chatBoard('more','聊天更多菜单',{chMenu:'more'}),
    board('chat-memories','memories','它记得的事'),
    board('chat-mem-empty','memories','记忆 · 空状态',{chMemory:'empty'}),
    board('chat-mem-reading','memories','记忆 · 正在读取',{chMemory:'loading'}),
    board('chat-mem-error','memories','记忆 · 读取中断',{chMemory:'failed'}),
    chatBoard('correction','记忆 · 纠正草稿',{chDraft:'关于你记得的“你喜欢靠窗的位置”，我想纠正一下：',chExpanded:true}),
    chatBoard('forget','记忆 · 忘记草稿',{chDraft:'请忘记这条记忆：你会在周末收集明信片。',chExpanded:true}),
    chatBoard('record','语音 · 正在录音',{chVoice:'recording',chSeconds:4,chExpanded:true}),
    chatBoard('asr','语音 · 正在识别',{chVoice:'recognizing',chExpanded:true}),
    chatBoard('transcript','语音 · 转写草稿',{chDraft:'今天的阳光真好。',chExpanded:true}),
    chatBoard('asr-failed','语音 · 识别失败',{chExpanded:true,chError:'未能识别，请重新录音。'}),
    chatBoard('stream','聊天 · 回复中',{chLast:sentSample,chStream:'running',chPartial:'嗯。太阳从窗缝里照进来，'}),
    chatBoard('stopped','聊天 · 回复已停止',{chLast:sentSample,chStream:'stopped',chPartial:'嗯，正晒在爪尖上。'}),
    chatBoard('reply-failed','聊天 · 回复未完成',{chLast:sentSample,chStream:'failed'}),
    chatBoard('reconcile','聊天 · 核对上次操作',{chPending:true,chDraft:'再聊一会儿。'}),
    chatBoard('unavailable','聊天 · 暂不可用',{chUnavailable:true}),
    board('chat-create','create','生图 · 描述画面',{chArt:true,chDraft:'画一张窗边的旅行明信片。',chExpanded:true}),
    chatBoard('proposal','生图 · 等待确认',{chImageJob:'proposal'}),
    chatBoard('drawing','生图 · 正在绘制',{chImageJob:'pending'}),
    chatBoard('unknown','生图 · 结果待确认',{chImageJob:'unknown'}),
    chatBoard('drawing-failed','生图 · 失败重试',{chImageJob:'failed'}),
    chatBoard('drawing-cancel','生图 · 已取消',{chImageJob:'cancelled'}),
    chatBoard('picture','生图 · 原图入口',{chImageJob:'ready'}),
    ...['text','pet','picture'].map((kind,i)=>board('chat-delete-'+kind,'deletechat','删除确认 · '+['一问一答','宠物主动消息','一并删除图片'][i],{chDeleteKind:kind,chDeleteId:['base','thought','postcard'][i]})),
    ...[['main','查看原图',{}],['zoom','原图 · 局部放大',{chZoom:2}],['saving','原图 · 正在保存',{chSave:'saving'}],['saved','原图 · 已保存',{chSave:'saved'}],['denied','原图 · 保存权限拒绝',{chSave:'denied'}],['failed','原图 · 下载失败',{chSave:'failed'}],['missing','原图 · 无法读取',{chSave:'missing'}]].map(([id,title,state])=>board('chat-view-'+id,'viewer',title,state)),
    ...Object.entries(permissions).flatMap(([kind,p])=>['ios','android'].map(os=>board('chat-perm-'+kind+'-'+os,'permission',(os==='ios'?'iOS':'Android')+' · '+(kind==='save'?'保存照片':p.label)+'授权',{permissionKind:kind,chOS:os}))),
    board('chat-picker','permission','系统相册 · 选择照片',{permissionKind:'photo',chSystem:'picker',chPhotoChosen:true}),
    board('chat-camera','permission','系统相机 · 确认照片',{permissionKind:'camera',chSystem:'camera',chPhotoChosen:true}),
    board('chat-location-settings','permission','系统设置 · 更改定位权限',{permissionKind:'location',chSystem:'settings'}),
    board('chat-settings','permission','系统设置 · 更改照片权限',{permissionKind:'save',chSystem:'settings'}),
    chatBoard('permission-denied','聊天 · 麦克风权限拒绝',{chExpanded:true,chError:'请允许麦克风访问，或继续打字。'})
  ];
  let sequence=0, speechTimer, responseTimer;
  function scrollEnd() {
    requestAnimationFrame(()=>{const box=document.querySelector('.ch-log');if(box)box.scrollTop=box.scrollHeight;});
  }
  function reviewTimer(s,key,ctx,delay,patch) {
    const token=++sequence;
    s.chTaskToken=token;
    setTimeout(()=>{
      if(s.chTaskToken!==token || !s[key])return;
      ctx.update(patch);
      scrollEnd();
    },delay);
  }
  function finishTurn(s,ctx,reply){
    const turns=[...(s.chTurns||[]),{id:'local-'+(++sequence),text:s.chLast,photo:s.chSentPhoto,reply}];
    ctx.update({chTurns:turns,chStream:null,chLast:'',chSentPhoto:false,chPartial:''});
    scrollEnd();
  }
  function startReply(s,ctx,patch={}) {
    clearTimeout(responseTimer);
    const chunks=['嗯，我在听。','嗯，我在听。窗边还有一小块阳光，','嗯，我在听。窗边还有一小块阳光，留给你。'];
    ctx.update({...patch,chStream:'running',chPartial:chunks[0]});
    let step=1;
    function next(){
      if(s.chStream!=='running')return;
      if(step===chunks.length)finishTurn(s,ctx,chunks[step-1]);
      else{ctx.update({chPartial:chunks[step++]});scrollEnd();responseTimer=setTimeout(next,840);}
    }
    responseTimer=setTimeout(next,840);scrollEnd();
  }
  function openSystem(s,ctx,kind){
    ctx.update({permissionKind:kind,chSystem:null,chPhotoChosen:false,chMenu:null,chKeys:false,chOS:s.chOS || (navigator.userAgent.includes('Android')?'android':'ios')});
    ctx.go('permission');
  }
  const returnToChat=(s,ctx,patch={})=>{
    ctx.update({...patch,chMenu:null});
    if(document.querySelector('.ch-mem-page')&&s.chFromMenu)ctx.back();
    else ctx.go('chat');
  };
  function startRecording(s,ctx) {
    clearInterval(speechTimer);
    ctx.update({chVoice:'recording',chSeconds:0,chExpanded:true,chKeys:false,chError:''});
    speechTimer=setInterval(()=>{
      if(s.chVoice!=='recording'||window.Wanpet?.state!==s||!['chat','create'].includes(window.Wanpet.current)){clearInterval(speechTimer);s.chVoice=null;return;}
      const t=(s.chSeconds||0)+1;
      if(t>=60){window.chatAction('ch-voice-done',s,ctx);return;}
      ctx.update({chSeconds:t});
    },1000);
  }
  function pendingUpload(s,ctx) {
    ctx.update({chUpload:'uploading',chError:'',chExpanded:true,chMenu:null});
    reviewTimer(s,'chUpload',ctx,800,{chUpload:'ready'});
  }
  window.chatAction=(act,s,ctx)=>{
    if(!act.startsWith('ch-'))return false;
    const update=patch=>ctx.update(patch);
    switch(act){
      case 'ch-dismiss':update({chMenu:null});break;
      case 'ch-more':update({chMenu:s.chMenu==='more'?null:'more'});break;
      case 'ch-add':update({chMenu:s.chMenu==='add'?null:'add',chKeys:false});break;
      case 'ch-memory':update({chMenu:null,chFromMenu:true});ctx.go('memories');break;
      case 'ch-back-chat':returnToChat(s,ctx);break;
      case 'ch-toggle-art':update({chArt:!(s.chArt??document.querySelector('.ch-mode')),chMenu:null,chExpanded:true});break;
      case 'ch-earlier':update({chEarlier:true});requestAnimationFrame(()=>document.querySelector('.ch-log')?.scrollTo({top:0}));break;
      case 'ch-show-keys':
        update({chKeys:true,chExpanded:true,chMenu:null});
        requestAnimationFrame(()=>{const field=document.getElementById('ch-input');field?.focus({preventScroll:true});field?.setSelectionRange(field.value.length,field.value.length);});
        break;
      case 'ch-hide-keys':update({chKeys:false});break;
      case 'ch-camera':case 'ch-photo':
        if(attachmentCount(s)>=4||s.chUpload==='uploading')break;
        openSystem(s,ctx,act.slice(3));break;
      case 'ch-location-settings':update({chSystem:'settings',permissionKind:'location'});ctx.go('permission');break;
      case 'ch-enable-location':update({chSystem:null,locationGranted:true,jLocationGranted:true,locationDenied:false});ctx.back();break;
      case 'ch-location':openSystem(s,ctx,'location');break;
      case 'ch-pick':update({chPhotoChosen:!s.chPhotoChosen});break;
      case 'ch-mic':if(s.chMicAllowed)startRecording(s,ctx);else openSystem(s,ctx,'mic');break;
      case 'ch-perm-cancel':case 'ch-perm-deny':{
        const k=s.permissionKind,denied=act==='ch-perm-deny';
        const patch={chSystem:null,chMenu:null,chPhotoChosen:false};
        if(denied&&k==='save')patch.chSave='denied';
        else if(denied&&k==='location'){patch.locationGranted=false;patch.locationDenied=true;patch.jLocationGranted=false;}
        else if(denied)patch.chError=k==='mic'?'请允许麦克风访问，或继续打字。':'无法选择图片，请检查系统权限。';
        update(patch);ctx.back();break;
      }
      case 'ch-perm-allow':{
        const k=s.permissionKind||'photo';
        if(k==='photo'||k==='camera'){update({chSystem:k==='photo'?'picker':'camera',chPhotoChosen:false});break;}
        if(k==='mic'){update({chSystem:null,chMicAllowed:true});ctx.back();startRecording(s,ctx);break;}
        if(k==='save'){update({chSystem:null,chSaveAllowed:true,chSave:'saving'});ctx.back();reviewTimer(s,'chSave',ctx,650,{chSave:'saved'});break;}
        update({chSystem:null,locationGranted:true,jLocationGranted:true,locationDenied:false});ctx.back();break;
      }
      case 'ch-picked':{
        if(!s.chPhotoChosen)break;
        update({chCount:Math.min(4,attachmentCount(s)+1),chSystem:null,chPhotoChosen:false});
        ctx.back();pendingUpload(s,ctx);break;
      }
      case 'ch-upload':pendingUpload(s,ctx);break;
      case 'ch-voice-cancel':clearInterval(speechTimer);update({chVoice:null,chSeconds:0,chError:''});break;
      case 'ch-voice-done':
        clearInterval(speechTimer);update({chVoice:'recognizing'});
        reviewTimer(s,'chVoice',ctx,850,{chVoice:null,chExpanded:true,chDraft:[s.chDraft,'今天的阳光真好。'].filter(Boolean).join('\n')});break;
      case 'ch-reconcile':update({chPending:false,chError:''});ctx.notify('上次操作已核对');break;
      case 'ch-send':{
        const draftText=document.getElementById('ch-input')?.value??s.chDraft??'';
        if(!draftText.trim()&&!attachmentCount(s)||s.chPending||s.chVoice||['failed','uploading'].includes(s.chUpload))break;
        const patch={chLast:draftText.trim(),chSentPhoto:!!attachmentCount(s),chDraft:'',chCount:0,chUpload:null,chVoice:null,chError:'',chKeys:false,chMenu:null,chExpanded:false};
        if(s.chArt||document.querySelector('.ch-mode')){update({...patch,chArt:false,chImageJob:'pending'});reviewTimer(s,'chImageJob',ctx,1550,{chImageJob:'ready'});scrollEnd();}
        else startReply(s,ctx,patch);break;
      }
      case 'ch-stop':clearTimeout(responseTimer);update({chStream:'stopped'});scrollEnd();break;
      case 'ch-retry':startReply(s,ctx);break;
      case 'ch-no-draw':s.chTaskToken=++sequence;update({chImageJob:'cancelled'});scrollEnd();break;
      case 'ch-draw':case 'ch-redraw':update({chImageJob:'pending'});reviewTimer(s,'chImageJob',ctx,1400,{chImageJob:'ready'});scrollEnd();break;
      case 'ch-view':case 'ch-view-chat':update({chZoom:1,chSave:null,...(act==='ch-view-chat'?{viewerSrc:photo}:{})});ctx.go('viewer');break;
      case 'ch-zoom':update({chZoom:(s.chZoom||1)>1?1:2});break;
      case 'ch-save':
        if(s.chSave==='saving')break;
        if(!s.chSaveAllowed){openSystem(s,ctx,'save');break;}
        update({chSave:'saving'});reviewTimer(s,'chSave',ctx,600,{chSave:'saved'});break;
      case 'ch-settings':update({chSystem:'settings',permissionKind:'save'});ctx.go('permission');break;
      case 'ch-enable-save':update({chSaveAllowed:true,chSave:null,chSystem:null});ctx.back();break;
      case 'ch-delete-confirm':update({chDeleted:[...new Set([...(s.chDeleted||[]),s.chDeleteId||'base'])]});ctx.back();ctx.notify('已删除');break;
      default:{
        const [op,raw]=act.split(':');
        if(op==='ch-correct'||op==='ch-forget'){
          const i=Number(raw),m=memoryText[i];if(!m)return true;
          const draft=op==='ch-forget'?'请忘记这条记忆：'+m:i?'请核对这条旧版记忆：'+m:'关于你记得的“'+m.replace(/。$/,'')+'”，我想纠正一下：';
          returnToChat(s,ctx,{chDraft:draft,chExpanded:true,chKeys:false});break;
        }
        if(op==='ch-remove'){const count=Math.max(0,attachmentCount(s)-1);s.chTaskToken=++sequence;update({chCount:count,chUpload:count?'ready':null,chError:''});break;}
        if(op==='ch-key'){
          const text=s.chDraft||'';update({chDraft:raw==='delete'?Array.from(text).slice(0,-1).join(''):text+(raw==='enter'?'\n':raw==='space'?' ':raw),chKeys:true});break;
        }
        if(op==='ch-delete'){
          const [,kind,id]=act.split(':');update({chDeleteKind:kind,chDeleteId:id,chMenu:null,chKeys:false});ctx.go('deletechat');break;
        }
        return false;
      }
    }
    return true;
  };
  const dispatch=action=>window.Wanpet?.dispatch(action);
  document.addEventListener('focusin',e=>{
    if(e.target.id==='ch-input'&&!window.Wanpet?.state.chKeys&&!document.body.classList.contains('exporting')){
      dispatch('ch-show-keys');
    }
  });
  document.addEventListener('input',e=>{
    if(e.target.id!=='ch-input')return;
    const s=window.Wanpet?.state;
    if(!s)return;
    s.chDraft=e.target.value;
    const send=e.target.closest('.ch-compose')?.querySelector('.ch-send');
    if(send)send.disabled=!(e.target.value.trim()||attachmentCount(s))||!!s.chPending||!!s.chVoice||s.chUnavailable||['failed','uploading'].includes(s.chUpload);
  });
  let press;
  let blockClick=false;
  const clearPress=()=>{if(press?.timer)clearTimeout(press.timer);press=null;};
  document.addEventListener('pointerdown',e=>{
    const t=e.target.closest?.('[data-long-kind]');
    if(!t||e.button!==0)return;
    clearPress();press={x:e.clientX,y:e.clientY,t,timer:setTimeout(()=>{
      blockClick=true;dispatch('ch-delete:'+t.dataset.longKind+':'+t.dataset.turn);clearPress();
      setTimeout(()=>{blockClick=false;},600);
    },520)};
  });
  document.addEventListener('pointermove',e=>{if(press&&Math.hypot(e.clientX-press.x,e.clientY-press.y)>9)clearPress();});
  document.addEventListener('pointerup',clearPress);document.addEventListener('pointercancel',clearPress);
  document.addEventListener('click',e=>{if(blockClick){e.preventDefault();e.stopImmediatePropagation();blockClick=false;}},true);
  document.addEventListener('contextmenu',e=>{
    const t=e.target.closest?.('[data-long-kind]');
    if(!t)return;
    e.preventDefault();clearPress();dispatch('ch-delete:'+t.dataset.longKind+':'+t.dataset.turn);
  });
  document.addEventListener('keydown',e=>{
    const t=e.target.closest?.('[data-long-kind]');
    if(t&&['Delete','Backspace'].includes(e.key)){e.preventDefault();dispatch('ch-delete:'+t.dataset.longKind+':'+t.dataset.turn);}
    if(e.target.id==='ch-input'&&e.key==='Enter'&&(e.metaKey||e.ctrlKey)&&!e.isComposing){e.preventDefault();dispatch('ch-send');}
    if(e.key==='Escape'&&window.Wanpet?.state.chMenu){e.preventDefault();e.stopImmediatePropagation();dispatch('ch-dismiss');}
  },true);
  const touches=new Map();
  let zoomStart=null,pan=null;
  function fittedBounds(el,scale) {
    const img=el.querySelector('img'), iw=img?.naturalWidth||1, ih=img?.naturalHeight||1;
    const fit=Math.min(el.clientWidth/iw,el.clientHeight/ih);
    return {x:Math.max(0,(iw*fit*scale-el.clientWidth)/2),y:Math.max(0,(ih*fit*scale-el.clientHeight)/2)};
  }
  function setZoom(el,scale,x,y){
    const img=el.querySelector('img');
    if(!img)return;
    scale=Math.max(1,Math.min(4,scale));
    const bounds=fittedBounds(el,scale),cx=Math.max(-bounds.x,Math.min(bounds.x,x)),cy=Math.max(-bounds.y,Math.min(bounds.y,y));
    el.dataset.panX=cx;el.dataset.panY=cy;window.Wanpet.state.chZoom=scale;
    img.style.transform='translate('+cx+'px,'+cy+'px) scale('+scale+')';
  }
  document.addEventListener('dblclick',e=>{const b=e.target.closest?.('[data-zoom-surface]');if(b)setZoom(b,window.Wanpet.state.chZoom>1?1:2,0,0);});
  document.addEventListener('pointerdown',e=>{
    const b=e.target.closest?.('[data-zoom-surface]');if(!b)return;
    touches.set(e.pointerId,[e.clientX,e.clientY]);b.setPointerCapture?.(e.pointerId);
    const z=window.Wanpet?.state.chZoom||1;
    if(touches.size===2){const [a,c]=touches.values();zoomStart=[Math.hypot(a[0]-c[0],a[1]-c[1]),z];pan=null;}
    else pan=[e.clientX,e.clientY,Number(b.dataset.panX)||0,Number(b.dataset.panY)||0];
  });
  document.addEventListener('pointermove',e=>{
    const b=e.target.closest?.('[data-zoom-surface]');if(!b||!touches.has(e.pointerId))return;
    touches.set(e.pointerId,[e.clientX,e.clientY]);
    if(touches.size===2&&zoomStart){const [a,c]=touches.values();setZoom(b,zoomStart[1]*Math.hypot(a[0]-c[0],a[1]-c[1])/Math.max(1,zoomStart[0]),Number(b.dataset.panX)||0,Number(b.dataset.panY)||0);}
    else if(touches.size===1&&pan)setZoom(b,window.Wanpet.state.chZoom||1,pan[2]+e.clientX-pan[0],pan[3]+e.clientY-pan[1]);
  });
  function releaseZoom(e){touches.delete(e.pointerId);zoomStart=null;pan=null;}
  document.addEventListener('pointerup',releaseZoom);document.addEventListener('pointercancel',releaseZoom);

  /* Scroll to the newest turn on a board change, preserving an older-message request. */
  document.addEventListener('DOMContentLoaded',()=>{
    const surface=document.querySelector('#surface');
    if(!surface)return;
    new MutationObserver(()=>{
      const log=surface.querySelector('.ch-log');
      if(log&&!log.dataset.placed&&!window.Wanpet?.state.chEarlier){
        log.dataset.placed='true';
        const target=window.Wanpet?.state.chFocusThought&&log.querySelector('[data-turn="thought"]');
        if(target){
          log.scrollTop+=target.getBoundingClientRect().top-log.getBoundingClientRect().top-12;
          target.classList.add('ch-focused-thought');
          window.Wanpet.state.chFocusThought=false;
        }else log.scrollTop=log.scrollHeight;
      }
    }).observe(surface,{childList:true,subtree:true});
  });
  window.ChatCSS=`
.ch-page,.ch-view,.ch-system,.ch-camera,.ch-base{height:100%;min-height:0;width:100%;position:relative;display:flex;flex-direction:column;overflow:hidden;color:#31485a;background:#fffdf8;box-sizing:border-box}
.ch-page,.ch-view,.ch-system,.ch-camera{padding-top:42px;padding-bottom:11px}.phone[data-page=viewer] #systembar{color:#31485a}.phone[data-page=viewer] .gesture{background:#31485a}.ch-page *,.ch-view *,.ch-system *,.ch-camera *,.ch-base *{box-sizing:border-box}
.ch-page button,.ch-view button,.ch-system button,.ch-camera button,.ch-dialog button,.ch-permission button{font-family:inherit;cursor:pointer;touch-action:manipulation}
.ch-page button:disabled,.ch-view button:disabled,.ch-system button:disabled{cursor:default}
.ch-top,.ch-view>header,.ch-system>header{position:relative;display:grid;grid-template-columns:48px 1fr 48px;align-items:center;min-height:56px;padding:0 14px;border-bottom:1px solid #e2e9e7;flex-shrink:0;background:#fffdf8;z-index:1}
.ch-top h1,.ch-system h1{font-family:var(--kai,serif);text-align:center;font-size:23px;line-height:1.2;font-weight:500;letter-spacing:.03em;margin:0}
.ch-ib,.ch-action{padding:0;display:inline-flex;justify-content:center;align-items:center;color:#31485a;line-height:1.4;background:transparent;border:0;font:inherit}
.ch-ib,.ch-action{transition:transform 100ms ease-out,background 100ms ease-out}
.ch-ib:active:not(:disabled),.ch-action:active:not(:disabled){transform:translateY(1px)}
.ch-ib:focus-visible,.ch-action:focus-visible,.ch-msg:focus-visible,.ch-artprint:focus-visible{outline:2px solid #417386;outline-offset:1px}
.ch-ib{width:48px;height:48px;border-radius:50%;flex-shrink:0;position:relative}
.ch-ib svg{position:relative;z-index:1}.ch-ib:before{content:"";position:absolute;inset:6px;border-radius:50%;background:transparent}
.ch-top .ch-ib:before,.ch-view>header .ch-ib:before{border:1px solid #dce6e6;background:#fff}
.ch-body{min-height:0;flex:1;position:relative;overflow:hidden}
.ch-log{height:100%;overflow-y:auto;scrollbar-width:thin;scrollbar-color:#ccdeda transparent;overscroll-behavior:contain}
.ch-log-inner{padding:16px 20px 18px;min-height:100%;display:flex;flex-direction:column;gap:14px}
.ch-clock{display:flex;align-items:center;justify-content:center;gap:10px;color:#546b76;font-size:11px;letter-spacing:.07em;font-variant-numeric:tabular-nums;flex-shrink:0;margin:1px auto 6px}
.ch-clock span{width:17px;height:1px;background:#cedad9}.ch-earlier{align-self:center;height:38px;min-height:38px;position:relative;margin-top:-8px;font-size:12px;color:#566e78;text-decoration:underline;text-underline-offset:3px}
.ch-earlier:after{content:"";position:absolute;inset:-5px 0}
.ch-msg{position:relative;align-self:flex-start;max-width:84%;background:#fff;border:1px solid #dce5e6;padding:11px 15px;font-size:15px;line-height:1.62;border-radius:6px 20px 20px 20px;white-space:normal;overflow-wrap:anywhere;box-shadow:0 2px 0 rgba(49,72,90,.035);cursor:default}
.ch-focused-thought{outline:2px solid #90b8c1;outline-offset:2px}.ch-msg.me{align-self:flex-end;background:#dff1f6;border-color:#ccE6ed;border-radius:20px 6px 20px 20px}
.ch-msg.ch-thought{background:#fffaf2;border:1px dashed #ddcdb9;max-width:88%;color:#5a5148}
.ch-thought-mark{font-size:11px;letter-spacing:.06em;display:flex;align-items:center;gap:6px;color:#77644e;margin-bottom:3px}
.ch-msg small{display:block;color:#5b737c;line-height:1.65}
.ch-artprint{display:block;width:59%;max-width:222px;align-self:flex-start;margin:0 0 2px 2px;padding:6px;border:1px solid #dce5e4;background:#fff;border-radius:7px;box-shadow:0 3px 0 #edf0e9}
.ch-artprint img{display:block;width:100%;aspect-ratio:3/2;object-fit:cover;border-radius:3px}
.ch-attached{display:block;width:105px;border-radius:7px;margin-top:6px}
.ch-inline,.ch-reconcile{align-self:flex-start;min-height:48px;font-size:13px;text-decoration:underline;text-underline-offset:3px}
.ch-caret{display:inline-block;background:#7495a8;width:2px;height:15px;vertical-align:middle;margin-left:3px}
.ch-empty{height:100%;min-height:160px;display:flex;flex-direction:column;justify-content:center;align-items:center;color:#657d86;font-size:15px}
.ch-empty img{width:86px;height:68px;object-fit:contain;margin-bottom:7px}
.ch-image-task{align-self:flex-start;max-width:87%;min-width:160px;background:#f2f7f4;border:1px solid #d6e5df;border-radius:5px 20px 20px 20px;padding:13px}
.ch-image-task p{font-size:14px;line-height:1.55;margin:6px 0}.ch-drawing{color:#6a8d86;display:block}
.ch-taskbuttons{display:flex;align-items:center;gap:7px;flex-wrap:wrap}.ch-taskbuttons .ch-action{min-height:44px;font-size:13px;padding:0 11px}
.ch-blue{background:#bce7f1;color:#31485a;border:1px solid #9ccbd6;border-radius:17px;box-shadow:0 2px 0 #9fc7d1;font-weight:600}
.ch-foot{position:relative;z-index:2;flex-shrink:0;padding:5px 15px 18px;background:#fffdf8}
.ch-compose-host{position:relative;padding-top:47px}
.ch-pet{display:block;position:absolute;left:15px;top:0;width:76px;height:58px;object-fit:contain;object-position:center bottom}
.ch-compose{position:relative;z-index:1;border:1px solid #bad4d9;background:#fff;box-shadow:0 3px 0 #e2ecec;min-height:52px;border-radius:23px}
.ch-compose.slim,.ch-tools{display:flex;align-items:center;gap:1px;padding:0 3px}
.ch-compose textarea{resize:none;background:transparent;color:#31485a;border:0;outline:0;box-shadow:none;font-family:inherit;line-height:1.55;font-size:15px;min-width:0;max-width:100%;flex:1;display:block}
.ch-compose.slim textarea{height:31px;margin:7px 0;padding:4px 0}.ch-compose textarea::placeholder{color:#5a7381}
.ch-compose:focus-within{border-color:#6f9eb0}
.ch-compose.wide textarea{width:100%;padding:11px 15px 1px;height:64px}.ch-compose.wide{border-radius:19px}
.ch-tools i{flex:1}
.ch-send:before{background:#bce7f1;border:1px solid #9dcbd7}.ch-send:disabled:before{background:#e6eeee;border-color:#d2dfdf}.ch-send:disabled{color:#75878d}.ch-plus:before{background:#f0f5f5}
.ch-voice{color:#4d6977}.ch-mode{color:#365e6c;font-size:12px;border-radius:12px;background:#e7f4f7;padding:4px 8px;min-height:32px}
.ch-mode:after{content:"";position:absolute;inset:-8px 0}.ch-mode{position:relative}
.ch-feedback{font-size:12px;line-height:1.5;color:#884c45;padding:4px 8px;display:flex;align-items:center;gap:3px}
.ch-scrim{position:absolute;inset:0;z-index:3;background:rgba(53,76,91,.025)}
.ch-menu{position:absolute;background:#fff;border:1px solid #ccdbde;border-radius:18px;box-shadow:0 6px 15px rgba(48,70,78,.12);z-index:4;min-width:153px;overflow:hidden;padding:3px 0;animation:ch-appear 160ms ease-out both}
.ch-menu-add{bottom:calc(var(--ch-compose-h,52px) + 27px);left:17px}.ch-menu-more{top:48px;right:14px}
.ch-menu-item{width:100%;justify-content:flex-start;min-height:48px;padding:0 16px;gap:12px;font-size:15px}.ch-menu-item+button{border-top:1px solid #eaf0ef}.ch-menu-item:disabled{color:#849298}
.ch-previews{display:flex;gap:6px;padding:12px 12px 0}.ch-previews>div{width:55px;height:55px;position:relative;border:1px solid #d6e2e2;border-radius:8px}
.ch-previews img{width:100%;height:100%;object-fit:cover;border-radius:7px}
.ch-remove{position:absolute;right:-8px;top:-9px;width:38px;height:38px}.ch-remove:before{inset:7px;background:#fff;border:1px solid #d3dee1}.ch-remove:after{content:"";position:absolute;inset:-5px}.ch-remove svg{width:13px;height:13px}
.ch-upload,.ch-previews small{position:absolute;bottom:0;left:0;width:100%;padding:3px 0;color:#fff;background:#435864;border-radius:0 0 7px 7px;font-size:10px;text-align:center}
.ch-upload:after{content:"";position:absolute;inset:-8px 0 0}.ch-rec{display:flex;align-items:center;gap:6px;min-height:48px;padding:0 6px;background:#edf7f7;border:1px solid #cedfe2;border-radius:20px}
.ch-wave{letter-spacing:.03em;color:#4c8594}.ch-rec time{font-size:13px;color:#486776;font-variant-numeric:tabular-nums}.ch-rec-done{font-size:14px;font-weight:600;margin-left:auto;padding:0 10px;min-height:48px}
.ch-keys{background:#e3e8ec;color:#354b57;flex-shrink:0;padding:2px 3px 5px;display:grid;gap:5px}
.ch-keyrow{display:flex;gap:4px;justify-content:center}.ch-keyrow.ch-keycandidates{padding:2px 9px;align-items:center;color:#4e626e;font-size:12px;gap:16px}
.ch-keycandidates button{border:0;background:none;margin-left:auto;min-height:27px;color:inherit}.ch-key{flex:0 1 9.5%;height:33px;background:#fff;border-radius:5px;box-shadow:0 1px 0 #abb8c1;font-size:14px}.ch-keyrow:last-child .ch-key{flex:1}.ch-keyrow:last-child .ch-space{flex:3}
.ch-mem-scroll{min-height:0;overflow:auto;flex:1;padding:20px 19px 15px}
.ch-mem-intro{position:relative;display:flex;align-items:center;gap:15px;padding:9px 3px 20px;color:#4b6c7a}.ch-mem-intro svg{color:#86aab3}.ch-mem-intro p{font-size:13px;line-height:1.6;margin:0}
.ch-mem-scroll:has(>.ch-empty){display:flex;flex-direction:column}.ch-mem-scroll>.ch-empty{height:auto;flex:1}.ch-mem-list{border-top:1px solid #d6e2e1}.ch-mem{padding:18px 2px 3px;border-bottom:1px solid #d6e2e1}
.ch-mem-date{display:flex;align-items:center;gap:7px;font-size:12px;color:#536d78}.ch-mem p{font-family:var(--kai,serif);font-size:20px;margin:9px 0 1px;line-height:1.5}
.ch-mem>div:last-child{display:flex;gap:10px}.ch-mem .ch-action{min-height:48px;padding-right:8px;font-size:13px;color:#396779;text-decoration:underline;text-underline-offset:3px}
.ch-mem-page footer{padding:12px 20px 19px}.ch-mem-page footer button{width:100%;min-height:48px;font-size:15px}.ch-mem-note{color:#934942}
.ch-view{background:#f0f2ed}.ch-view>header{display:flex;justify-content:flex-start;background:transparent;border-bottom:0}.ch-image-stage{flex:1;min-height:0;position:relative;overflow:hidden;touch-action:none;display:flex;align-items:center;justify-content:center;color:#73848c}
.ch-image-stage img{width:100%;height:100%;object-fit:contain;user-select:none}.ch-view footer{text-align:center;padding:14px 15px 21px;min-height:81px}.ch-view footer>div{display:flex;justify-content:center;gap:12px}.ch-view footer .ch-ib:before{background:#fff;border:1px solid #d2dede}.ch-view footer .ch-ib:last-child:before{background:#bce7f1;border-color:#a7cdd4}.ch-view footer p{font-size:13px;margin:7px 0 0}.ch-view footer .ch-action{min-height:48px;text-decoration:underline;color:#3f6676}
.ch-overlay{position:absolute;inset:0;background:rgba(37,54,67,.28);z-index:5;display:flex;align-items:center;justify-content:center;padding:20px}
.ch-dialog,.ch-permission{width:100%;max-width:287px;background:#fcfdfc;border-radius:19px;text-align:center;overflow:hidden;box-shadow:0 12px 36px rgba(35,58,70,.12);color:#2e434c}
.ch-dialog h2,.ch-permission h2{font-size:18px;line-height:1.38;margin:22px 18px 7px;font-weight:650}
.ch-dialog p,.ch-permission p{font-size:14px;line-height:1.55;margin:0 23px 19px}
.ch-dialog>div,.ch-perm-actions{display:flex;border-top:1px solid #d6dddc}.ch-dialog .ch-action,.ch-perm-actions .ch-action{height:48px;flex:1;border-right:1px solid #d6dddc;font-size:15px;font-weight:560;color:#2c637f}.ch-dialog .ch-action:last-child,.ch-perm-actions .ch-action:last-child{border:0}
.ch-dialog .ch-danger{color:#a63d42}.ch-perm-icon{width:50px;height:50px;background:#e4eff3;border-radius:13px;display:grid;place-items:center;margin:21px auto 0;color:#4e7785}.ch-permission h2{margin-top:12px}
.ch-permission.android{max-width:306px;border-radius:27px;background:#f1f4f4}.ch-permission.android .ch-perm-actions{padding:0 15px 15px;flex-direction:column-reverse;border-top:0;gap:5px}.ch-permission.android .ch-action{border:0;min-height:45px;border-radius:24px;background:#fff}.ch-permission.android .ch-perm-allow{background:#d6e7eb}
.ch-system{background:#f6f8f9}.ch-system>header{grid-template-columns:56px 1fr 56px}.ch-system header .ch-action{min-height:48px;font-size:14px;color:#275f80}.ch-system h1{font-size:18px;font-family:inherit}
.ch-picker{padding:10px;display:grid;grid-template-columns:repeat(3,1fr);gap:3px;align-items:start}.ch-pick-thumb{position:relative;border:0;padding:0;aspect-ratio:1;background:#dfe9e9}.ch-pick-thumb img{width:100%;height:100%;object-fit:cover}.ch-pick-thumb b{position:absolute;bottom:4px;right:4px;display:grid;place-items:center;width:22px;height:22px;border-radius:50%;background:#397995;color:#fff}
.ch-camera{background:#19272c;color:white}.ch-camera header{padding:0 14px}.ch-camera .ch-ib,.ch-camera .ch-action{color:white}.ch-camera>img{flex:1;width:100%;height:0;object-fit:contain}.ch-camera footer{display:flex;align-items:center;justify-content:space-between;padding:16px 22px 27px}.ch-camera .ch-action{min-height:48px;font-size:14px}.ch-camera .ch-shutter{border:2px solid #fff;border-radius:28px;padding:0 18px}.ch-settings{padding:20px}.ch-settings h2{font-size:18px}.ch-settings button{display:flex;width:100%;min-height:48px;background:white;border-bottom:1px solid #d4dfdf;justify-content:flex-start;padding-left:12px}
@keyframes ch-appear{from{transform:translateY(4px);opacity:.4}to{transform:translateY(0);opacity:1}}
#phone.large .ch-msg,#phone.large .ch-compose textarea,#phone.large .ch-menu-item{font-size:18px}
#phone.large .ch-top{min-height:62px}#phone.large .ch-foot{padding-left:11px;padding-right:11px}
.reduced .ch-menu,body.exporting .ch-menu{animation:none}.reduced .ch-ib,.reduced .ch-action{transition:none}.reduced .ch-ib:active,.reduced .ch-action:active{transform:none}
@media(prefers-reduced-motion:reduce){.ch-menu{animation:none}.ch-ib,.ch-action{transition:none}}
@media(max-height:740px){.ch-foot{padding-bottom:10px}.ch-key{height:28px}}
`;
})();
