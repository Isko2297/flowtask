/* FlowTask — vanilla JS + Supabase Realtime */
const cfg = window.SUPABASE_CONFIG || {};
const supabaseReady = cfg.url && cfg.anonKey && !cfg.url.includes("YOUR-PROJECT");
const db = supabaseReady ? window.supabase.createClient(cfg.url, cfg.anonKey) : null;

const state = {
  session: null,
  tasks: [],
  comments: [],
  people: [],
  filter: "today",
  search: "",
  editingTask: null,
  authSignup: false,
  channel: null
};

const $ = (id) => document.getElementById(id);
const todayISO = () => new Date().toISOString().slice(0,10);
const esc = (s="") => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[c]));
const initials = (name="") => name.trim().split(/\s+/).slice(0,2).map(x=>x[0]).join("").toUpperCase() || "?";
const fmtDate = (d) => d ? new Date(d+"T00:00:00").toLocaleDateString("ru-RU",{day:"numeric",month:"short"}) : "";
const toast = (msg, type="") => { const el=document.createElement("div"); el.className=`toast ${type}`; el.textContent=msg; $("toast-root").appendChild(el); setTimeout(()=>el.remove(),2800); };

function setSync(text, good=true){
  $("sync-status").innerHTML = `<span class="sync-dot" style="background:${good?'#31c46a':'#ff9f0a'}"></span> ${esc(text)}`;
}

async function init(){
  bindUI();
  if(!supabaseReady){
    $("auth-screen").classList.remove("hidden");
    $("auth-hint").innerHTML = "Сначала настройте <b>config.js</b> по инструкции в README.";
    $("auth-submit").disabled = true;
    $("auth-toggle").disabled = true;
    return;
  }
  const {data:{session}} = await db.auth.getSession();
  if(session) await enterApp(session);
  db.auth.onAuthStateChange(async (_event, session) => {
    if(session && !state.session) await enterApp(session);
    if(!session){ state.session=null; $("app").classList.add("hidden"); $("auth-screen").classList.remove("hidden"); }
  });
}

function bindUI(){
  $("auth-form").addEventListener("submit", handleAuth);
  $("auth-toggle").addEventListener("click", ()=>{state.authSignup=!state.authSignup; $("auth-submit").textContent=state.authSignup?"Зарегистрироваться":"Войти"; $("auth-toggle").textContent=state.authSignup?"Уже есть аккаунт":"Создать аккаунт";});
  $("logout").onclick = ()=>db?.auth.signOut();
  $("new-task").onclick = ()=>openTaskModal();
  $("new-task-side").onclick = ()=>openTaskModal();
  document.querySelectorAll("[data-action=new]").forEach(b=>b.onclick=()=>openTaskModal());
  document.querySelectorAll("[data-filter]").forEach(b=>b.onclick=()=>setFilter(b.dataset.filter));
  $("search").addEventListener("input", e=>{state.search=e.target.value.toLowerCase();render();});
  $("task-form").addEventListener("submit", saveTask);
  $("delete-task").onclick = deleteTask;
  $("task-progress").addEventListener("input", e=>$("progress-value").textContent=e.target.value+"%");
  $("task-status").addEventListener("change", e=>{
    if(e.target.value==="done") $("task-progress").value=100;
    else if(e.target.value==="in_progress" && Number($("task-progress").value)===100) $("task-progress").value=75;
    $("progress-value").textContent=$("task-progress").value+"%";
    updateBadge(e.target.value);
  });
  $("add-comment").onclick=addComment;
  $("add-person").onclick=openPersonModal;
  $("person-form").addEventListener("submit", savePerson);
  document.addEventListener("click", e=>{
    if(e.target.matches("[data-close-modal]")) closeTaskModal();
    if(e.target.matches("[data-close-person]")) closePersonModal();
  });
  $("mobile-open-sidebar").onclick=()=>document.querySelector(".sidebar").classList.add("open");
  $("mobile-close-sidebar").onclick=()=>document.querySelector(".sidebar").classList.remove("open");
}

