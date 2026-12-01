/* Wanpet's native care, travel and mailbox routes; fixtures only. */
(() => {
  'use strict';

  const smallItems = {
    food: { name: '旅行食物', short: '食物', art: 'travel-food', stock: 3 },
    water: { name: '旅行用品', short: '水壶', art: 'travel-water', stock: 2 }
  };
  const letters = {
    forest: { name: '林间来信', art: 'forest', date: '11.20', location: '林间', detail: '穿过树影，风带着草木的气息。把这一小段安静，也带回家。' },
    stream: { name: '溪边的午后', art: 'stream', date: '11.16', location: '溪边', detail: '溪水绕过石头，留下细细的声音。路边的风景，值得慢慢看。' },
    meadow: { name: '草地上的风', art: 'meadow', date: '11.12', location: '草地', detail: '草地上的白色小花，轻轻点着头。今天也有许多小小的美好。' }
  };
  const stock = (s, id) => s.jStock?.[id] ?? smallItems[id].stock;
  const selected = s => s.jPacked ?? [];
  const image = (name, alt = '', cls = '') => '<img class="j-image ' + cls + '" src="assets/' + name + '.png" alt="' + alt + '" draggable="false">';
  const pathIcon = (name, size = 20) => {
    const lines = {
      paw: '<ellipse cx="5.2" cy="9.3" rx="1.8" ry="2.5" transform="rotate(-25 5.2 9.3)"/><ellipse cx="10" cy="5.8" rx="1.8" ry="2.5"/><ellipse cx="15.4" cy="6.4" rx="1.8" ry="2.5" transform="rotate(15 15.4 6.4)"/><ellipse cx="19.2" cy="10.8" rx="1.7" ry="2.4" transform="rotate(25 19.2 10.8)"/><path d="M6.5 15.4c2-3.7 3.3-5.1 5.5-4.8 2.1.2 3.4 2.8 5.1 5.1 1.3 1.8 1.2 4.4-1 4.7-1.8.3-2.8-.8-4.7-.9-1.8-.1-3.6.9-4.9.1-1.3-.8-.9-2.9 0-4.2Z"/>',
      bag: '<path d="M6.1 9.1h11.8l1.9 10a1.4 1.4 0 0 1-1.4 1.8H5.6a1.4 1.4 0 0 1-1.4-1.8l1.9-10ZM9 9.2V6a3 3 0 0 1 6 0v3.2"/><path d="M8 13.4c2.4 2 5.4 2 8 0"/>',
      book: '<path d="M4 5.2c3.3-1 5.7-.5 8 1.1 2.3-1.6 4.7-2.1 8-1.1V19c-3.3-.8-5.6-.4-8 1.1-2.4-1.5-4.7-1.9-8-1.1V5.2ZM12 6.4v13.4"/>',
      arrow: '<path d="M4.5 12H19m-5.4-5.4L19 12l-5.4 5.4"/>',
      check: '<path d="m5 12 4 4.4 10-10"/>',
      sun: '<circle cx="12" cy="12" r="3.6"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2m15 0h2M5.3 5.3l1.6 1.6m10.2 10.2 1.6 1.6m0-13.4-1.6 1.6M6.9 17.1l-1.6 1.6"/>',
      water: '<path d="M12 2.9c-1.8 3.1-7 8.4-7 12.4a7 7 0 0 0 14 0c0-4-5.2-9.3-7-12.4Zm-3.7 12c0 2 1 3.4 2.8 3.7"/>',
      heart: '<path d="M12 20s-8.4-5-8.4-11.2c0-4.8 5.6-6.3 8.4-2.2 2.9-4.1 8.4-2.6 8.4 2.2C20.4 15 12 20 12 20Z"/>',
      leaf: '<path d="M5.6 18.9c-4.2-7.1 1.1-13.9 13.8-14.1-.5 10.3-5.3 17.1-13.8 14.1ZM4.2 21l11.4-12"/>',
      clock: '<circle cx="12" cy="12" r="8.4"/><path d="M12 7.5V12l3.1 1.9"/>',
      mail: '<rect x="2.9" y="5" width="18.2" height="14" rx="2.4"/><path d="m4.1 6.8 7.9 6.1 8-6.1"/>'
    };
    return '<svg width="'+size+'" height="'+size+'" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round">'+(lines[name] || lines.paw)+'</svg>';
  };
  const act = (label, action, cls = '', options = '') => '<button type="button" class="j-btn '+cls+'" data-act="'+action+'" '+options+'>'+label+'</button>';
  const muted = label => '<p class="j-note">'+label+'</p>';
  const note = label => '<div class="j-alert" role="status">'+label+'</div>';
  const title = (name, after = '') => '<div class="j-title"><h3>'+name+'</h3>'+after+'</div>';
  const tag = (label, tone = '') => '<span class="j-tag '+tone+'">'+label+'</span>';
  const section = (heading, body, after = '') => '<section class="j-section">'+title(heading, after)+body+'</section>';
  const itemRow = (label, info, action, icon) => act('<span class="j-rowicon">'+pathIcon(icon)+'</span><span class="j-grow"><b>'+label+'</b>'+(info ? '<small>'+info+'</small>' : '')+'</span>'+pathIcon('arrow',17), action,'j-row');
  const formatDate = value => '2026 年 '+Number(value.split('.')[0])+' 月 '+Number(value.split('.')[1])+' 日';
  const stamp = (place, date) => '<div class="j-postmark" aria-hidden="true"><span>丸宠邮局</span><b>'+date+'</b><i>'+place+'</i></div>';
  const wrap = body => '<div class="j-view">'+body+'</div>';
  const page = (name, body, dock, back='back') => window.UI.page(name,wrap(body),back)+(dock?window.UI.dock(dock):'');
  const sheet = (name, body, dock, back='back') => window.UI.sheet(name,wrap(body),back)+(dock?window.UI.dock(dock):'');
  const action = (label, id, disabled=false, secondary=false) => window.UI.btn(label,id,secondary?'secondary':'primary',disabled?'disabled aria-disabled="true"':'');
  const dots = (n, max=3) => '<span class="j-dots" aria-hidden="true">'+Array.from({length:max},(_,i)=>'<i class="'+(i<n?'on':'')+'"></i>').join('')+'</span>';
  const cat = () => image('chat-cat','小丸','j-cat');
  const postcard = (letter, large=false) => '<div class="j-print '+(large?'large':'')+'">'+image(letter.art,letter.name)+'<div class="j-printfoot"><span>'+letter.location+'</span><i></i><time>'+letter.date+'</time></div></div>';
  const disabledAttr = yes => yes ? 'disabled aria-disabled="true"' : '';

  function care(s) {
    const resourcesAbsent=s.jNoLife;
    const away=['travel','checking','ready','claiming'].includes(s.jTrip);
    const locked=resourcesAbsent||away||s.jOffline||s.jPending;
    const food=s.jFood??1, water=s.jWater??1, clean=s.jClean??false, occupied=s.jOccupied;
    const metric=(label,value,cls)=>'<div class="j-meter"><small>'+label+'</small><b>'+(resourcesAbsent?'—':value+'<sup>%</sup>')+'</b><span><i class="'+cls+'" style="width:'+(resourcesAbsent?0:value)+'%"></i></span></div>';
    const profile=act('<span class="j-catwell">'+cat()+'</span><span class="j-grow"><b class="j-petname">小丸</b><small>'+ (away?'出门旅行中':'在小屋 · 悠闲自在')+'</small></span><span class="j-arrow">'+pathIcon('arrow',18)+'</span>','go:profile','j-petline','aria-label="认识这位小伙伴，小丸"');
    const top=profile+'<div class="j-vitals">'+metric('健康',82,'health')+metric('活力',77,'energy')+metric('饱腹度',64,'full')+'</div>';
    const thing=(label,description,id,cta,off,icon)=>'<div class="j-careline"><span class="j-rowicon">'+pathIcon(icon)+'</span><span class="j-grow"><b>'+label+'</b><small>'+description+'</small></span>'+act(cta,id,'j-small',disabledAttr(off))+'</div>';
    const priv=resourcesAbsent?'记录待更新':null;
    const facilities=section('添一点吃喝','<div class="j-foodcard">'+image('travel-food','', 'j-feedart')+'<div><h4>食盆</h4><p>'+(priv??('还有 '+food+' 份'))+'</p>'+dots(food)+'</div></div><div class="j-actions">'+act('添一份基础口粮','j-feed','j-small active',disabledAttr(locked||food>=3))+act('用一份背包食物','j-inventory-feed','j-small',disabledAttr(locked||food>=3))+'</div>'+muted('背包食物会扣除 1 份旅行食物。')+thing('清水碗',priv??('还有 '+water+' 份'),'j-water','添满清水',locked||water===3,'water')+thing('猫砂盆',priv??(occupied?'它正在使用':clean?'干净程度 100%':'已使用 1 次'),'j-clean',clean?'已经干净':'清理',locked||clean||occupied,'leaf'));
    const legacy=s.jLegacy?section('一起做点小事','<div class="j-actions">'+act('邀请它看书','j-invite','j-small',disabledAttr(locked))+act('邀请它休息','j-invite','j-small',disabledAttr(locked))+'</div>'+title('软垫的位置')+'<div class="j-actions">'+['窗边亮处','安静角落'].map((name,i)=>act(name,'j-cushion:'+i,'j-small '+((s.jCushion??0)===i?'active':''),disabledAttr(locked||(s.jCushion??0)===i))).join('')+'</div>'):itemRow('去和它聊聊','想一起看书或休息，可以告诉它。','go:chat','paw');
    const links=itemRow('最近的小事与新表达','','go:journal','book')+itemRow(away?(s.jTrip==='ready'?'领取归来礼物':'查看旅途'):'准备下一段旅途','','go:trip','bag');
    return sheet('照料',top+(locked?note(away?'它在旅途中，回家后再照料。':s.jOffline?'暂时离线，重新连接后可以照料。':s.jPending?'上一项照料尚待确认。':'新的照顾记录还没送到。'):'')+facilities+legacy+links,'care');
  }

  function profile(s) {
    const missing=s.jNoProfile;
    return sheet('认识这位小伙伴',(missing?'<div class="j-blank">'+pathIcon('paw',40)+'<h3>资料还没送到</h3>'+muted('小屋更新后，再来认识它。')+'</div>':'<div class="j-profile"><div class="j-profileart">'+cat()+'</div><h2>小丸</h2><p>喜欢在窗边晒太阳的三花猫。</p></div>'+section('性情',itemRowText('leaf','它对新事物有些好奇。')+itemRowText('heart','喜欢和你待在一起。'))+muted('想换个称呼，或纠正它记错的事，就直接告诉它。'))+action('在聊天里认识它','go:chat'));
  }
  function itemRowText(icon,text) {return '<div class="j-line">'+pathIcon(icon,18)+'<p>'+text+'</p></div>';}

  function journal(s) {
    const events=[['15:24','在窗台边晒了一会儿太阳。'],['12:08','喝完水，在软垫上打了个盹。'],['09:16','趴在小桌旁，翻了翻书。']];
    const state=s.jJournal??'ready';
    const body=state==='ready'?'<div class="j-logdate"><b>十一月二十日</b><span>星期五</span></div>'+events.map(e=>'<div class="j-event"><time>'+e[0]+'</time><i></i><p>'+e[1]+'</p></div>').join('')+section('新的表达','<div class="j-expression">'+cat()+'<div><b>好奇地抬起头</b><small>已准备好，下次聊天时可以用到。</small></div></div>'):'<div class="j-blank">'+pathIcon('book',36)+muted({empty:'先陪它待一会儿，发生过的小事会留在这里。',loading:'正在读取生活记录…',error:'生活记录暂时没送到，请稍后再来看看。'}[state])+'</div>';
    return sheet('它的小日子','<div class="j-caption">'+pathIcon('clock',15)+'最近 48 小时</div>'+body+action('和它聊聊','go:chat'));
  }

  function weather(s) {
    const synced=!!s.locationGranted, denied=!!s.locationDenied&&!synced;
    const info = s.jWeather??'fresh';
    const status=synced?{fresh:'晴 · 16°C',stale:'晴 · 16°C',disabled:'天气服务暂未开启',unavailable:'天气暂不可用'}[info]:'城市授权后显示天气';
    const panel='<div class="j-weather"><div class="j-weather-top"><span>11 月 20 日 · 星期五</span>'+pathIcon('clock',17)+'</div><b>09:41</b><div class="j-weathersun">'+pathIcon('sun',68)+'</div><h3>'+(synced?'上海':'尚未同步城市')+'</h3><p>'+status+'</p>'+(synced?muted('资料时间 09:30'+(info==='stale'?' · 待更新':'')):'')+'</div>';
    const message=s.jLocationPending?note('上次环境设置尚未确认。'):denied?note('定位没有获准。请在系统设置中允许使用位置后重试。'):'';
    return sheet('一起感受今天',panel+muted('仅在你点击时获取前台位置，用来识别所在城市。')+message+(s.jLocationPending?action('核对上次环境设置','j-loc-check'):synced?action('停止同步城市天气','j-loc-stop',false,true):action('授权并同步所在城市','ch-location'))+(denied?action('打开系统设置','ch-location-settings',false,true):''));
  }

  function bag(s) {
    const pack=selected(s), active=['travel','checking','ready','claiming'].includes(s.jTrip);
    const conflict=pack.some(id=>stock(s,id)<=0), pending=s.jPending||s.jDeparting;
    const slots=[0,1].map(i=>pack[i]?'<div class="j-slot full">'+image(smallItems[pack[i]].art,'')+'<span>'+smallItems[pack[i]].short+'</span></div>':'<div class="j-slot"><i>+</i><span>空位 '+(i+1)+'</span></div>').join('');
    const options=Object.entries(smallItems).map(([id,item])=>{
      const checked=pack.includes(id), count=stock(s,id);
      return act('<span class="j-check">'+(checked?pathIcon('check',13):'')+'</span>'+image(item.art,item.short)+'<b>'+item.short+'</b><small>'+(count?'拥有 '+count+' 份':'已用完')+'</small>', 'j-pack:'+id, 'j-pick '+(checked?'selected':''),'role="checkbox" aria-checked="'+checked+'" '+disabledAttr(pending||(!count&&!checked)));
    }).join('');
    const message=conflict?'物品数量已更新，请取出已用完的物品。':s.jOffline?'暂时离线，连接后可以出发。':s.jPending?'上次出发尚待确认。':active?'小猫已有一段旅途，回来后再出发。':'';
    const hero='<div class="j-baghero">'+image('trip-bag','布行囊')+'<div><small>已装好</small><strong>'+pack.length+'<span> / 2 件</span></strong></div></div>';
    return sheet('带一点心意',hero+'<div class="j-slots">'+slots+'</div>'+section('小物件托盘','<div class="j-picks">'+options+'</div>', '<small>每种带 1 份</small>')+(message?note(message):'')+action(s.jDeparting?'正在准备出门…':active?'已有旅途，暂不能出发':'带好行囊，出发','j-depart',!pack.length||conflict||active||pending||s.jOffline),'bag');
  }

  function trip(s) {
    const state=s.jTrip??'idle';
    if(state==='idle'){
      return sheet('门外，还有些风景','<div class="j-triphero">'+image('trip-bag','旅行布包')+'<h2>远方还在等它</h2>'+muted('行囊备好后，就可以出发看看。')+'</div>'+action('整理行囊','go:bag'));
    }
    if(['ready','claiming'].includes(state)){
      return sheet('听，是回家的声音','<div class="j-triphero">'+image('trip-envelope','小猫带回的信')+'<h2>小猫回来了</h2>'+muted('风景和故事都装好了，一起打开看看吧。')+'</div>'+(s.jPending?note('上次领取尚待确认。'):'')+action(state==='claiming'?'正在打开…':'打开带回的礼物','j-claim',state==='claiming'||s.jOffline||s.jPending));
    }
    return sheet('在路上，慢慢来',postcard(letters.forest,true)+'<div class="j-route"><span>小屋</span><i></i>'+pathIcon('paw',21)+'<i></i><span>林间</span></div><div class="j-triptext"><h2>'+(state==='checking'?'正在确认归来状态…':'正在旅行')+'</h2>'+muted(state==='checking'?'小屋正在等待旅途消息。':'约 24 分钟后归来')+'</div>'+action(s.jRefresh?'正在查看…':'查看最新状态','j-trip-refresh',s.jRefresh,true));
  }

  function reward(s) {
    const empty=!!s.jNoReward;
    return sheet('它带着回忆回来了',(empty?'<div class="j-blank">'+pathIcon('mail',35)+muted('已经收好的回忆，可以去相册查看。')+'</div>':'<div class="j-reveal">'+postcard(letters.forest,true)+stamp('林间','11.20')+'</div>'+title('林间来信',tag('× 1'))+'<div class="j-supply">'+image('travel-water','水壶')+'<b>旅行用品</b><span>× 1</span></div>'+muted('已收进相册，好好留着。'))+action('翻开相册','go:collection'));
  }

  function collection(s) {
    const souvenir=s.jTab==='souvenirs', mode=s.jMailbox??'ready';
    const tabs='<div class="j-tabs" role="tablist" aria-label="信箱分类">'+['明信片','纪念品'].map((name,i)=>act(name,'j-tab:'+i,'j-tab '+(Number(souvenir)===i?'current':''),'role="tab" aria-selected="'+(Number(souvenir)===i)+'"')).join('')+'</div>';
    const emptymessage=mode==='error'?'明信片暂时未能同步。':mode==='loading'?'正在读取明信片…':souvenir?'旅途带回的小小纪念，会收在这里。':'第一张明信片，还在路上';
    let body;
    if(mode==='empty'||(!souvenir&&['loading','error'].includes(mode))){
      body='<div class="j-blank">'+image(souvenir?'travel-bundle':'trip-envelope','')+'<h3>'+emptymessage+'</h3></div>'+(!souvenir&&mode==='empty'?action('为下一段旅途整理行囊','go:bag'):'');
    }else if(souvenir){
      body='<div class="j-grid">'+Object.entries(smallItems).map(([id,item])=>act('<div class="j-object">'+image(item.art,item.short)+'</div><b>'+item.name+'</b><small>11.16 · 1 份</small>','j-detail:'+id,'j-collect')).join('')+'</div>';
    }else{
      const cover=act('<div class="j-feature">'+postcard(letters.forest,true)+stamp('林间','11.20')+'</div><div class="j-title"><h2>林间来信</h2>'+pathIcon('arrow',19)+'</div><small>出行日期 · 11 月 20 日</small>','j-detail:forest','j-featurebutton');
      const grid='<div class="j-grid">'+['stream','meadow'].map(id=>act(postcard(letters[id])+'<b>'+letters[id].name+'</b><small>11 月 '+Number(letters[id].date.split('.')[1])+' 日</small>','j-detail:'+id,'j-collect')).join('')+'</div>';
      body=cover+section('按主题收藏',grid)+(s.jMoreLetters?'<div class="j-older">'+act(postcard(letters.forest)+'<b>林间来信</b><small>11 月 8 日</small>','j-detail:older','j-collect')+'</div>':action('查看更多明信片','j-more',false,true));
    }
    return page('旅行信箱',tabs+body,'collection');
  }

  function detail(s) {
    const id=s.jDetail??'forest', object=smallItems[id], original=letters[id]??letters.forest;
    const letter=id==='older'?{...original,date:'11.08'}:original;
    const content=object?'<div class="j-object large">'+image(object.art,object.name)+'</div><p class="j-detaildate">首次收藏 · 2026 年 11 月 16 日</p>':(s.jPainting?postcard(letter,true):id==='forest'||id==='older'?act(postcard(letter,true),'j-full:'+letter.art,'j-featurebutton','aria-label="查看'+letter.name+'原图"'):postcard(letter,true))+'<div class="j-letterline"><span></span>'+pathIcon('mail',20)+'<span></span></div><p class="j-lettercopy">'+letter.detail+'</p><p class="j-detaildate">'+(id==='forest'||id==='older'?'出行日期':'首次收藏')+' · '+formatDate(letter.date)+'</p>'+(s.jPainting?note('明信片绘制中'):'');
    return page(object?.name??letter.name,content,'collection');
  }

  window.JourneyViews={care,profile,journal,weather,bag,trip,reward,collection,detail};
  window.journeyAction=(id,s,ctx)=>{
    if(!id.startsWith('j-'))return false;
    const [cmd,value]=id.split(':');
    const goWith=(key,props)=>{Object.assign(s,props);ctx.go(key);};
    const update=fields=>ctx.update(fields);
    const notify=message=>ctx.notify(message);
    switch(cmd){
      case 'j-feed': case 'j-inventory-feed':{
        if((s.jFood??1)>=3)return true;
        if(cmd==='j-inventory-feed'&&!stock(s,'food')){notify('背包里的旅行食物已用完。');return true;}
        const props={jFood:(s.jFood??1)+1};
        if(cmd==='j-inventory-feed')props.jStock={...s.jStock,food:stock(s,'food')-1};
        update(props);notify('已经添好口粮。');break;
      }
      case 'j-water':update({jWater:3});notify('清水添满了。');break;
      case 'j-clean':update({jClean:true});notify('猫砂盆收拾好了。');break;
      case 'j-invite':notify('已邀请小丸，它会按自己的状态决定。');break;
      case 'j-cushion':update({jCushion:Number(value)});break;
      case 'j-loc-check':update({jLocationPending:false});notify('城市设置已核对。');break;
      case 'j-loc-stop':update({locationGranted:false,locationDenied:false});notify('已停止同步城市天气。');break;
      case 'j-pack':{
        if(!smallItems[value]||s.jPending||s.jDeparting)return true;
        const pack=selected(s);
        if(!pack.includes(value)&&(!stock(s,value)||pack.length===2))return true;
        update({jPacked:pack.includes(value)?pack.filter(i=>i!==value):[...pack,value]});break;
      }
      case 'j-depart':{
        const pack=selected(s);
        if(!pack.length||s.jDeparting||s.jPending||s.jOffline||pack.some(i=>stock(s,i)<1)||['travel','checking','ready','claiming'].includes(s.jTrip))return true;
        update({jDeparting:true});
        setTimeout(()=>{
          if(!s.jDeparting)return;
          const remaining={...s.jStock};
          pack.forEach(i=>{remaining[i]=stock(s,i)-1;});
          goWith('trip',{jDeparting:false,jPacked:[],jStock:remaining,jTrip:'travel',jTravelUntil:Date.now()+6000});
        },430);break;
      }
      case 'j-trip-refresh':{
        if(s.jRefresh)return true;
        if(s.jOffline){notify('暂时离线，请稍后再试。');break;}
        const stage=s.jTrip;
        update({jRefresh:true});
        setTimeout(()=>{
          if(!s.jRefresh)return;
          const elapsed=Date.now()>=(s.jTravelUntil??0);
          update({jRefresh:false,jTrip:stage==='checking'?'ready':elapsed?'checking':'travel'});
        },420);break;
      }
      case 'j-claim':
        if(s.jTrip!=='ready'||s.jPending||s.jOffline)return true;
        update({jTrip:'claiming'});
        setTimeout(()=>{if(s.jTrip==='claiming')goWith('reward',{jTrip:'idle',jNoReward:false,jTab:'postcards',jMailbox:'ready'});},450);
        break;
      case 'j-tab':update({jTab:value==='1'?'souvenirs':'postcards'});break;
      case 'j-more':update({jMoreLetters:true});break;
      case 'j-detail':goWith('detail',{jDetail:value,jPainting:false});break;
      case 'j-full':goWith('viewer',{viewerSrc:'assets/'+value+'.png'});break;
      default:return false;
    }
    return true;
  };

  window.journeyCases=[
    ['care','care','照料 · 小丸在家',{}],
    ['care-restricted','care','照料 · 满碗与设施占用',{jFood:3,jWater:3,jOccupied:true}],
    ['care-offline','care','照料 · 断线',{jOffline:true}],
    ['care-record','care','照料 · 缺少记录',{jNoLife:true}],
    ['care-pending','care','照料 · 等待写入确认',{jPending:true}],
    ['care-away','care','照料 · 旅行期间',{jTrip:'travel'}],
    ['care-cushion','care','照料 · 活动邀请与软垫',{jLegacy:true}],
    ['profile','profile','宠物资料',{}],
    ['profile-empty','profile','宠物资料 · 等待更新',{jNoProfile:true}],
    ['journal','journal','生活记录',{}],
    ['journal-empty','journal','生活记录 · 空',{jJournal:'empty'}],
    ['journal-loading','journal','生活记录 · 读取中',{jJournal:'loading'}],
    ['journal-error','journal','生活记录 · 同步失败',{jJournal:'error'}],
    ['weather','weather','城市天气 · 已同步',{locationGranted:true}],
    ['weather-unset','weather','城市天气 · 初次授权',{}],
    ['weather-denied','weather','城市天气 · 定位被拒',{locationDenied:true}],
    ['weather-pending','weather','城市天气 · 写入核对',{jLocationPending:true}],
    ['weather-stale','weather','城市天气 · 资料待更新',{locationGranted:true,jWeather:'stale'}],
    ['weather-disabled','weather','城市天气 · 服务未开启',{locationGranted:true,jWeather:'disabled'}],
    ['weather-unavailable','weather','城市天气 · 服务暂不可用',{locationGranted:true,jWeather:'unavailable'}],
    ['bag','bag','行囊 · 空位',{}],
    ['bag-packed','bag','行囊 · 一个物件',{jPacked:['food']}],
    ['bag-full','bag','行囊 · 已装满',{jPacked:['food','water']}],
    ['bag-stock','bag','行囊 · 库存变化',{jPacked:['water'],jStock:{water:0}}],
    ['bag-unavailable','bag','行囊 · 物品用完',{jStock:{water:0,food:0}}],
    ['bag-pending','bag','行囊 · 出发待确认',{jPacked:['food'],jPending:true}],
    ['bag-offline','bag','行囊 · 离线',{jPacked:['food'],jOffline:true}],
    ['bag-away','bag','行囊 · 已有旅途',{jTrip:'travel'}],
    ['bag-starting','bag','行囊 · 准备出门',{jPacked:['food'],jDeparting:true}],
    ['trip','trip','旅行 · 未出发',{}],
    ['trip-away','trip','旅行 · 在路上',{jTrip:'travel'}],
    ['trip-await','trip','旅行 · 到时待确认',{jTrip:'checking'}],
    ['trip-ready','trip','旅行 · 归来待领',{jTrip:'ready'}],
    ['trip-claim','trip','旅行 · 领取中',{jTrip:'claiming'}],
    ['reward','reward','旅途归来 · 领取结果',{}],
    ['reward-empty','reward','旅途归来 · 已收好',{jNoReward:true}],
    ['collection','collection','旅行信箱 · 明信片',{}],
    ['collection-more','collection','旅行信箱 · 历史明信片',{jMoreLetters:true}],
    ['collection-souvenirs','collection','旅行信箱 · 纪念品',{jTab:'souvenirs'}],
    ['collection-empty','collection','旅行信箱 · 明信片空页',{jMailbox:'empty'}],
    ['collection-empty-items','collection','旅行信箱 · 纪念品空页',{jTab:'souvenirs',jMailbox:'empty'}],
    ['collection-loading','collection','旅行信箱 · 正在同步',{jMailbox:'loading'}],
    ['collection-error','collection','旅行信箱 · 同步失败',{jMailbox:'error'}],
    ['detail','detail','明信片详情 · 林间来信',{jDetail:'forest'}],
    ['detail-theme','detail','主题明信片详情',{jDetail:'stream'}],
    ['detail-painting','detail','明信片详情 · 绘制中',{jDetail:'forest',jPainting:true}],
    ['detail-item','detail','纪念品详情',{jDetail:'water'}]
  ].map(([id,page,title,state])=>({id,page,title,state}));

  window.JourneyCSS=`
.j-view{--j-ink:#304b56;--j-muted:#506a72;--j-blue:#d9edf0;--j-line:#d9e5e2;--j-serif:var(--kai,"Kaiti SC",serif);color:var(--j-ink);display:flex;flex-direction:column;gap:16px;min-width:0;padding-bottom:9px;font-size:15px;line-height:1.48}
.phone.large .j-view{font-size:18px}.phone.large .j-view small,.phone.large .j-note,.phone.large .j-caption{font-size:15px}.phone.large .j-view h3{font-size:22px}.phone.large .j-small,.phone.large .j-row b,.phone.large .j-careline b,.phone.large .j-event p{font-size:17px}.phone.large .j-grid{grid-template-columns:1fr}
.j-view *{box-sizing:border-box}
.j-view h2,.j-view h3,.j-view h4,.j-view p{margin:0}
.j-view h2,.j-view h3,.j-view h4,.j-petname,.j-collect>b{font-family:var(--j-serif);font-weight:600;letter-spacing:.025em}
.j-view h2{font-size:clamp(22px,6vw,28px);line-height:1.4}
.j-view h3{font-size:20px;line-height:1.4}.j-view h4{font-size:17px;line-height:1.5}
.j-view small,.j-note,.j-detaildate,.j-view .j-title>small{color:var(--j-muted);font-size:13px;line-height:1.6}
.j-view .j-note{margin:0}.j-caption{display:flex;align-items:center;gap:6px;font-size:13px;color:var(--j-muted)}
.j-image{display:block;object-fit:contain;max-width:100%}
.j-section{display:flex;flex-direction:column;gap:12px;border-top:1px solid var(--j-line);padding-top:17px}
.j-title{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;min-width:0}
button.j-btn{appearance:none;-webkit-appearance:none;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;padding:0;min-height:48px;min-width:48px;background:transparent;color:var(--j-ink);border:0;border-radius:0;box-shadow:none;font:inherit;text-align:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation;transition:transform .12s ease-out,background .12s ease-out}
button.j-btn:active:not(:disabled){transform:translateY(1px);transition-duration:.08s}
button.j-btn:focus-visible{outline:2px solid #356178;outline-offset:2px}
button.j-btn:disabled{cursor:default;color:#687780}
.j-grow{flex:1;min-width:0}.j-grow b,.j-grow small{display:block}.j-row b,.j-careline b,.j-line b{font-size:15px;font-weight:600;line-height:1.5}
.j-petline.j-btn{width:100%;gap:15px;text-align:left;padding:3px 2px}
.j-catwell{display:grid;place-items:center;width:68px;height:68px;border:1px solid #d4e3df;background:#eef4ed;border-radius:50%;overflow:hidden;flex:none}
.j-catwell .j-cat{width:66px;height:61px;align-self:end;object-fit:contain;object-position:center bottom}
.j-petname{font-size:25px}.j-arrow{border:1px solid #cddedf;border-radius:50%;height:33px;width:33px;display:grid;place-items:center;background:#fff}
.j-vitals{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));padding:15px 13px 14px;border-radius:18px;background:#eef5f3;gap:15px}
.j-meter{display:grid;gap:3px}.j-meter>small{font-size:12px;letter-spacing:.04em}.j-meter>b{font-family:Georgia,"Times New Roman",serif;font-weight:500;font-size:27px;line-height:1.2;letter-spacing:-.04em}
.j-meter sup{font:11px system-ui;margin-left:2px;vertical-align:baseline}.j-meter>span{margin-top:4px;border-radius:3px;background:#dce6e3;height:4px;overflow:hidden}.j-meter i{display:block;height:4px;border-radius:inherit}.j-meter .health{background:#709986}.j-meter .energy{background:#cb947a}.j-meter .full{background:#82abb7}
.j-row.j-btn,.j-careline,.j-line{display:flex;width:100%;gap:11px;align-items:center;justify-content:flex-start;text-align:left;border-top:1px solid var(--j-line);padding:10px 0}
.j-rowicon{width:31px;height:35px;display:grid;place-items:center;color:#648490;flex:none}
.j-foodcard{display:flex;gap:14px;align-items:center}.j-feedart{width:53px;height:53px}.j-foodcard p{font-size:13px;color:var(--j-muted)}
.j-dots{display:inline-flex;gap:4px;vertical-align:middle}.j-dots i{width:5px;height:5px;border-radius:50%;background:#d5dfda}.j-dots i.on{background:#75968b}
.j-actions{display:flex;flex-wrap:wrap;gap:7px}.j-small.j-btn{padding:8px 13px;min-height:48px;border:1px solid #ccdedf;border-radius:14px;background:#f7faf7;font-size:13px;line-height:1.45;justify-content:center}
.j-small.active{background:#d9edf0;border-color:#bad7db}.j-small:disabled{background:#eff1ee;border-color:#dce3df}.j-careline .j-small{max-width:45%}
.j-tag{padding:3px 9px;border-radius:20px;color:#435f69;font-size:12px;background:#eaf3f3}.j-alert{border-left:3px solid #ca9b7b;background:#fbf3e9;color:#704c37;padding:10px 12px;font-size:14px;text-align:left;line-height:1.55;border-radius:0 9px 9px 0}
.j-profile{text-align:center;background:#edf5f3;border-radius:70px 70px 20px 20px;padding:18px 18px 22px;display:grid;justify-items:center;gap:7px}
.j-profileart{height:115px;width:135px;display:flex;align-items:end;justify-content:center}.j-profileart .j-cat{height:100%;width:100%}.j-profile p,.j-line p{font-size:14px;color:var(--j-muted)}.j-line{border:0;padding:5px 0}
.j-line svg{color:#739487;flex:none}
.j-logdate{display:flex;gap:12px;align-items:baseline}.j-logdate b{font-family:var(--j-serif);font-size:22px}.j-logdate span{font-size:12px;color:var(--j-muted)}
.j-event{position:relative;display:grid;align-items:center;grid-template-columns:44px 12px minmax(0,1fr);gap:10px}.j-event time{font-variant-numeric:tabular-nums;letter-spacing:.02em;color:var(--j-muted);font-size:12px}.j-event i{height:8px;width:8px;border:1px solid #82a3a9;border-radius:50%;background:#e5f1f2;position:relative}.j-event:not(:nth-last-child(3)) i:after{content:"";position:absolute;left:2.5px;top:9px;width:1px;height:24px;background:#d5e4e4}.j-event p{font-size:14px}
.j-expression{display:flex;gap:13px;align-items:center}.j-expression .j-cat{width:50px;height:50px}.j-expression b,.j-expression small{display:block}
.j-weather{align-self:stretch;position:relative;overflow:hidden;background:#e7f2f4;border-radius:18px;padding:19px 18px 21px}.j-weather-top{display:flex;justify-content:space-between;font-size:13px;color:#4b6873}.j-weather>b{display:block;font:54px/1.25 Georgia,"Times New Roman",serif;letter-spacing:-.04em;margin:10px 0 16px}.j-weather h3{margin-bottom:3px}.j-weather>p{font-size:14px}.j-weather .j-note{font-size:12px;margin-top:8px}
.j-weathersun{position:absolute;right:12%;top:57px;color:#a68b51}.j-weathersun svg{stroke-width:.85}
.j-baghero{display:flex;align-items:center;justify-content:center;gap:17px;background:#eaf3f1;border-radius:20px;padding:10px 12px}.j-baghero>.j-image{width:48%;height:101px}.j-baghero small,.j-baghero strong{display:block}.j-baghero strong{font:36px/1.2 Georgia,"Times New Roman",serif}.j-baghero strong span{font:13px system-ui;color:var(--j-muted)}
.j-slots,.j-picks,.j-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.j-slot{min-height:49px;border:1px dashed #bad0cf;border-radius:12px;display:flex;gap:6px;align-items:center;justify-content:center;background:#fbfcf8;color:#61767b;font-size:12px}.j-slot i{font-size:16px;font-style:normal}.j-slot.full{background:#eff6f2;border-style:solid}.j-slot .j-image{width:35px;height:35px}
.j-pick.j-btn{position:relative;display:flex;flex-direction:column;align-items:center;gap:0;padding:12px 8px 10px;background:white;border:1px solid #d5dfdc;border-radius:14px}.j-pick.selected{background:#eef7f7;border:2px solid #92b8bf;padding:11px 7px 9px}
.j-pick .j-image{width:95px;height:73px;object-fit:contain}.j-pick b{font-family:var(--j-serif);font-size:17px}.j-pick small{font-size:12px}
.j-check{position:absolute;top:8px;right:8px;width:18px;height:18px;display:grid;place-items:center;border:1px solid #abbdba;border-radius:5px;background:#fff}.selected .j-check{background:#356078;border-color:#356078;color:white}
.j-triphero,.j-blank{width:100%;display:flex;align-items:center;justify-content:center;flex-direction:column;text-align:center;gap:10px;padding:28px 6px}.j-triphero>.j-image{height:162px;width:72%;object-fit:contain;margin-bottom:5px}.j-blank>.j-image{height:101px;width:55%;object-fit:contain}
.j-print{padding:7px 7px 4px;background:#fffefa;border:1px solid #d9e1d8;box-shadow:0 2px 4px #344d4e12;overflow:hidden;border-radius:3px}.j-print{border-bottom:3px dotted #bdced0}.j-print>.j-image{height:auto;width:100%;aspect-ratio:1.55;object-fit:cover}.j-print.large>.j-image{aspect-ratio:1.77}
.j-printfoot{display:flex;align-items:center;gap:7px;min-height:19px;padding:3px 1px 0;line-height:1.2;color:#617170;font-size:10px}.j-printfoot time{font-family:Georgia,serif;font-size:11px}.j-printfoot i{height:1px;flex:1;background:#dde4dd}
.j-route{display:flex;align-items:center;justify-content:center;gap:8px;padding:11px 0;color:#607e83;font-size:13px}.j-route i{flex:1;border-top:1px dashed #a7bcb8}.j-triptext{text-align:center}.j-triptext>p{margin-top:5px}
.j-postmark{width:64px;height:64px;border:2px solid #507785;outline:1px solid #507785;outline-offset:2px;border-radius:50%;color:#426e7a;display:flex;flex-direction:column;justify-content:center;align-items:center;font-weight:600;line-height:1.1;transform:rotate(-11deg);background:#fffdf5ed}
.j-postmark span,.j-postmark i{font-size:9px;font-style:normal;letter-spacing:.08em}.j-postmark b{width:100%;font:16px/1.12 Georgia,serif;margin:2px 0;text-align:center;border-block:1px solid #90afb1}
.j-reveal,.j-feature{position:relative;padding:0 0 8px}.j-feature>.j-postmark,.j-reveal>.j-postmark{position:absolute;right:12px;bottom:0}
.j-supply{display:flex;align-items:center;gap:13px;padding:8px 1px;border-block:1px solid var(--j-line)}.j-supply img{width:37px;height:41px}.j-supply span{margin-left:auto}
.j-tabs{display:flex;gap:22px;min-height:48px;border-bottom:1px solid var(--j-line)}.j-tab.j-btn{font-size:15px;position:relative;color:#62757b}.j-tab.current{font-weight:650;color:#304b56}.j-tab.current:after{content:"";height:3px;border-radius:3px;background:#6d98a4;position:absolute;bottom:0;left:4px;right:4px}
.j-featurebutton.j-btn,.j-collect.j-btn{display:flex;align-items:stretch;flex-direction:column;text-align:left;gap:4px;min-width:0;width:100%}.j-featurebutton .j-title{margin-top:4px}.j-collect b{margin-top:4px;font-size:16px}.j-collect small{font-size:12px}.j-object{display:flex;justify-content:center;align-items:center;min-height:104px;aspect-ratio:1.28;background:#f1f3e9;border:1px solid #dce4d9;border-radius:13px;padding:13px}.j-object img{width:82%;height:100%;min-height:0}.j-object.large{width:100%;max-height:250px;border-radius:17px}.j-object.large .j-image{width:60%}
.j-older{width:48%}.j-letterline{display:flex;align-items:center;gap:15px;margin:7px 9%;color:#7a9ba3}.j-letterline span{height:1px;flex:1;background:#dce7e3}.j-lettercopy{font-family:var(--j-serif);font-size:19px;line-height:1.98;text-align:left}.j-detaildate{padding-bottom:8px}
@container (max-width:340px){.j-grid{grid-template-columns:1fr}.j-collect .j-print>.j-image{aspect-ratio:2}.j-actions{gap:4px}.j-small.j-btn{padding-inline:8px}.j-view{gap:12px}.j-weathersun{right:6%}}
@media(max-width:340px){.j-grid{grid-template-columns:1fr}}
@media(prefers-reduced-motion:no-preference){.j-reveal{animation:j-unfold .22s ease-out}@keyframes j-unfold{from{opacity:.2;transform:translateY(3px)}to{opacity:1;transform:none}}}
@media(prefers-reduced-motion:reduce){button.j-btn,.j-reveal{transition:none;animation:none}button.j-btn:active:not(:disabled){transform:none;background-color:#e6f0f1}}
`;
})();
