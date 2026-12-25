(() => {
'use strict';
const $=id=>document.getElementById(id), esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const cfg=window.ECOTRACK_CONFIG||{}, configured=!!(cfg.SUPABASE_URL&&cfg.SUPABASE_ANON_KEY&&!cfg.SUPABASE_URL.includes('YOUR-PROJECT')&&!cfg.SUPABASE_ANON_KEY.includes('YOUR_SUPABASE'));
let db=null,user=null,profile=null,reports=[],authorities=[],map=null,allProfiles=[],reportWorkflowReady=false;
const toast=(msg,type='')=>{const t=$('toast');t.textContent=msg;t.className='toast show '+type;clearTimeout(toast.timer);toast.timer=setTimeout(()=>t.className='toast',4200)};
const statusLabel=s=>({pending:'Pending',in_progress:'In progress',cleaned:'Cleaned'}[s]||s);

const reviewLabel=s=>({pending_review:'Awaiting verification',verified:'Verified',rejected:'Needs correction'}[s]||'Awaiting verification');
const workflowMigrationUrl='https://github.com/Shravan-CV/ecotrack-community/blob/main/ecotrack_v2_migration.sql';
function workflowNotice(){return reportWorkflowReady?'':'<section class="workflow-upgrade-banner"><strong>Advanced tracking setup required</strong><p>Run <code>ecotrack_v2_migration.sql</code> once in Supabase → SQL Editor to enable verification, authority assignment, comments and the report timeline. Existing reports will be preserved.</p><a href="'+workflowMigrationUrl+'" target="_blank" rel="noopener">Open database upgrade SQL ↗</a></section>';}
async function optimizeEvidenceImage(file){
  if(!file)return null;
  if(!file.type||!['image/jpeg','image/png','image/webp'].includes(file.type))throw Error('Choose a JPEG, PNG or WebP image.');
  if(file.size>15*1024*1024)throw Error('Image must be smaller than 15 MB before optimization.');
  let bitmap;
  try{bitmap=await createImageBitmap(file);}catch(e){
    if(file.size>8*1024*1024)throw Error('This image cannot be optimized by your browser. Choose a smaller image.');
    const ext=file.type==='image/png'?'png':file.type==='image/webp'?'webp':'jpg';
    return {blob:file,contentType:file.type,extension:ext};
  }
  const max=1800,ratio=Math.min(1,max/Math.max(bitmap.width,bitmap.height));
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(bitmap.width*ratio));
  canvas.height=Math.max(1,Math.round(bitmap.height*ratio));
  const ctx=canvas.getContext('2d',{alpha:false});
  ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
  bitmap.close?.();
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',0.82));
  if(!blob)throw Error('Could not process this image. Try another photo.');
  if(blob.size>8*1024*1024)throw Error('Optimized image is still too large. Choose a smaller photograph.');
  return {blob,contentType:'image/jpeg',extension:'jpg'};
}
async function uploadEvidence(file){
  const optimized=await optimizeEvidenceImage(file);
  if(!optimized)return null;
  const path=user.id+'/'+crypto.randomUUID()+'.'+optimized.extension;
  const {error}=await db.storage.from('report-photos').upload(path,optimized.blob,{upsert:false,contentType:optimized.contentType});
  if(error)throw error;
  return db.storage.from('report-photos').getPublicUrl(path).data.publicUrl;
}
function currentReport(id){
  return reports.find(r=>{const ref=getReportIdentifier(r);return ref&&ref.value===id;})||null;
}

const dateLabel=s=>s?new Date(s).toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'}):'—';
const isOwner=()=>profile?.role==='owner';
function authTab(which){$('register-panel').classList.toggle('hidden',which!=='register');$('login-panel').classList.toggle('hidden',which!=='login');$('show-register').classList.toggle('active',which==='register');$('show-login').classList.toggle('active',which==='login');}
$('show-register').onclick=()=>authTab('register');$('show-login').onclick=()=>authTab('login');
$('reg-role').onchange=()=>{$('invite-wrap').classList.toggle('hidden',$('reg-role').value!=='owner');$('reg-invite').required=$('reg-role').value==='owner';};
$('login-invite-wrap').classList.remove('hidden');
function configuredNotice(){ $('auth-config').classList.toggle('hidden',configured); if(!configured){$('auth-config').innerHTML='<strong>Supabase setup required</strong><span>The registration interface is ready, but secure accounts cannot be created until the project URL and public anon/publishable key are added to <code>config.js</code>. No fake account will be created.</span>';} }
configuredNotice();
$('register-form').addEventListener('submit',async e=>{e.preventDefault();if(!db)return toast('Configure Supabase in config.js before creating real accounts.','error');const name=$('reg-name').value.trim(),email=$('reg-email').value.trim(),password=$('reg-password').value,role=$('reg-role').value,code=$('reg-invite').value.trim();if(password.length<8)return toast('Use a password with at least 8 characters.','error');if(role==='owner'&&!code)return toast('An Owner invitation code is required.','error');const btn=$('register-submit');btn.disabled=true;btn.textContent='Creating account…';try{const {data,error}=await db.auth.signUp({email,password,options:{data:{full_name:name},emailRedirectTo:location.origin+location.pathname}});if(error)throw error;if(!data.user)throw Error('The authentication provider did not return an account.');if(role==='owner'&&data.session){const {error:re}=await db.rpc('redeem_owner_invite',{p_code:code});if(re)throw re;}toast(role==='owner'&&!data.session?'Account created. Verify your email, then sign in and enter the invitation code to activate Owner access.':'Account created. Check your email for the verification link, then sign in.');$('register-form').reset();$('reg-role').value='people';$('invite-wrap').classList.add('hidden');authTab('login');$('login-email').value=email;if(role==='owner'&&!data.session)$('login-invite').value=code;}catch(err){toast(err.message||'Registration failed.','error');}finally{btn.disabled=false;btn.innerHTML='Create account <span>→</span>';}});
$('login-form').addEventListener('submit',async e=>{e.preventDefault();if(!db)return toast('Configure Supabase in config.js before signing in.','error');const btn=e.submitter;btn.disabled=true;try{const {data,error}=await db.auth.signInWithPassword({email:$('login-email').value.trim(),password:$('login-password').value});if(error)throw error;if($('login-invite').value.trim()){const {error:re}=await db.rpc('redeem_owner_invite',{p_code:$('login-invite').value.trim()});if(re)throw re;$('login-invite').value='';toast('Owner invitation accepted.');}await enterApp(data.user);}catch(err){toast(err.message||'Sign in failed.','error');}finally{btn.disabled=false;}});
$('forgot-password').onclick=async()=>{if(!db)return toast('Configure Supabase first.','error');const email=$('login-email').value.trim();if(!email)return toast('Enter your email address first.','error');const {error}=await db.auth.resetPasswordForEmail(email,{redirectTo:location.origin+location.pathname});toast(error?error.message:'Password recovery email requested. Check your inbox.',error?'error':'');};
async function enterApp(authUser){user=authUser;const {data,error}=await db.from('profiles').select('id,full_name,role,created_at').eq('id',user.id).single();if(error)throw error;profile=data;$('auth-view').classList.add('hidden');$('app-view').classList.remove('hidden');$('side-name').textContent=profile.full_name||user.email;$('side-role').textContent=isOwner()?'Authorised Owner':'Community member';$('avatar-initial').textContent=(profile.full_name||user.email||'E').slice(0,1).toUpperCase();$('top-avatar').textContent=$('avatar-initial').textContent;document.querySelectorAll('.owner-only').forEach(el=>el.classList.toggle('hidden',!isOwner()));await refreshData();navigate('overview');}
async function refreshData(){const [r,a,w]=await Promise.all([db.from('reports').select('*,profiles(full_name)').order('created_at',{ascending:false}),db.from('authorities').select('*').order('department_name'),db.from('reports').select('review_status').limit(1)]);if(r.error)throw r.error;if(a.error)throw a.error;reports=r.data||[];authorities=a.data||[];reportWorkflowReady=!w.error;}
const pages={overview:['COMMUNITY OVERVIEW','Overview'],reports:['POLLUTION MONITORING','Pollution reports'],map:['LOCATION INTELLIGENCE','Hotspot map'],authorities:['LOCAL RESPONSE NETWORK','Local authorities'],users:['PLATFORM ADMINISTRATION','User management'],invites:['ACCESS CONTROL','Owner invitations'],awareness:['PRACTICAL ENVIRONMENTAL ACTION','Remedial measures'],settings:['ACCOUNT PREFERENCES','Settings']};
function navigate(page){if(!pages[page]||(page==='users'||page==='invites')&&!isOwner())page='overview';document.querySelectorAll('.nav-item[data-page]').forEach(b=>b.classList.toggle('active',b.dataset.page===page));$('page-kicker').textContent=pages[page][0];$('page-title').textContent=pages[page][1];$('sidebar').classList.remove('open');$('language-settings-card').classList.toggle('hidden',page!=='settings');({overview:renderOverview,reports:renderReports,map:renderMap,authorities:renderAuthorities,users:renderUsers,invites:renderInvites,awareness:renderAwareness,settings:renderSettings}[page])();}
document.querySelectorAll('.nav-item[data-page]').forEach(b=>b.onclick=()=>navigate(b.dataset.page));$('mobile-menu').onclick=()=>$('sidebar').classList.toggle('open');$('sign-out').onclick=async()=>{await db.auth.signOut();location.reload();};
function statCard(label,value,note,icon){return `<article class="stat-card"><div class="stat-top"><span>${label}</span><span class="stat-icon">${icon}</span></div><div class="stat-value">${value}</div><div class="stat-note">${note}</div></article>`;}
function reportRows(items){if(!items.length)return '<div class="empty-state"><strong>No pollution reports yet</strong>Be the first to submit a report and help identify a hotspot.</div>';return `<div class="report-list">${items.slice(0,6).map(r=>`<div class="report-row"><img class="report-thumb" src="${esc(r.photo_url||'assets/icon.svg')}" alt="Report photo"><div class="report-row-main"><strong>${esc(r.title)}</strong><small>${esc(r.location_text)} · ${dateLabel(r.created_at)}</small></div><span class="status ${esc(r.status)}">${statusLabel(r.status)}</span></div>`).join('')}</div>`;}
function renderOverview(){const pending=reports.filter(r=>r.status==='pending').length,progress=reports.filter(r=>r.status==='in_progress').length,cleaned=reports.filter(r=>r.status==='cleaned').length; $('page-content').innerHTML=`<div class="welcome-row"><div><span class="eyebrow">GOOD TO HAVE YOU HERE</span><h2>Hello, ${esc((profile.full_name||'Member').split(' ')[0])}.</h2><p>Here is the latest community pollution activity.</p></div><div class="button-row"><button class="solid-small" id="quick-report">＋ Report pollution</button></div></div><div class="stat-grid">${statCard('Total reports',reports.length,'Community submissions','▤')}${statCard('Pending action',pending,'Awaiting response','◷')}${statCard('In progress',progress,'Cleanup underway','↗')}${statCard('Cleaned locations',cleaned,'Marked as completed','✓')}</div><div class="dashboard-grid"><section class="panel"><div class="panel-head"><h3>Recent community reports</h3><button class="text-btn" id="view-all">View all →</button></div>${reportRows(reports)}</section><section class="panel"><div class="panel-head"><h3>Quick actions</h3><small>Take the next step</small></div><div class="quick-actions"><button class="quick-action" id="qa-report"><span class="qa-icon">＋</span><b>Report pollution</b><small>Submit a photo and location</small></button><button class="quick-action" id="qa-map"><span class="qa-icon">⌖</span><b>Explore hotspots</b><small>View reported locations</small></button><button class="quick-action" id="qa-authority"><span class="qa-icon">♧</span><b>Find local authority</b><small>Contact a responsible department</small></button><button class="quick-action" id="qa-guide"><span class="qa-icon">✦</span><b>Prevention guide</b><small>Practical plastic reduction tips</small></button></div></section></div>`;$('quick-report').onclick=()=>openReportModal();$('qa-report').onclick=()=>openReportModal();$('view-all').onclick=()=>navigate('reports');$('qa-map').onclick=()=>navigate('map');$('qa-authority').onclick=()=>navigate('authorities');$('qa-guide').onclick=()=>navigate('awareness');}
function getReportIdentifier(record){
  if(!record||typeof record!=='object')return null;
  for(const column of ['id','report_id','report_uuid','uuid']){
    const raw=record[column];
    if(typeof raw==='string'&&raw.trim()&&raw!=='undefined'&&raw!=='null'){
      const value=raw.trim();
      if(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)){
        return {column,value};
      }
    }
  }
  return null;
}
function renderReports(){
  const ownOnly=!isOwner();
  $('page-content').innerHTML='<div class="toolbar report-toolbar"><div><h2>'+(isOwner()?'Community report management':'My pollution reports')+'</h2><p class="muted">Search, filter and open any report to see evidence and progress.</p></div><div class="toolbar-actions"><button class="solid-small" id="add-report">＋ New report</button><button class="outline-small" id="export-reports">Export CSV</button></div></div>'+workflowNotice()+'<div class="report-filter-grid"><input class="filter-input" id="report-search" placeholder="Search title, location or category…"><select id="report-status-filter" class="filter-input"><option value="">All cleanup statuses</option><option value="pending">Pending</option><option value="in_progress">In progress</option><option value="cleaned">Resolved</option></select><select id="report-review-filter" class="filter-input" '+(reportWorkflowReady?'':'disabled title="Run the database upgrade to enable verification filters"')+'><option value="">All verification states</option><option value="pending_review">Awaiting verification</option><option value="verified">Verified</option><option value="rejected">Needs correction</option></select><select id="report-severity-filter" class="filter-input"><option value="">All severity levels</option><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></div><div class="table-wrap"><table class="data-table report-table"><thead><tr><th>Report</th><th>Location</th><th>Submitted by</th><th>Date</th><th>Cleanup</th><th>Review</th><th>Actions</th></tr></thead><tbody id="reports-body"></tbody></table></div>';
  function draw(){
    const q=$('report-search').value.toLowerCase().trim(),status=$('report-status-filter').value,review=$('report-review-filter').value,severity=$('report-severity-filter').value;
    const list=reports.filter(r=>(!ownOnly||r.user_id===user.id)&&[r.title,r.location_text,r.category,r.description].some(x=>(x||'').toLowerCase().includes(q))&&(!status||r.status===status)&&(!review||r.review_status===review)&&(!severity||r.severity===severity));
    $('reports-body').innerHTML=list.length?list.map(r=>{
      const ref=getReportIdentifier(r);
      const attrs=ref?'data-id="'+esc(ref.value)+'"':'disabled title="This report has no valid UUID"';
      return '<tr><td><strong>'+esc(r.title)+'</strong><div class="muted">'+esc(r.category)+' · '+esc((r.severity||'low').toUpperCase())+'</div></td><td>'+esc(r.location_text)+'</td><td>'+esc(r.profiles?.full_name||'Community member')+'</td><td>'+dateLabel(r.created_at)+'</td><td><span class="status '+esc(r.status)+'">'+statusLabel(r.status)+'</span></td><td><span class="review-pill '+esc(r.review_status||'pending_review')+'">'+(reportWorkflowReady?reviewLabel(r.review_status):'Upgrade required')+'</span></td><td><div class="table-actions"><button data-open-report '+attrs+'>View</button>'+(isOwner()||r.user_id===user.id?'<button data-edit-report '+attrs+'>Edit</button><button class="delete" data-delete-report '+attrs+'>Delete</button>':'')+'</div></td></tr>';
    }).join(''):'<tr><td colspan="7"><div class="empty-state">No reports match these filters.</div></td></tr>';
    document.querySelectorAll('[data-open-report]:not([disabled])').forEach(b=>b.onclick=()=>openReportDetail(b.dataset.id));
    document.querySelectorAll('[data-edit-report]:not([disabled])').forEach(b=>b.onclick=()=>{const record=currentReport(b.dataset.id);if(!record)return toast('This report could not be found. Refresh reports and try again.','error');openReportModal(record);});
    document.querySelectorAll('[data-delete-report]:not([disabled])').forEach(b=>b.onclick=()=>deleteReport(b.dataset.id));
  }
  ['report-search','report-status-filter','report-review-filter','report-severity-filter'].forEach(id=>$(id).addEventListener(id==='report-search'?'input':'change',draw));
  $('add-report').onclick=()=>openReportModal();
  $('export-reports').onclick=exportCSV;
  draw();
}
async function openReportDetail(id){
  const report=currentReport(id);
  if(!report)return toast('Report not found. Refresh and try again.','error');
  const ref=getReportIdentifier(report);
  if(!ref)return toast('This report has no valid database UUID.','error');
  let activity=[],comments=[],names={};
  if(reportWorkflowReady&&(isOwner()||report.user_id===user.id)){
    const [a,c]=await Promise.all([
      db.from('report_activity').select('id,actor_id,event_type,message,created_at').eq('report_id',ref.value).order('created_at',{ascending:true}),
      db.from('report_comments').select('id,author_id,body,created_at').eq('report_id',ref.value).order('created_at',{ascending:true})
    ]);
    if(a.error||c.error){toast((a.error||c.error).message,'error');return;}
    activity=a.data||[];comments=c.data||[];
    const ids=[...new Set([...activity.map(x=>x.actor_id),...comments.map(x=>x.author_id)].filter(Boolean))];
    if(ids.length){const {data,error}=await db.from('profiles').select('id,full_name').in('id',ids);if(error){toast(error.message,'error');return;}names=Object.fromEntries((data||[]).map(x=>[x.id,x.full_name]));}
  }
  const authority=authorities.find(a=>a.id===report.assigned_authority_id);
  const timeline=reportWorkflowReady&&activity.length?activity.map(a=>'<div class="timeline-item"><span class="timeline-dot"></span><div><strong>'+esc(a.message)+'</strong><small>'+dateLabel(a.created_at)+' · '+esc(names[a.actor_id]||'EcoTrack system')+'</small></div></div>').join(''):'<p class="muted small">'+(reportWorkflowReady?'No activity recorded yet.':'Run the database upgrade to enable report history.')+'</p>';
  const commentsHtml=reportWorkflowReady&&comments.length?comments.map(c=>'<article class="report-comment"><strong>'+esc(names[c.author_id]||'Community member')+'</strong><small>'+dateLabel(c.created_at)+'</small><p>'+esc(c.body)+'</p></article>').join(''):'<p class="muted small">No comments yet.</p>';
  const ownerControls=isOwner()&&reportWorkflowReady?'<form id="report-manage-form" class="report-manage-form"><h3>Owner review & response</h3><div class="field-grid"><label>Verification<select id="manage-review"><option value="pending_review">Awaiting verification</option><option value="verified">Verified</option><option value="rejected">Needs correction</option></select></label><label>Cleanup status<select id="manage-status"><option value="pending">Pending</option><option value="in_progress">In progress</option><option value="cleaned">Resolved</option></select></label></div><div class="field"><label>Assign responsible authority</label><select id="manage-authority"><option value="">Not assigned</option>'+authorities.map(a=>'<option value="'+esc(a.id)+'">'+esc(a.department_name)+(a.verified?' · verified':' · contact unverified')+'</option>').join('')+'</select></div><div class="field"><label>Resolution / action note</label><textarea id="manage-note" maxlength="2000" placeholder="Describe inspection findings, work completed or next steps…">'+esc(report.resolution_note||'')+'</textarea></div><div class="field"><label>After-action photograph</label><input id="manage-after-photo" type="file" accept="image/jpeg,image/png,image/webp" capture="environment"><span class="form-hint">Upload relevant evidence. Images are resized before upload.</span></div><button class="solid-small" type="submit">Save report management</button></form>':'';
  $('modal-root').innerHTML='<div class="modal-backdrop"><section class="modal report-detail-modal"><div class="modal-head"><div><span class="eyebrow">REPORT DETAILS</span><h2>'+esc(report.title)+'</h2></div><button class="close-btn" data-close>×</button></div><div class="report-detail-grid"><div><span class="detail-label">Cleanup status</span><span class="status '+esc(report.status)+'">'+statusLabel(report.status)+'</span></div><div><span class="detail-label">Verification</span><span class="review-pill '+esc(report.review_status||'pending_review')+'">'+(reportWorkflowReady?reviewLabel(report.review_status):'Upgrade required')+'</span></div><div><span class="detail-label">Category / severity</span><strong>'+esc(report.category)+' / '+esc(report.severity||'low')+'</strong></div><div><span class="detail-label">Submitted</span><strong>'+dateLabel(report.created_at)+'</strong></div></div><div class="report-evidence-grid">'+(report.photo_url?'<figure><img src="'+esc(report.photo_url)+'" alt="Submitted pollution evidence"><figcaption>Submitted evidence</figcaption></figure>':'')+(report.after_photo_url?'<figure><img src="'+esc(report.after_photo_url)+'" alt="After-action evidence"><figcaption>After-action evidence</figcaption></figure>':'')+'</div><section class="detail-section"><h3>Location</h3><p>'+esc(report.location_text)+'</p><p class="muted small">'+(report.latitude!=null&&report.longitude!=null?'GPS: '+esc(report.latitude)+', '+esc(report.longitude):'No GPS coordinates supplied')+'</p>'+(report.latitude!=null&&report.longitude!=null?'<a href="https://www.openstreetmap.org/?mlat='+encodeURIComponent(report.latitude)+'&mlon='+encodeURIComponent(report.longitude)+'#map=17/'+encodeURIComponent(report.latitude)+'/'+encodeURIComponent(report.longitude)+'" target="_blank" rel="noopener">Open location map ↗</a>':'')+'</section><section class="detail-section"><h3>Description</h3><p>'+esc(report.description||'No description supplied.')+'</p></section><section class="detail-section"><h3>Authority assignment</h3><p>'+esc(authority?.department_name||'Not assigned')+'</p></section><section class="detail-section"><h3>Resolution note</h3><p>'+esc(report.resolution_note||'No resolution note recorded.')+'</p></section>'+ownerControls+'<section class="detail-section"><h3>Progress timeline</h3><div class="report-timeline">'+timeline+'</div></section><section class="detail-section"><h3>Discussion</h3><div class="report-comments">'+commentsHtml+'</div>'+(reportWorkflowReady&&(isOwner()||report.user_id===user.id)?'<form id="report-comment-form" class="report-comment-form"><textarea id="report-comment-body" maxlength="2000" required placeholder="Add an update or ask a question…"></textarea><button class="outline-small" type="submit">Post comment</button></form>':'')+'</section><div class="button-row report-detail-actions">'+(isOwner()||report.user_id===user.id?'<button class="outline-small" id="detail-edit-report">Edit report</button>':'')+'<button class="outline-small" id="detail-close">Close</button></div>'+(!reportWorkflowReady?workflowNotice():'')+'</section></div>';
  document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>$('modal-root').innerHTML='');
  $('detail-close').onclick=()=>$('modal-root').innerHTML='';
  if($('detail-edit-report'))$('detail-edit-report').onclick=()=>{$('modal-root').innerHTML='';openReportModal(report);};
  if(ownerControls){
    $('manage-review').value=report.review_status||'pending_review';
    $('manage-status').value=report.status||'pending';
    $('manage-authority').value=report.assigned_authority_id||'';
    $('report-manage-form').onsubmit=async e=>{
      e.preventDefault();const btn=e.submitter;btn.disabled=true;
      try{
        let after_photo_url=report.after_photo_url||null;
        const file=$('manage-after-photo').files[0];if(file)after_photo_url=await uploadEvidence(file);
        const review_status=$('manage-review').value,status=$('manage-status').value;
        const payload={review_status,status,assigned_authority_id:$('manage-authority').value||null,resolution_note:$('manage-note').value.trim(),after_photo_url,verified_at:review_status==='verified'?(report.verified_at||new Date().toISOString()):null,resolved_at:status==='cleaned'?(report.resolved_at||new Date().toISOString()):null};
        const {data,error}=await db.from('reports').update(payload).eq(ref.column,ref.value).select(ref.column).maybeSingle();
        if(error)throw error;if(!data)throw Error('No changes were saved. Refresh this report and try again.');
        await refreshData();toast('Report management details updated.');$('modal-root').innerHTML='';await openReportDetail(ref.value);
      }catch(err){toast(err.message||'Could not update report management.','error');}
      finally{btn.disabled=false;}
    };
  }
  if(reportWorkflowReady&&(isOwner()||report.user_id===user.id)){
    $('report-comment-form').onsubmit=async e=>{
      e.preventDefault();const btn=e.submitter;btn.disabled=true;
      try{
        const body=$('report-comment-body').value.trim();if(!body)throw Error('Write a comment before posting.');
        const {error}=await db.from('report_comments').insert({report_id:ref.value,author_id:user.id,body});
        if(error)throw error;await openReportDetail(ref.value);toast('Comment posted.');
      }catch(err){toast(err.message||'Could not post comment.','error');}
      finally{btn.disabled=false;}
    };
  }
}