async function handleAuth(e){
  e.preventDefault();
  if(!db) return;
  const email=$("auth-email").value.trim(), password=$("auth-password").value;
  $("auth-submit").disabled=true;
  const res = state.authSignup ? await db.auth.signUp({email,password}) : await db.auth.signInWithPassword({email,password});
  $("auth-submit").disabled=false;
  if(res.error){toast(res.error.message,"error");return}
  if(state.authSignup) toast("Аккаунт создан. Если включено подтверждение email — проверьте почту.","success");
}

async function enterApp(session){
  state.session=session;
  $("auth-screen").classList.add("hidden"); $("app").classList.remove("hidden");
  setSync("Загрузка…");
  await Promise.all([loadTasks(),loadPeople()]);
  subscribeRealtime();
  render();
}

async function loadTasks(){
  const {data,error}=await db.from("tasks").select("*").order("created_at",{ascending:false});
  if(error){toast(error.message,"error");return}
  state.tasks=data||[];
  const {data:cdata,error:cerror}=await db.from("comments").select("*").order("created_at",{ascending:true});
  if(!cerror) state.comments=cdata||[];
  setSync("Синхронизировано");
}
async function loadPeople(){
  const {data,error}=await db.from("people").select("*").order("name");
  if(!error) state.people=data||[];
  populateAssignees();
}
function subscribeRealtime(){
  if(state.channel) db.removeChannel(state.channel);
  state.channel=db.channel("flowtask-realtime")
    .on("postgres_changes",{event:"*",schema:"public",table:"tasks",filter:`user_id=eq.${state.session.user.id}`}, payload=>{
      if(payload.eventType==="INSERT") state.tasks.unshift(payload.new);
      if(payload.eventType==="UPDATE") state.tasks=state.tasks.map(t=>t.id===payload.new.id?payload.new:t);
      if(payload.eventType==="DELETE") state.tasks=state.tasks.filter(t=>t.id!==payload.old.id);
      render(); setSync("Синхронизировано");
    })
    .on("postgres_changes",{event:"*",schema:"public",table:"comments",filter:`user_id=eq.${state.session.user.id}`}, async ()=>{
      const {data}=await db.from("comments").select("*").order("created_at",{ascending:true}); state.comments=data||[]; renderCommentsIfOpen();
    })
    .on("postgres_changes",{event:"*",schema:"public",table:"people",filter:`user_id=eq.${state.session.user.id}`}, async ()=>{await loadPeople();render();})
    .subscribe();
}

