/* POS13 cloud: login + sync the POS data to Supabase schema pos13 (project 13store-sales).
   Loaded first in <head>. The publishable key is public by design; access is guarded by login + RLS. */
(function(){
  'use strict';
  var URL_='https://ssrjrxyriogzbhlpnoyz.supabase.co';
  var KEY='sb_publishable_UrMeJhAzJ7SoIUDy1_h5WA_74wHUMiw';
  var SCHEMA='pos13', SESSION='pos13-session', READY='pos13-ready', EMPTY_BASE='pos13-empty-base';
  var DB='dji13-demo-smartpos-v1', SYS='dji13-demo-smartpos-system-v1', ACC='dji13-demo-smartpos-accounts-v1',
      OPS='dji13-demo-smartpos-branch-operations-v1', ROLE='dji13-demo-smartpos-demo-role';
  var STATE_KEYS={}; STATE_KEYS[SYS]='system'; STATE_KEYS[ACC]='accounts'; STATE_KEYS[OPS]='branchOperations';
  var TABLES={stock:'products',sales:'sales',quotes:'quotes',invoices:'invoices',customers30:'customers',vendors:'vendors',
    orders:'purchase_orders',branchMoves:'branch_moves',stockEvents:'stock_events',stockCounts:'stock_counts',posShifts:'shifts',
    returns:'returns',creditNotes:'credit_notes',reservations:'reservations',services:'services',audit:'audit_log'};
  /* Empty start: no demo products or bills; the flags stop the app from loading its sample sets. */
  var EMPTY_DB={stock:[],sales:[],purchases:[],transfers:[],quotes:[],executiveSamples:true,workspaceDemoCatalogV2:true};

  var proto=Storage.prototype, rawSet=proto.setItem, rawRemove=proto.removeItem;
  function lsGet(k){return localStorage.getItem(k)}
  function lsSet(k,v){rawSet.call(localStorage,k,v)}
  function lsDel(k){rawRemove.call(localStorage,k)}
  function synced(k){return k===DB||k in STATE_KEYS}
  function session(){try{return JSON.parse(lsGet(SESSION)||'null')}catch(e){return null}}
  function setSession(s){if(s)lsSet(SESSION,JSON.stringify(s));else lsDel(SESSION)}

  /* ---------- HTTP ---------- */
  function ApiError(status,body){this.status=status;this.body=body;this.message='HTTP '+status+' '+body}
  async function auth(grant,body){
    var r=await fetch(URL_+'/auth/v1/token?grant_type='+grant,{method:'POST',
      headers:{apikey:KEY,'Content-Type':'application/json'},body:JSON.stringify(body)});
    var j=await r.json().catch(function(){return {}});
    if(!r.ok)throw new ApiError(r.status,j.error_description||j.msg||j.message||'login failed');
    var old=session()||{};
    var s={access_token:j.access_token,refresh_token:j.refresh_token,expires_at:Math.floor(Date.now()/1000)+(j.expires_in||3600),
      user:{id:j.user.id,email:j.user.email},member:old.user&&old.user.id===j.user.id?old.member:null};
    setSession(s);return s;
  }
  async function token(){
    var s=session();if(!s)throw new ApiError(401,'no session');
    if(s.expires_at-90<Date.now()/1000)s=await auth('refresh_token',{refresh_token:s.refresh_token});
    return s.access_token;
  }
  async function rest(method,path,body,extra,retried){
    var h={apikey:KEY,Authorization:'Bearer '+await token(),'Accept-Profile':SCHEMA,'Content-Profile':SCHEMA};
    if(body!==undefined)h['Content-Type']='application/json';
    for(var k in extra||{})h[k]=extra[k];
    var r=await fetch(URL_+'/rest/v1/'+path,{method:method,headers:h,body:body===undefined?undefined:JSON.stringify(body)});
    if(r.status===401&&!retried){var s=session();if(s){s.expires_at=0;setSession(s)}return rest(method,path,body,extra,true)}
    var text=await r.text();
    if(!r.ok)throw new ApiError(r.status,text);
    return text?JSON.parse(text):null;
  }
  async function getAll(table,select){
    var out=[],from=0,size=1000;
    for(;;){
      var rows=await rest('GET',table+'?select='+select+'&order=key',undefined,{Range:from+'-'+(from+size-1),'Range-Unit':'items'});
      out=out.concat(rows);if(rows.length<size)return out;from+=size;
    }
  }
  function friendly(e){
    var b=String(e&&e.body||e&&e.message||e);
    if(b.indexOf('PGRST106')>=0||b.indexOf('Invalid schema')>=0)
      return 'ยังไม่ได้เปิด schema pos13 ใน Supabase (Settings → Data API → Exposed schemas)';
    if(e&&e.status===400&&/invalid/i.test(b))return 'อีเมลหรือรหัสผ่านไม่ถูกต้อง';
    if(e instanceof TypeError)return 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ตรวจอินเทอร์เน็ต';
    return 'เกิดข้อผิดพลาด: '+b.slice(0,160);
  }

  /* ---------- record mapping ---------- */
  function rowsOf(name,list){
    var seen={},out=[];
    list.forEach(function(item,i){
      var o=item&&typeof item==='object'?item:{};
      var k=o.id!=null?o.id:o.code!=null?o.code:o.sku!=null?o.sku:o.number!=null?o.number:'#'+i;
      k=String(k);var base=k,n=1;while(seen[k])k=base+'#'+(++n);seen[k]=1;
      out.push({key:k,json:JSON.stringify(item)});
    });
    return out;
  }
  function snapshot(dbText,stateTexts){
    var snap={arrays:{},state:{}},db;
    try{db=JSON.parse(dbText||'null')}catch(e){db=null}
    if(db&&typeof db==='object'){
      var arrays=[];
      Object.keys(db).forEach(function(name){
        if(Array.isArray(db[name])){
          arrays.push(name);var rows=rowsOf(name,db[name]),m={};
          rows.forEach(function(r){m[r.key]=r.json});
          snap.arrays[name]=m;snap.state['order.'+name]=JSON.stringify(rows.map(function(r){return r.key}));
        }else snap.state['db.'+name]=JSON.stringify(db[name]===undefined?null:db[name]);
      });
      snap.state['db.__arrays']=JSON.stringify(arrays.sort());
    }
    for(var k in stateTexts)if(stateTexts[k]!=null)snap.state[k]=stateTexts[k];
    return snap;
  }
  function currentSnapshot(){
    var st={};for(var k in STATE_KEYS){var v=lsGet(k);if(v!=null){try{st[STATE_KEYS[k]]=JSON.stringify(JSON.parse(v))}catch(e){}}}
    return snapshot(lsGet(DB),st);
  }
  function tableFor(name){return TABLES[name]||'other_records'}

  /* ---------- pull (server → this browser) ---------- */
  async function pull(){
    var state=await getAll('app_state','key,value'),S={};
    state.forEach(function(r){S[r.key]=r.value});
    if(!S['db.__arrays']){
      /* Server is empty: start clean, keep templates/settings that live in code. */
      [DB,SYS,ACC,OPS].forEach(lsDel);
      lsSet(DB,JSON.stringify(EMPTY_DB));sessionStorage.setItem(EMPTY_BASE,'1');
      return;
    }
    sessionStorage.removeItem(EMPTY_BASE);
    var db={},byTable={};
    S['db.__arrays'].forEach(function(name){(byTable[tableFor(name)]=byTable[tableFor(name)]||[]).push(name)});
    for(var table in byTable){
      var rows=await getAll(table,table==='other_records'?'collection,key,data':'key,data');
      byTable[table].forEach(function(name){
        var map={};rows.forEach(function(r){if(table!=='other_records'||r.collection===name)map[r.key]=r.data});
        var order=S['order.'+name]||[],list=[];
        order.forEach(function(k){if(k in map){list.push(map[k]);delete map[k]}});
        for(var k in map)list.push(map[k]);
        db[name]=list;
      });
    }
    for(var key in S)if(key.indexOf('db.')===0&&key!=='db.__arrays')db[key.slice(3)]=S[key];
    lsSet(DB,JSON.stringify(db));
    for(var lk in STATE_KEYS){var v=S[STATE_KEYS[lk]];if(v!=null)lsSet(lk,JSON.stringify(v));else lsDel(lk)}
  }
  async function loadMember(){
    var s=session(),rows=await rest('GET','members?select=role,display_name,active&user_id=eq.'+s.user.id);
    var m=rows[0];if(!m||!m.active)throw new ApiError(403,'NOT_MEMBER');
    s=session();s.member={role:m.role,name:m.display_name||s.user.email};setSession(s);return s;
  }

  /* ---------- push (this browser → server) ---------- */
  var base=null,timer=null,busy=false,dirty=false,lastError='';
  function chunks(rows,limit){
    var out=[],cur=[],size=0;
    rows.forEach(function(r){var n=JSON.stringify(r).length;if(cur.length&&(size+n>limit||cur.length>=500)){out.push(cur);cur=[];size=0}cur.push(r);size+=n});
    if(cur.length)out.push(cur);return out;
  }
  function inList(keys){return 'in.('+keys.map(function(k){return '"'+k.replace(/\\/g,'\\\\').replace(/"/g,'\\"')+'"'}).join(',')+')'}
  async function flush(){
    if(busy){dirty=true;return}
    busy=true;dirty=false;badge('saving');
    try{
      var now=currentSnapshot(),upserts={},deletes={},state=[];
      Array.from(new Set(Object.keys(now.arrays).concat(Object.keys(base.arrays)))).forEach(function(name){
        var a=now.arrays[name]||{},b=base.arrays[name]||{},t=tableFor(name);
        for(var k in a)if(a[k]!==b[k]){var row={key:k,data:JSON.parse(a[k])};if(t==='other_records')row.collection=name;(upserts[t]=upserts[t]||[]).push(row)}
        for(var d in b)if(!(d in a))((deletes[t]=deletes[t]||{})[name]=deletes[t][name]||[]).push(d);
      });
      for(var sk in now.state)if(now.state[sk]!==base.state[sk])state.push({key:sk,value:JSON.parse(now.state[sk])});
      for(var t in upserts){
        var conflict=t==='other_records'?'collection,key':'key';
        for(var part of chunks(upserts[t],900000))
          await rest('POST',t+'?on_conflict='+conflict,part,{Prefer:'resolution=merge-duplicates,return=minimal'});
      }
      for(var dt in deletes)for(var name in deletes[dt]){
        var keys=deletes[dt][name];
        for(var i=0;i<keys.length;i+=50)
          await rest('DELETE',dt+'?key='+encodeURIComponent(inList(keys.slice(i,i+50)))+(dt==='other_records'?'&collection=eq.'+encodeURIComponent(name):''),undefined,{Prefer:'return=minimal'});
      }
      if(state.length)for(var sp of chunks(state,900000))
        await rest('POST','app_state?on_conflict=key',sp,{Prefer:'resolution=merge-duplicates,return=minimal'});
      base=now;lastError='';sessionStorage.removeItem(EMPTY_BASE);badge('ok');
    }catch(e){
      lastError=friendly(e);badge('error');console.error('[pos13] sync failed',e);
      clearTimeout(timer);timer=setTimeout(flush,15000);
    }finally{
      busy=false;if(dirty)schedule();
    }
  }
  function schedule(){clearTimeout(timer);timer=setTimeout(flush,700)}
  function pending(){return busy||dirty||!!timer&&lastError!==''}

  /* ---------- UI ---------- */
  var css='#pos13Gate{position:fixed;inset:0;z-index:2147483000;background:#f3f5f8;display:flex;align-items:center;justify-content:center;font:15px system-ui,sans-serif}'+
    '#pos13Gate form{background:#fff;border:1px solid #e1e6ee;border-radius:14px;padding:28px;width:min(360px,92vw);display:grid;gap:12px;box-shadow:0 10px 30px #0001}'+
    '#pos13Gate h2{margin:0;font-size:22px;color:#142238}#pos13Gate p{margin:0;color:#5b6b82;font-size:14px}'+
    '#pos13Gate input{padding:11px;border:1px solid #cfd8e3;border-radius:8px;font:inherit}'+
    '#pos13Gate button{padding:11px;border:0;border-radius:8px;background:#2563eb;color:#fff;font:inherit;font-weight:600;cursor:pointer}'+
    '#pos13Gate .err{color:#b42318;min-height:1.2em}'+
    '#pos13Badge{position:fixed;left:12px;bottom:12px;z-index:2147483000;display:flex;gap:6px;align-items:center;background:#fff;border:1px solid #dfe6ef;border-radius:999px;padding:5px 8px 5px 12px;font:12px system-ui,sans-serif;color:#30415a;box-shadow:0 4px 14px #0001}'+
    '#pos13Badge b{font-weight:600}#pos13Badge button{border:1px solid #dfe6ef;background:#f6f8fb;border-radius:999px;padding:3px 9px;font:inherit;cursor:pointer}'+
    '#pos13Badge[data-s=error]{border-color:#f2b8b5;background:#fff5f4}#demoRole{display:none!important}'+
    '#pos13Members{position:fixed;inset:0;z-index:2147483001;background:#0006;display:flex;align-items:center;justify-content:center;font:14px system-ui,sans-serif}'+
    '#pos13Members .box{background:#fff;border-radius:14px;padding:22px;width:min(760px,94vw);max-height:90vh;overflow:auto;display:grid;gap:10px}'+
    '#pos13Members h2,#pos13Members h3{margin:0;color:#142238}#pos13Members table{border-collapse:collapse;width:100%}'+
    '#pos13Members td,#pos13Members th{border-bottom:1px solid #e6ebf2;padding:6px;text-align:left}'+
    '#pos13Members form{display:flex;flex-wrap:wrap;gap:8px;align-items:center;border-top:1px solid #e6ebf2;padding-top:10px}#pos13Members form h3{width:100%}'+
    '#pos13Members input,#pos13Members select{padding:8px;border:1px solid #cfd8e3;border-radius:8px;font:inherit}'+
    '#pos13Members button{padding:7px 12px;border:1px solid #cfd8e3;border-radius:8px;background:#f6f8fb;font:inherit;cursor:pointer}'+
    '#pos13Members button[type=submit]{background:#2563eb;color:#fff;border:0}#pos13Members .msg{color:#1a7f37;min-height:1em}'+
    '#pos13Members .err{color:#b42318}#pos13Members .note{color:#5b6b82;font-size:12px;margin:0}';
  function addCss(){var st=document.createElement('style');st.textContent=css;(document.head||document.documentElement).appendChild(st)}
  function gate(html){
    var g=document.getElementById('pos13Gate');
    if(!g){g=document.createElement('div');g.id='pos13Gate';document.body.appendChild(g)}
    g.innerHTML=html;return g;
  }
  function esc(s){return String(s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
  function showLogin(msg){
    var g=gate('<form autocomplete="on"><h2>13 Store POS</h2><p>เข้าสู่ระบบเพื่อใช้งานหน้าขาย</p>'+
      '<input name="email" type="email" autocomplete="username" placeholder="อีเมล" required>'+
      '<input name="password" type="password" autocomplete="current-password" placeholder="รหัสผ่าน" required>'+
      '<button type="submit">เข้าสู่ระบบ</button><div class="err">'+esc(msg||'')+'</div></form>');
    var f=g.querySelector('form');
    f.onsubmit=async function(ev){
      ev.preventDefault();var btn=f.querySelector('button'),err=f.querySelector('.err');
      btn.disabled=true;btn.textContent='กำลังเข้าสู่ระบบ…';err.textContent='';
      try{await auth('password',{email:f.email.value.trim(),password:f.password.value});await openApp()}
      catch(e){showLogin(e.body==='NOT_MEMBER'?'บัญชีนี้ยังไม่มีสิทธิ์ใช้ POS':friendly(e))}
    };
  }
  /* Password reset: Supabase recovery links land here with #access_token=…&type=recovery. */
  function showReset(tok,msg){
    var g=gate('<form><h2>ตั้งรหัสผ่านใหม่</h2><p>ใส่รหัสผ่านใหม่อย่างน้อย 8 ตัว</p>'+
      '<input name="p1" type="password" autocomplete="new-password" placeholder="รหัสผ่านใหม่" minlength="8" required>'+
      '<input name="p2" type="password" autocomplete="new-password" placeholder="พิมพ์รหัสผ่านอีกครั้ง" minlength="8" required>'+
      '<button type="submit">บันทึกรหัสผ่าน</button><div class="err">'+esc(msg||'')+'</div></form>');
    var f=g.querySelector('form');
    f.onsubmit=async function(ev){
      ev.preventDefault();
      if(f.p1.value!==f.p2.value){f.querySelector('.err').textContent='รหัสผ่านสองช่องไม่ตรงกัน';return}
      f.querySelector('button').disabled=true;
      try{
        var r=await fetch(URL_+'/auth/v1/user',{method:'PUT',
          headers:{apikey:KEY,Authorization:'Bearer '+tok,'Content-Type':'application/json'},body:JSON.stringify({password:f.p1.value})});
        var j=await r.json().catch(function(){return {}});
        if(!r.ok)throw new ApiError(r.status,j.msg||j.error_description||j.message||'');
        showLogin('ตั้งรหัสผ่านแล้ว เข้าสู่ระบบด้วยรหัสใหม่ได้เลย');
      }catch(e){showReset(tok,e.status===401||e.status===403?'ลิงก์หมดอายุแล้ว ขอลิงก์ใหม่จากผู้ดูแล':friendly(e))}
    };
  }
  async function openApp(){
    gate('<form><h2>13 Store POS</h2><p>กำลังโหลดข้อมูลล่าสุด…</p></form>');
    try{await loadMember()}catch(e){if(e.body==='NOT_MEMBER'){setSession(null);throw e}throw e}
    await pull();
    sessionStorage.setItem(READY,'1');
    location.reload();
  }
  function badge(state){
    var b=document.getElementById('pos13Badge');if(!b)return;
    var s=session(),who=s&&s.member?s.member.name+(s.member.role==='admin'?' (แอดมิน)':''):'';
    var label=state==='saving'?'กำลังบันทึก…':state==='error'?'ยังไม่ได้บันทึก จะลองใหม่':'บันทึกบนเซิร์ฟเวอร์แล้ว';
    b.dataset.s=state;
    b.querySelector('b').textContent='☁ '+label;b.querySelector('span').textContent=who;
    b.title=state==='error'?lastError:'';
  }
  function signOut(){
    if(pending()&&!confirm('ยังมีข้อมูลที่ยังไม่ได้บันทึกขึ้นเซิร์ฟเวอร์ ต้องการทำต่อหรือไม่?'))return;
    setSession(null);
    [DB,SYS,ACC,OPS].forEach(lsDel);
    sessionStorage.removeItem(ROLE);
    sessionStorage.removeItem('dji13-workspace-view');
    location.reload();
  }
  function mountBadge(){
    var b=document.createElement('div');b.id='pos13Badge';
    var s=session(),isAdmin=s&&s.member&&s.member.role==='admin';
    b.innerHTML='<b></b><span></span>'+(isAdmin?'<button type="button" data-a="members">สมาชิก</button>':'')+
      '<button type="button" data-a="reload">โหลดล่าสุด</button>';
    document.body.appendChild(b);
    b.onclick=function(ev){
      var a=ev.target.dataset&&ev.target.dataset.a;if(!a)return;
      if(a==='members')return showMembers();
      if(pending()&&!confirm('ยังมีข้อมูลที่ยังไม่ได้บันทึกขึ้นเซิร์ฟเวอร์ ต้องการทำต่อหรือไม่?'))return;
      if(a==='reload')location.reload();
    };
    badge(lastError?'error':'ok');
  }
  /* Members screen (admins only; the database checks the admin right again). */
  var MEMBER_ERR={ALREADY_MEMBER:'อีเมลนี้เป็นสมาชิกอยู่แล้ว',BAD_EMAIL:'รูปแบบอีเมลไม่ถูกต้อง',
    SHORT_PASSWORD:'รหัสผ่านต้องยาวอย่างน้อย 8 ตัว',NOT_ADMIN:'ต้องเป็นแอดมินจึงจัดการสมาชิกได้',BAD_ROLE:'สิทธิ์ไม่ถูกต้อง'};
  function memberErr(e){var b=String(e&&e.body||'');for(var k in MEMBER_ERR)if(b.indexOf(k)>=0)return MEMBER_ERR[k];return friendly(e)}
  async function showMembers(msg){
    var p=document.getElementById('pos13Members');
    if(!p){p=document.createElement('div');p.id='pos13Members';document.body.appendChild(p)}
    p.innerHTML='<div class="box"><h2>สมาชิก POS</h2><p>กำลังโหลด…</p></div>';
    var me=(session()||{}).user||{},rows;
    try{rows=await rest('GET','members?select=user_id,email,display_name,role,active&order=created_at')}
    catch(e){p.innerHTML='<div class="box"><h2>สมาชิก POS</h2><p class="err">'+esc(memberErr(e))+'</p><button data-a="close">ปิด</button></div>';
      p.onclick=function(ev){if(ev.target.dataset.a==='close')p.remove()};return}
    var opt=function(r,v,t){return '<option value="'+v+'"'+(r===v?' selected':'')+'>'+t+'</option>'};
    p.innerHTML='<div class="box"><h2>สมาชิก POS</h2><div class="msg">'+esc(msg||'')+'</div>'+
      '<table><tr><th>ชื่อ</th><th>อีเมล</th><th>สิทธิ์</th><th>ใช้งาน</th><th></th></tr>'+
      rows.map(function(r){var self=r.user_id===me.id,dis=self?' disabled title="แก้สิทธิ์ของตัวเองไม่ได้"':'';
        return '<tr data-id="'+esc(r.user_id)+'"><td>'+esc(r.display_name||'')+'</td><td>'+esc(r.email||'')+'</td>'+
          '<td><select data-f="role"'+dis+'>'+opt(r.role,'admin','แอดมิน')+opt(r.role,'staff','พนักงานขาย')+'</select></td>'+
          '<td><input type="checkbox" data-f="active"'+(r.active?' checked':'')+dis+'></td>'+
          '<td><button type="button" data-a="pw">ตั้งรหัสใหม่</button></td></tr>'}).join('')+'</table>'+
      '<form><h3>เพิ่มสมาชิก</h3><input name="email" type="email" placeholder="อีเมล" required>'+
      '<input name="name" placeholder="ชื่อที่แสดง"><select name="role">'+opt('staff','staff','พนักงานขาย')+opt('staff','admin','แอดมิน')+'</select>'+
      '<input name="pw" type="text" autocomplete="off" placeholder="รหัสผ่านเริ่มต้น (8 ตัวขึ้นไป)" minlength="8">'+
      '<button type="submit">เพิ่มสมาชิก</button></form>'+
      '<p class="note">ถ้าอีเมลนี้มีบัญชีอยู่แล้ว ระบบจะให้สิทธิ์ใช้ POS โดยใช้รหัสผ่านเดิมของบัญชีนั้น</p>'+
      '<button type="button" data-a="close">ปิด</button></div>';
    p.onclick=async function(ev){
      var a=ev.target.dataset.a,tr=ev.target.closest('tr');
      if(a==='close')return p.remove();
      if(a==='pw'&&tr){
        var pw=prompt('รหัสผ่านใหม่ของ '+tr.children[1].textContent+' (8 ตัวขึ้นไป)');if(!pw)return;
        try{await rest('POST','rpc/admin_set_password',{p_user_id:tr.dataset.id,p_password:pw});showMembers('ตั้งรหัสผ่านใหม่แล้ว')}
        catch(e){showMembers(memberErr(e))}
      }
    };
    p.onchange=async function(ev){
      var f=ev.target.dataset.f,tr=ev.target.closest('tr');if(!f||!tr)return;
      var body={};body[f]=f==='active'?ev.target.checked:ev.target.value;
      try{await rest('PATCH','members?user_id=eq.'+tr.dataset.id,body);showMembers('บันทึกแล้ว')}
      catch(e){showMembers(memberErr(e))}
    };
    var f=p.querySelector('form');
    f.onsubmit=async function(ev){
      ev.preventDefault();f.querySelector('button').disabled=true;
      try{
        var r=await rest('POST','rpc/admin_add_member',{p_email:f.email.value,p_name:f.name.value,p_role:f.role.value,p_password:f.pw.value});
        showMembers(r&&r.new_account?'เพิ่มสมาชิกแล้ว ใช้อีเมลและรหัสผ่านเริ่มต้นเข้าสู่ระบบได้เลย':'เพิ่มสิทธิ์แล้ว บัญชีนี้มีอยู่ก่อน ใช้รหัสผ่านเดิมของบัญชี');
      }catch(e){showMembers(memberErr(e))}
    };
  }
  function onReady(fn){if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',fn);else fn()}

  /* ---------- start ---------- */
  addCss();
  var hp=new URLSearchParams(location.hash.slice(1)),
      recovery=hp.get('type')==='recovery'&&hp.get('access_token'),linkError=hp.get('error_description');
  if(recovery||linkError)history.replaceState(null,'',location.pathname+location.search);
  if(recovery)sessionStorage.removeItem(READY);
  var s=session(),live=sessionStorage.getItem(READY)==='1'&&s&&s.member;
  if(live){
    window.pos13SignOut=signOut;
    sessionStorage.removeItem(READY);
    sessionStorage.setItem(ROLE,s.member.role==='admin'?'demo-admin':'demo-branch-staff');
    base=sessionStorage.getItem(EMPTY_BASE)?snapshot(null,{}):currentSnapshot();
    proto.setItem=function(k,v){rawSet.call(this,k,v);if(this===localStorage&&synced(k))schedule()};
    proto.removeItem=function(k){rawRemove.call(this,k);if(this===localStorage&&synced(k))schedule()};
    onReady(function(){
      try{ /* show the signed-in person instead of the demo names */
        if(typeof demoAdmin!=='undefined'&&s.member.role==='admin')demoAdmin.name=s.member.name;
        if(typeof demoBranchStaff!=='undefined'&&s.member.role!=='admin')demoBranchStaff.name=s.member.name;
        if(typeof render==='function')render();
      }catch(e){}
      mountBadge();schedule();
    });
    addEventListener('beforeunload',function(ev){if(busy||dirty||lastError){ev.preventDefault();ev.returnValue=''}});
  }else{
    /* Locked: the app may start behind the login screen, but nothing it writes is kept. */
    proto.setItem=function(k,v){if(this===localStorage&&synced(k))return;rawSet.call(this,k,v)};
    proto.removeItem=function(k){if(this===localStorage&&synced(k))return;rawRemove.call(this,k)};
    var hide=document.createElement('style');hide.textContent='body>*:not(#pos13Gate){visibility:hidden!important}';
    (document.head||document.documentElement).appendChild(hide);
    onReady(function(){
      if(recovery)showReset(recovery,'');
      else if(linkError)showLogin('ลิงก์ตั้งรหัสผ่านใช้ไม่ได้หรือหมดอายุ ขอลิงก์ใหม่จากผู้ดูแล');
      else if(s)openApp().catch(function(e){showLogin(e.body==='NOT_MEMBER'?'บัญชีนี้ยังไม่มีสิทธิ์ใช้ POS':e.status===401||e.status===400?'':friendly(e))});
      else showLogin('');
    });
  }
})();