function openReportModal(report=null){
  if(typeof Event!=='undefined'&&report instanceof Event)report=null;
  const edit=!!report,reportRef=edit?getReportIdentifier(report):null;
  if(edit&&!reportRef)return toast('This report has no valid database UUID and cannot be edited.','error');
  const categories=['Plastic waste','Mixed solid waste','Drain blockage','Illegal dumping','Sewage / wastewater','Air pollution / smoke','Dust pollution','Noise pollution','Water pollution','Soil contamination','Microplastic concern (unconfirmed)','Other'];
  $('modal-root').innerHTML='<div class="modal-backdrop"><section class="modal report-form-modal"><div class="modal-head"><div><span class="eyebrow">'+(edit?'UPDATE SUBMISSION':'COMMUNITY POLLUTION REPORT')+'</span><h2>'+(edit?'Edit pollution report':'Submit a detailed report')+'</h2></div><button class="close-btn" data-close>×</button></div><form id="report-form" class="modal-form"><div class="report-form-step"><b>1</b><div><strong>What did you observe?</strong><small>Provide a clear title, category and urgency.</small></div></div><div class="field"><label>Report title *</label><input id="f-title" required minlength="3" maxlength="120" value="'+esc(report?.title||'')+'" placeholder="Example: Plastic waste near the stream"></div><div class="field-grid"><div class="field"><label>Pollution category *</label><select id="f-category">'+categories.map(c=>'<option>'+esc(c)+'</option>').join('')+'</select></div><div class="field"><label>Severity *</label><select id="f-severity"><option value="low">Low — limited/localised</option><option value="medium">Medium — affecting an area</option><option value="high">High — urgent or widespread</option></select></div></div><div class="field"><label>When did you observe it?</label><input id="f-observed" type="datetime-local"></div><div class="report-form-step"><b>2</b><div><strong>Where is the pollution?</strong><small>Accurate location helps the response team find it.</small></div></div><div class="field"><label>Location / landmark *</label><input id="f-location" required maxlength="180" value="'+esc(report?.location_text||'')+'" placeholder="Village, ward, road, river or nearby landmark"></div><div class="field-grid"><div class="field"><label>Latitude</label><input id="f-lat" type="number" step="any" min="-90" max="90" value="'+(report?.latitude??'')+'" placeholder="GPS latitude"></div><div class="field"><label>Longitude</label><input id="f-lng" type="number" step="any" min="-180" max="180" value="'+(report?.longitude??'')+'" placeholder="GPS longitude"></div></div><div class="button-row"><button type="button" class="outline-small" id="get-gps">⌖ Capture GPS location</button><button type="button" class="outline-small" id="clear-gps">Clear coordinates</button></div><div class="report-form-step"><b>3</b><div><strong>Add observations and evidence</strong><small>Describe only what you can see. Do not guess the cause or identify people.</small></div></div><div class="field"><label>Description *</label><textarea id="f-description" required minlength="10" maxlength="2000" placeholder="Describe the type of pollution, approximate quantity, nearby water/drains, duration if known, and any immediate risk…">'+esc(report?.description||'')+'</textarea><small class="form-hint">Do not enter personal data, accusations or unverified scientific claims.</small></div><div class="field"><label>'+(edit?'Replace evidence photograph (optional)':'Evidence photograph (recommended)')+'</label><input id="f-photo" type="file" accept="image/jpeg,image/png,image/webp" capture="environment"><small class="form-hint">JPEG, PNG or WebP. Images are resized in your browser before upload. Maximum original size: 15 MB.</small><div id="report-photo-preview">'+(report?.photo_url?'<img class="photo-preview" src="'+esc(report.photo_url)+'" alt="Current report evidence">':'')+'</div></div><label class="report-consent"><input id="f-confirm" type="checkbox" required '+(edit?'checked':'')+'> I confirm this report is based on my observation and the photo/location may be shared with authorised EcoTrack responders.</label><div class="report-form-footer"><button class="solid-small" id="report-submit" type="submit">'+(edit?'Save report changes':'Submit report')+'</button><button class="outline-small" type="button" data-close>Cancel</button></div></form></section></div>';
  $('f-category').value=report?.category||'Plastic waste';
  $('f-severity').value=report?.severity||'low';
  if(report?.observed_at||report?.created_at){const observed=new Date(report.observed_at||report.created_at);observed.setMinutes(observed.getMinutes()-observed.getTimezoneOffset());$('f-observed').value=observed.toISOString().slice(0,16);}
  document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>$('modal-root').innerHTML='');
  $('clear-gps').onclick=()=>{$('f-lat').value='';$('f-lng').value='';};
  $('get-gps').onclick=()=>{
    if(!navigator.geolocation)return toast('Location is not supported by this browser.','error');
    const button=$('get-gps');button.disabled=true;button.textContent='Getting location…';
    navigator.geolocation.getCurrentPosition(p=>{
      $('f-lat').value=p.coords.latitude.toFixed(6);$('f-lng').value=p.coords.longitude.toFixed(6);
      toast('GPS location captured. Check the landmark before submitting.');
      button.disabled=false;button.textContent='⌖ Capture GPS location';
    },e=>{
      toast(e.message||'Could not access location. Check browser permission.','error');
      button.disabled=false;button.textContent='⌖ Capture GPS location';
    },{enableHighAccuracy:true,timeout:15000,maximumAge:60000});
  };
  $('f-photo').onchange=()=>{
    const file=$('f-photo').files[0];if(!file)return;
    if(!file.type.startsWith('image/'))return toast('Choose an image file.','error');
    const url=URL.createObjectURL(file);
    $('report-photo-preview').innerHTML='<img class="photo-preview" src="'+url+'" alt="Selected evidence preview">';
  };
  $('report-form').onsubmit=async e=>{
    e.preventDefault();const btn=$('report-submit');btn.disabled=true;btn.textContent=edit?'Saving…':'Submitting…';
    try{
      if(edit&&(!reportRef||!reportRef.value))throw Error('The report UUID is missing. Refresh reports and reopen the record.');
      const lat=$('f-lat').value===''?null:Number($('f-lat').value),lng=$('f-lng').value===''?null:Number($('f-lng').value);
      if((lat===null)!==(lng===null))throw Error('Enter both latitude and longitude, or clear both values.');
      if(lat!==null&&(!Number.isFinite(lat)||lat< -90||lat>90))throw Error('Latitude must be between -90 and 90.');
      if(lng!==null&&(!Number.isFinite(lng)||lng< -180||lng>180))throw Error('Longitude must be between -180 and 180.');
      let photo_url=report?.photo_url||null;const file=$('f-photo').files[0];if(file)photo_url=await uploadEvidence(file);
      const observedValue=$('f-observed').value?new Date($('f-observed').value):new Date();
      if(Number.isNaN(observedValue.getTime())||observedValue.getTime()>Date.now()+60000)throw Error('Observation time cannot be in the future.');
      const payload={title:$('f-title').value.trim(),category:$('f-category').value,severity:$('f-severity').value,location_text:$('f-location').value.trim(),latitude:lat,longitude:lng,description:$('f-description').value.trim(),photo_url,observed_at:observedValue.toISOString()};
      if(edit){
        let result=await db.from('reports').update(payload).eq(reportRef.column,reportRef.value).select(reportRef.column).maybeSingle();
        if(result.error&&/observed_at|schema cache/i.test(result.error.message||'')){
          delete payload.observed_at;
          result=await db.from('reports').update(payload).eq(reportRef.column,reportRef.value).select(reportRef.column).maybeSingle();
        }
        if(result.error)throw result.error;if(!result.data)throw Error('No report was updated. Check report permissions and refresh.');
      }else{
        payload.user_id=user.id;
        let result=await db.from('reports').insert(payload);
        if(result.error&&/observed_at|schema cache/i.test(result.error.message||'')){
          delete payload.observed_at;
          result=await db.from('reports').insert(payload);
        }
        if(result.error)throw result.error;
      }
      await refreshData();$('modal-root').innerHTML='';toast(edit?'Report updated.':'Report submitted. Track its progress in My pollution reports.');navigate('reports');
    }catch(err){toast(err.message||'Could not save report.','error');}
    finally{btn.disabled=false;btn.textContent=edit?'Save report changes':'Submit report';}
  };
}