function visibleTasks(){
  let list=[...state.tasks];
  if(state.filter==="today") list=list.filter(t=>t.status==="todo" && t.due_date===todayISO());
  if(state.filter==="inprogress") list=list.filter(t=>t.status==="in_progress");
  if(state.filter==="completed") list=list.filter(t=>t.status==="done");
  if(state.filter==="overdue") list=list.filter(t=>t.status!=="done" && t.due_date<todayISO());
  if(state.filter==="all") {}
  if(state.search) list=list.filter(t=>`${t.title} ${t.description||""} ${t.assignee_name||""}`.toLowerCase().includes(state.search));
  return list;
}
function render(){
  const all=state.tasks;
  const today=all.filter(t=>t.status==="todo"&&t.due_date===todayISO());
  const progress=all.filter(t=>t.status==="in_progress");
  const done=all.filter(t=>t.status==="done");
  const overdue=all.filter(t=>t.status!=="done"&&t.due_date<todayISO());
  $("count-today").textContent=today.length; $("count-all").textContent=all.length; $("count-completed").textContent=done.length; $("count-overdue").textContent=overdue.length;
  $("list-today").textContent=today.length; $("list-inprogress").textContent=progress.length; $("list-completed").textContent=done.length;
  $("stat-today").textContent=today.length; $("stat-progress").textContent=progress.length; $("stat-done").textContent=done.length;
  const avg=all.length?Math.round(all.reduce((s,t)=>s+(t.progress||0),0)/all.length):0; $("stat-percent").textContent=avg+"%";
  $("today-column-count").textContent=today.length; $("progress-column-count").textContent=progress.length; $("completed-column-count").textContent=done.length;
  const q=state.search;
  const filter=(arr)=>q?arr.filter(t=>`${t.title} ${t.description||""} ${t.assignee_name||""}`.toLowerCase().includes(q)):arr;
  $("today-list").innerHTML=cards(filter(today),"today");
  $("progress-list").innerHTML=cards(filter(progress),"progress");
  $("completed-list").innerHTML=cards(filter(done),"done");
  document.querySelectorAll(".nav-card").forEach(b=>b.classList.toggle("active",b.dataset.filter===state.filter));
  $("page-title").textContent={today:"Сегодня",all:"Все задачи",completed:"Завершено",inprogress:"В работе",overdue:"Просрочено"}[state.filter]||"Сегодня";
  renderPeople();
}
function cards(list,type){
  if(!list.length) return `<div class="empty"><strong>${type==="today"?"Нет новых задач":type==="progress"?"Нет задач в работе":"Пока ничего не завершено"}</strong>${type==="today"?"Добавьте задачу на сегодня.":""}</div>`;
  return list.map(t=>{
    const person=t.assignee_name?`<span class="chip assignee"><span class="avatar" style="width:16px;height:16px;font-size:7px">${esc(initials(t.assignee_name))}</span>${esc(t.assignee_name)}</span>`:"";
    return `<article class="task-card ${type==="done"?"done-card":""}" data-id="${t.id}">
      <div class="task-title">${esc(t.title)}</div>
      ${t.description?`<div class="task-desc">${esc(t.description)}</div>`:""}
      <div class="task-meta">${person}<span class="chip">${fmtDate(t.due_date)}</span>${type==="progress"?`<span class="chip">${t.progress||0}%</span>`:""}</div>
      <div class="progress-line"><i style="width:${t.progress||0}%"></i></div>
      <div class="task-footer"><span class="task-date">${type==="done"?"Завершена":"Обновлено"}</span>${type==="today"?`<button class="start-btn" data-start="${t.id}">Начать →</button>`:`<button class="start-btn" data-open="${t.id}">Открыть</button>`}</div>
    </article>`;
  }).join("");
}
document.addEventListener("click", async e=>{
  const start=e.target.closest("[data-start]"); const open=e.target.closest("[data-open]");
  const card=e.target.closest(".task-card");
  if(start){e.stopPropagation();await quickStart(start.dataset.start);return}
  if(open){e.stopPropagation();openTaskModal(open.dataset.open);return}
  if(card) openTaskModal(card.dataset.id);
});
async function quickStart(id){
  const t=state.tasks.find(x=>x.id===id); if(!t)return;
  await updateTask(id,{status:"in_progress",progress:Math.max(5,t.progress||0)});
}
function setFilter(filter){
  state.filter=filter; document.querySelector(".sidebar")?.classList.remove("open"); render();
}
function populateAssignees(){
  $("task-assignee").innerHTML='<option value="">Не назначен</option>'+state.people.map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join("");
}
function renderPeople(){
  $("people-list").innerHTML=state.people.length?state.people.map(p=>`<div class="person-row"><span class="avatar">${esc(initials(p.name))}</span><span>${esc(p.name)}</span></div>`).join(""):`<div class="person-row"><span>Пока нет людей</span></div>`;
}
function openTaskModal(id=null){
  state.editingTask=id?state.tasks.find(t=>t.id===id):null;
  const t=state.editingTask;
  $("task-id").value=t?.id||"";
  $("modal-title").textContent=t?"Редактировать задачу":"Новая задача";
  $("task-title").value=t?.title||""; $("task-date").value=t?.due_date||todayISO(); $("task-description").value=t?.description||"";
  $("task-status").value=t?.status||"todo"; $("task-progress").value=t?.progress||0; $("progress-value").textContent=(t?.progress||0)+"%";
  populateAssignees(); $("task-assignee").value=t?.assignee_id||"";
  $("delete-task").style.display=t?"inline-block":"none";
  $("task-modal").classList.remove("hidden"); updateBadge($("task-status").value); renderComments(t?.id);
  setTimeout(()=>$("task-title").focus(),50);
}
function closeTaskModal(){$("task-modal").classList.add("hidden");state.editingTask=null}
function updateBadge(status){
  const b=$("modal-status-badge"); b.className="status-badge "+(status==="in_progress"?"progress":status==="done"?"done":""); b.textContent=status==="done"?"Завершена":status==="in_progress"?"В работе":"Новая";
}
async function saveTask(e){
  e.preventDefault();
  const id=$("task-id").value;
  const assigneeId=$("task-assignee").value||null;
  const person=state.people.find(p=>p.id===assigneeId);
  const status=$("task-status").value;
  let progress=Number($("task-progress").value);
  if(status==="done") progress=100;
  if(status==="todo" && progress>0) progress=0;
  const payload={title:$("task-title").value.trim(),due_date:$("task-date").value,description:$("task-description").value.trim(),status,progress,assignee_id:assigneeId,assignee_name:person?.name||null};
  if(!payload.title)return;
  if(id) await updateTask(id,payload);
  else {
    setSync("Сохранение…",false);
    const {data,error}=await db.from("tasks").insert({...payload,user_id:state.session.user.id}).select().single();
    if(error){toast(error.message,"error");return}
    state.tasks.unshift(data); toast("Задача создана","success");
  }
  closeTaskModal(); render(); setSync("Синхронизировано");
}
async function updateTask(id, payload){
  setSync("Сохранение…",false);
  const {data,error}=await db.from("tasks").update(payload).eq("id",id).select().single();
  if(error){toast(error.message,"error");setSync("Ошибка",false);return}
  state.tasks=state.tasks.map(t=>t.id===id?data:t); toast("Изменения сохранены","success"); render(); setSync("Синхронизировано");
}
async function deleteTask(){
  const id=$("task-id").value;if(!id)return;
  if(!confirm("Удалить эту задачу?"))return;
  const {error}=await db.from("tasks").delete().eq("id",id);
  if(error){toast(error.message,"error");return}
  state.tasks=state.tasks.filter(t=>t.id!==id); closeTaskModal(); render(); toast("Задача удалена","success");
}
function renderComments(taskId){
  if(!taskId){$("comments-list").innerHTML='<div class="empty">Комментарии появятся после создания задачи.</div>'; $("comments-count").textContent=0; return}
  const cs=state.comments.filter(c=>c.task_id===taskId);
  $("comments-count").textContent=cs.length;
  $("comments-list").innerHTML=cs.length?cs.map(c=>`<div class="comment"><div class="comment-top"><span>${esc(c.author_email||"Вы")}</span><span>${new Date(c.created_at).toLocaleString("ru-RU",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"})}</span></div><p>${esc(c.body)}</p></div>`).join(""):'<div class="empty">Пока нет комментариев.</div>';
}
function renderCommentsIfOpen(){if(!$("task-modal").classList.contains("hidden"))renderComments($("task-id").value)}
async function addComment(){
  const taskId=$("task-id").value, body=$("new-comment").value.trim();
  if(!taskId){toast("Сначала сохраните задачу","error");return}
  if(!body)return;
  const {data,error}=await db.from("comments").insert({task_id:taskId,user_id:state.session.user.id,author_email:state.session.user.email,body}).select().single();
  if(error){toast(error.message,"error");return}
  state.comments.push(data); $("new-comment").value=""; renderComments(taskId); toast("Комментарий добавлен","success");
}
function openPersonModal(){$("person-modal").classList.remove("hidden");setTimeout(()=>$("person-name").focus(),50)}
function closePersonModal(){$("person-modal").classList.add("hidden");$("person-form").reset()}
async function savePerson(e){
  e.preventDefault();
  const name=$("person-name").value.trim(), email=$("person-email").value.trim()||null;
  const {data,error}=await db.from("people").insert({user_id:state.session.user.id,name,email}).select().single();
  if(error){toast(error.message,"error");return}
  state.people.push(data); state.people.sort((a,b)=>a.name.localeCompare(b.name)); populateAssignees(); renderPeople(); closePersonModal(); toast("Ответственный добавлен","success");
}
init();