async function deleteReport(id,column='id'){
  if(!id||id==='undefined'||!column)return toast('This report has no valid UUID and cannot be deleted. Refresh reports and try again.','error');
  if(!confirm('Delete this pollution report? This cannot be undone.'))return;
  const {data:deleted,error}=await db.from('reports').delete().eq(column,id).select(column).maybeSingle();
  if(error)return toast(error.message,'error');
  if(!deleted)return toast('No report was deleted. Refresh reports and try again.','error');
  await refreshData();
  toast('Report deleted.');
  navigate('reports');
}
async function changeStatus(id,column='id'){
  if(!id||id==='undefined'||!column)return toast('This report has no valid UUID. Refresh reports and try again.','error');
  const current=reports.find(r=>{const ref=getReportIdentifier(r);return ref&&ref.value===id&&ref.column===column;});
  if(!current)return toast('This report could not be found. Refresh reports and try again.','error');
  const next=prompt('Enter status: pending, in_progress or cleaned',current.status||'pending');
  if(!next)return;
  if(!['pending','in_progress','cleaned'].includes(next))return toast('Invalid status value.','error');
  const {data:updated,error}=await db.from('reports').update({status:next}).eq(column,id).select(column).maybeSingle();
  if(error)return toast(error.message,'error');
  if(!updated)return toast('No report status was changed. Refresh reports and try again.','error');
  await refreshData();
  toast('Cleanup status updated.');
  navigate('reports');
}
function renderMap(){const located=reports.filter(r=>r.latitude!==null&&r.latitude!==undefined&&r.longitude!==null&&r.longitude!==undefined&&Number.isFinite(Number(r.latitude))&&Number.isFinite(Number(r.longitude)));$('page-content').innerHTML=`<div class="welcome-row"><div><span class="eyebrow">GEOGRAPHIC REPORT VIEW</span><h2>Community pollution hotspots</h2><p>Map pins show submitted reports with available GPS coordinates.</p></div><button class="outline-small" id="map-refresh">Refresh reports</button></div><section class="panel"><div class="panel-head"><h3>Reported locations</h3><small>${located.length} mapped reports</small></div><div id="hotspot-map"></div><div class="map-legend"><span><i class="legend-dot" style="background:#d19a39"></i>Pending</span><span><i class="legend-dot" style="background:#507bc2"></i>In progress</span><span><i class="legend-dot" style="background:#3b9862"></i>Cleaned</span></div></section>`;$('map-refresh').onclick=async()=>{await refreshData();renderMap();};if(!window.L)return toast('Map library could not load. Check your internet connection.','error');if(map){map.remove();map=null;}map=L.map('hotspot-map').setView([20.5937,78.9629],5);L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; OpenStreetMap contributors'}).addTo(map);const bounds=[];located.forEach(r=>{const color={pending:'#d19a39',in_progress:'#507bc2',cleaned:'#3b9862'}[r.status]||'#d19a39';const marker=L.circleMarker([r.latitude,r.longitude],{radius:8,color:'#fff',weight:2,fillColor:color,fillOpacity:.95}).addTo(map);marker.bindPopup(`<strong>${esc(r.title)}</strong><br>${esc(r.location_text)}<br><small>${statusLabel(r.status)} · ${dateLabel(r.created_at)}</small>`);bounds.push([r.latitude,r.longitude]);});if(bounds.length)map.fitBounds(bounds,{padding:[30,30],maxZoom:13});setTimeout(()=>map.invalidateSize(),150);}
function renderAuthorities(){const list=authorities.map(a=>`<article class="authority-card"><div class="panel-head"><h3>${esc(a.department_name)}</h3><span class="status ${a.verified?'cleaned':'pending'}">${a.verified?'Verified':'Unverified'}</span></div><p>${esc(a.description||'Local authority contact information.')}</p><div class="authority-meta"><span>☎ ${esc(a.phone||'Phone not provided')}</span><span>✉ ${esc(a.email||'Email not provided')}</span><span>⌖ ${esc(a.areas||'Area not specified')}</span><span>Ref: ${esc(a.department_number||'Not provided')}</span></div><div class="authority-actions">${isOwner()?`<button class="outline-small" data-edit-authority="${a.id}">Edit</button><button class="danger-small" data-delete-authority="${a.id}">Delete</button>`:''}${a.phone?`<a href="tel:${esc(a.phone.replace(/[^+\d]/g,''))}">Call department</a>`:''}${a.email?`<a href="mailto:${esc(a.email)}?subject=${encodeURIComponent('Pollution report via EcoTrack')}">Email department</a>`:''}${a.website?`<a href="${esc(a.website)}" target="_blank" rel="noopener">Official website ↗</a>`:''}</div></article>`).join('');$('page-content').innerHTML=`<div class="toolbar"><h2>Municipality & cleaning departments</h2>${isOwner()?'<button class="solid-small" id="add-authority">＋ Add authority</button>':''}</div>${list?`<div class="authority-grid">${list}</div>`:'<div class="panel empty-state"><strong>No authority contacts have been added.</strong>Owners can add verified municipal and cleaning department information here.</div>'}`;if(isOwner()){$('add-authority').onclick=()=>openAuthorityModal();document.querySelectorAll('[data-edit-authority]').forEach(b=>b.onclick=()=>openAuthorityModal(authorities.find(a=>a.id===b.dataset.editAuthority)));document.querySelectorAll('[data-delete-authority]').forEach(b=>b.onclick=async()=>{if(!confirm('Delete this authority contact?'))return;const {error}=await db.from('authorities').delete().eq('id',b.dataset.deleteAuthority);if(error)return toast(error.message,'error');await refreshData();toast('Authority contact deleted.');renderAuthorities();});}}
function openAuthorityModal(authority=null){ const edit=!!authority; $('modal-root').innerHTML=`<div class="modal-backdrop"><section class="modal"><div class="modal-head"><h2>${edit?'Edit local authority':'Add local authority'}</h2><button class="close-btn" data-close>×</button></div><form id="authority-form" class="modal-form"><div class="field"><label>Department / municipality name</label><input id="a-name" required value="${esc(authority?.department_name||'')}"></div><div class="field-grid"><div class="field"><label>Department number</label><input id="a-number" value="${esc(authority?.department_number||'')}"></div><div class="field"><label>Phone number</label><input id="a-phone" type="tel" value="${esc(authority?.phone||'')}"></div></div><div class="field-grid"><div class="field"><label>Official email</label><input id="a-email" type="email" value="${esc(authority?.email||'')}"></div><div class="field"><label>Official website</label><input id="a-website" type="url" placeholder="https://" value="${esc(authority?.website||'')}"></div></div><div class="field"><label>Areas under responsibility</label><input id="a-areas" placeholder="Wards, villages or localities" value="${esc(authority?.areas||'')}"></div><div class="field"><label>Description / instructions</label><textarea id="a-description">${esc(authority?.description||'')}</textarea></div><label><input id="a-verified" type="checkbox" style="width:auto" ${authority?.verified?'checked':''}> Mark as verified (only after checking official source)</label><div class="button-row"><button class="solid-small">${edit?'Save changes':'Save authority'}</button><button type="button" class="outline-small" data-close>Cancel</button></div></form></section></div>`;document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>$('modal-root').innerHTML='');$('authority-form').onsubmit=async e=>{e.preventDefault();const payload={department_name:$('a-name').value.trim(),department_number:$('a-number').value.trim(),phone:$('a-phone').value.trim(),email:$('a-email').value.trim(),website:$('a-website').value.trim(),areas:$('a-areas').value.trim(),description:$('a-description').value.trim(),verified:$('a-verified').checked};const result=edit?await db.from('authorities').update(payload).eq('id',authority.id):await db.from('authorities').insert(payload);if(result.error)return toast(result.error.message,'error');$('modal-root').innerHTML='';await refreshData();toast(edit?'Authority contact updated.':'Authority contact added.');renderAuthorities();};}
async function renderUsers(){const {data,error}=await db.from('profiles').select('id,full_name,role,created_at').order('created_at',{ascending:false});if(error)return toast(error.message,'error');allProfiles=data||[];$('page-content').innerHTML=`<div class="toolbar"><h2>Registered community accounts</h2><span class="muted">${allProfiles.length} accounts</span></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Name</th><th>Account type</th><th>Joined</th><th>Action</th></tr></thead><tbody>${allProfiles.map(p=>`<tr><td>${esc(p.full_name||'Member')}</td><td>${esc(p.role)}</td><td>${dateLabel(p.created_at)}</td><td>${p.id!==user.id?`<button class="outline-small" data-revoke="${p.id}">Revoke Owner role</button>`:'Current account'}</td></tr>`).join('')}</tbody></table></div><p class="form-hint">Role changes are performed by the secure database function. This action only removes Owner privileges; it does not delete an account.</p>`;document.querySelectorAll('[data-revoke]').forEach(b=>b.onclick=async()=>{if(!confirm('Remove Owner access from this account?'))return;const {error}=await db.rpc('revoke_owner_role',{p_user_id:b.dataset.revoke});if(error)return toast(error.message,'error');toast('Owner access revoked.');renderUsers();});}
async function copyInviteCode(code){
  const value=String(code||'');
  if(!value)return toast('This older invitation has no recoverable code. Generate a new one.','error');
  try{
    if(navigator.clipboard&&window.isSecureContext){
      await navigator.clipboard.writeText(value);
    }else{
      const field=document.createElement('textarea');
      field.value=value;field.setAttribute('readonly','');
      field.style.position='fixed';field.style.opacity='0';field.style.pointerEvents='none';
      document.body.appendChild(field);field.select();
      const copied=document.execCommand('copy');field.remove();
      if(!copied)throw new Error('Copy was blocked by this browser.');
    }
    toast('Invitation code copied.');
  }catch(err){
    const field=document.getElementById('invite-copy-fallback');
    if(field){field.focus();field.select();}
    toast('Automatic copy was blocked. Select the code and press Ctrl+C.','error');
  }
}
async function renderInvites(){
  const {data,error}=await db.from('owner_invites').select('id,code,created_at,expires_at,used_at,used_by').order('created_at',{ascending:false});
  if(error)return toast(error.message,'error');
  const rows=(data||[]).map(i=>{
    const used=!!i.used_at;const expired=!used&&!!i.expires_at&&new Date(i.expires_at).getTime()<=Date.now();
    const code=i.code?'<code class="invite-code" id="invite-code-'+esc(i.id)+'">'+esc(i.code)+'</code>':'<span class="muted">Older code cannot be recovered</span>';
    const actions=i.code&&!used&&!expired?'<button class="outline-small" data-copy-invite="'+esc(i.id)+'">Copy</button><button class="danger-small" data-delete-invite="'+esc(i.id)+'">Delete</button>':
      '<button class="danger-small" data-delete-invite="'+esc(i.id)+'">'+(used?'Delete record':expired?'Delete expired code':'Delete old code')+'</button>';
    return '<tr><td>'+dateLabel(i.created_at)+'</td><td>'+code+'</td><td>'+(used?'<span class="status cleaned">Used once</span>':expired?'<span class="status pending">Expired before update</span>':'<span class="status pending">Active · no expiry</span>')+'</td><td><div class="table-actions">'+actions+'</div></td></tr>';
  }).join('');
  const activeCount=(data||[]).filter(i=>!i.used_at&&(!i.expires_at||new Date(i.expires_at).getTime()>Date.now())).length;
  $('page-content').innerHTML='<div class="toolbar"><div><h2>Owner invitation codes</h2><p class="muted">Codes remain valid until redeemed once or deleted by an Owner. They do not expire automatically.</p></div><button class="solid-small" id="make-invite">＋ Generate permanent code</button></div><div class="panel invite-panel"><div class="panel-head"><h3>Invitation management</h3><small>'+activeCount+' active</small></div><p class="muted">Keep each code private. Copy it any time while it remains active. Deleting a code immediately prevents anyone from redeeming it.</p><div class="table-wrap"><table class="data-table invite-table"><thead><tr><th>Created</th><th>Invitation code</th><th>Status</th><th>Actions</th></tr></thead><tbody>'+(rows||'<tr><td colspan="4"><div class="empty-state">No invitations yet. Generate a permanent code to invite another Owner.</div></td></tr>')+'</tbody></table></div></div>';
  $('make-invite').onclick=async()=>{
    const btn=$('make-invite');btn.disabled=true;btn.textContent='Generating…';
    try{
      const {data:code,error:rpcError}=await db.rpc('create_owner_invite');
      if(rpcError)throw rpcError;
      await renderInvites();
      toast('Permanent Owner invitation created. It is visible below and can be copied any time.');
      const codeNode=Array.from(document.querySelectorAll('.invite-code')).find(node=>node.textContent===code);
      if(codeNode){codeNode.closest('tr').classList.add('invite-new');codeNode.scrollIntoView({behavior:'smooth',block:'center'});}
    }catch(err){toast(err.message||'Could not create an invitation.','error');const button=$('make-invite');if(button){button.disabled=false;button.textContent='＋ Generate permanent code';}}
  };
  document.querySelectorAll('[data-copy-invite]').forEach(btn=>btn.onclick=()=>copyInviteCode($('invite-code-'+btn.dataset.copyInvite)?.textContent));
  document.querySelectorAll('[data-delete-invite]').forEach(btn=>btn.onclick=async()=>{
    const row=btn.closest('tr');const used=!!row?.querySelector('.status.cleaned');
    const message=used?'Delete this redeemed invitation record?':'Delete this invitation permanently? Anyone who has not yet redeemed it will no longer be able to use it.';
    if(!confirm(message))return;
    btn.disabled=true;
    const {error:deleteError}=await db.rpc('delete_owner_invite',{p_invite_id:btn.dataset.deleteInvite});
    if(deleteError){btn.disabled=false;return toast(deleteError.message||'Could not delete the invitation.','error');}
    toast('Invitation deleted. Its code is now invalid.');await renderInvites();
  });
}
function renderAwareness(){
  const groups=window.ECOTRACK_REMEDIES||[];
  let selected='all';
  const actors={
    household:['household','farmers','vehicle owners','drivers'],
    community:['community','schools','residents'],
    authority:['local authorities','regulators'],
    business:['industry','builders','operators','businesses','producers','transport']
  };
  $('page-content').innerHTML=`<div class="welcome-row remedy-welcome"><div><span class="eyebrow">PRACTICAL ENVIRONMENTAL ACTION</span><h2>Remedial measures library</h2><p>Action plans for households, communities, institutions, businesses and local authorities.</p></div><span class="remedy-count">${groups.reduce((n,g)=>n+g.measures.length,0)} practical measures</span></div>
  <section class="remedy-hero"><img src="assets/remedies/community-cleanup.svg" alt="Community volunteers carrying out a safe cleanup"><div><span class="eyebrow">FROM REPORTING TO RESOLUTION</span><h3>Prevent pollution at its source.</h3><p>Explore practical steps, find who can take action, and track whether the pollution returns. Choose safe actions and contact trained services for hazardous waste or polluted sites.</p></div></section>
  <div class="remedy-controls"><label class="remedy-search-label">Search measures<input id="remedy-search" type="search" placeholder="Try: drains, plastic, compost, dust…"></label><label class="remedy-role-label">Show actions for<select id="remedy-role"><option value="all">Everyone</option><option value="household">Households and individuals</option><option value="community">Community and schools</option><option value="authority">Local authorities and regulators</option><option value="business">Businesses, builders and industry</option></select></label></div>
  <div class="remedy-chips" id="remedy-chips"><button class="remedy-chip active" data-topic="all">All topics</button>${groups.map(g=>`<button class="remedy-chip" data-topic="${esc(g.id)}">${esc(g.name)}</button>`).join('')}</div>
  <div id="remedy-results" aria-live="polite"></div>
  <section class="remedy-safety"><strong>Safety first</strong><p>Do not enter drains, sewers or flowing water; do not handle chemicals, medical waste, unknown containers or dead animals. Keep away, warn others from a safe distance and report hazards to trained responders. Follow local collection rules and obtain permission before working on public or private land.</p></section>
  <section class="remedy-sources"><h3>Guidance and official references</h3><a href="https://www.moef.gov.in/uploads/pdf-uploads/pdf_69a16e3b04c107.91022257.pdf" target="_blank" rel="noopener">MoEFCC — Solid Waste Management Rules, 2026 (Gazette) ↗</a><a href="https://www.unep.org/beatpollution/beat-plastic-pollution" target="_blank" rel="noopener">UN Environment Programme — Beat Plastic Pollution ↗</a><a href="https://cpcb.nic.in/openpdffile.php?id=UHVibGljYXRpb25GaWxlLzQ2MzRfMTcyMDQyNDU4MF9tZWRpYWhwaG90bzI0NDc4LnBkZg==" target="_blank" rel="noopener">CPCB — Standard operating procedure for plastic-waste assessment ↗</a><a href="https://cpcb.nic.in/openpdffile.php?id=TGF0ZXN0RmlsZS9fMTczNjUwNjg2OV9tZWRpYWhwaG90bzcyMDcucGRm" target="_blank" rel="noopener">CPCB — Extended Producer Responsibility guidance ↗</a></section>`;
  const search=$('remedy-search');
  const role=$('remedy-role');
  function paint(){
    const q=search.value.trim().toLowerCase();
    const who=role.value;
    const visible=groups.filter(g=>selected==='all'||g.id===selected).map(g=>{
      const matching=g.measures.filter(m=>{
        const text=[m[0],m[1],m[2],m[3],g.name,g.intro].join(' ').toLowerCase();
        const actorOk=who==='all'||(actors[who]||[]).some(term=>m[1].toLowerCase().includes(term));
        return actorOk&&(!q||text.includes(q));
      });
      return {...g,matching};
    }).filter(g=>g.matching.length);
    const total=visible.reduce((n,g)=>n+g.matching.length,0);
    if(!total){
      $('remedy-results').innerHTML='<div class="empty-state remedy-empty"><strong>No matching measures found</strong>Try another search word or select a different audience.</div>';
      return;
    }
    $('remedy-results').innerHTML=`<div class="remedy-result-summary">Showing <strong>${total}</strong> measure(s) across <strong>${visible.length}</strong> topic(s).</div><div class="remedy-topic-list">${visible.map(g=>`<section class="remedy-topic"><div class="remedy-topic-head"><img src="${esc(g.image)}" alt="${esc(g.alt)}" loading="lazy"><div><span class="eyebrow">REMEDY CATEGORY</span><h3>${esc(g.name)}</h3><p>${esc(g.intro)}</p><span class="remedy-topic-count">${g.matching.length} measure(s)</span></div></div><div class="remedy-measure-grid">${g.matching.map(m=>`<article class="remedy-measure"><div class="remedy-measure-meta"><span>${esc(m[1])}</span></div><h4>${esc(m[0])}</h4><p>${esc(m[2])}</p><div class="remedy-benefit"><strong>Expected contribution</strong><span>${esc(m[3])}</span></div></article>`).join('')}</div></section>`).join('')}</div>`;
  }
  document.querySelectorAll('[data-topic]').forEach(button=>button.onclick=()=>{
    selected=button.dataset.topic;
    document.querySelectorAll('[data-topic]').forEach(b=>b.classList.toggle('active',b===button));
    paint();
  });
  search.oninput=paint;
  role.onchange=paint;
  paint();
}
function renderSettings(){$('page-content').innerHTML=`<div class="welcome-row"><div><span class="eyebrow">YOUR ACCOUNT</span><h2>Settings</h2><p>Review your EcoTrack account details.</p></div></div><section class="settings-card"><h3>Account information</h3><p><b>Name:</b> ${esc(profile.full_name||'—')}<br><b>Email:</b> ${esc(user.email||'—')}<br><b>Account type:</b> ${isOwner()?'Owner':'People'}<br><b>Member since:</b> ${dateLabel(profile.created_at)}</p></section><section class="settings-card"><h3>Password and security</h3><p>Use password recovery from the sign-in page if you need to reset your password. Never share your password or Owner invitation codes.</p><button class="outline-small" id="send-reset">Send password reset email</button></section><section class="settings-card"><h3>Application information</h3><p>EcoTrack is a community reporting platform. A photograph can document visible waste but cannot scientifically identify microplastics. GPS access and internet connectivity are needed for location and map features.</p></section>`;$('send-reset').onclick=async()=>{const {error}=await db.auth.resetPasswordForEmail(user.email,{redirectTo:location.origin+location.pathname});toast(error?error.message:'Password reset email requested.',error?'error':'');};}
function exportCSV(){const rows=reports.filter(r=>isOwner()||r.user_id===user.id),head=['id','title','category','severity','location','latitude','longitude','status','review_status','observed_at','created_at','updated_at','description'];const csv=[head.join(','),...rows.map(r=>[r.id,r.title,r.category,r.severity,r.location_text,r.latitude,r.longitude,r.status,r.review_status,r.observed_at,r.created_at,r.updated_at,r.description].map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(','))].join('\r\n');const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));a.download='ecotrack-reports.csv';a.click();URL.revokeObjectURL(a.href);}
if(configured&&window.supabase){db=window.supabase.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_ANON_KEY);db.auth.getSession().then(({data})=>{if(data.session)enterApp(data.session.user).catch(e=>toast(e.message,'error'));});db.auth.onAuthStateChange((event,session)=>{if(event==='SIGNED_OUT'){user=null;profile=null;$('app-view').classList.add('hidden');$('auth-view').classList.remove('hidden');authTab('login');}});}else{const seen=localStorage.getItem('ecotrack_seen_before')==='1';authTab(seen?'login':'register');localStorage.setItem('ecotrack_seen_before','1');}
if('serviceWorker'in navigator&&location.protocol.startsWith('http'))window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(()=>{}));
})();
