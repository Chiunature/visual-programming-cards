(() => {
  const model = CardModelSession.current;
  let store;
  const clone = value => JSON.parse(JSON.stringify(value));
  let projects = [], activeId = null, view = "files", storageReadable = true;
  // Built-in programs are an editor session, never a row in the user's project store.
  let companionSession = null, companionVersion = 0, workspaceProjectId = null;
  const companionDetail = (session = companionSession) => session ? {
    id: session.id, companionId: session.id, guideId: session.guideId,
    modelId: session.modelId, resumeKey: session.resumeKey,
    projectId: session.projectId || null, template: session.template
  } : null;
  function companionEvent(type, detail) {
    document.dispatchEvent(new CustomEvent(`card-companion-${type}`, {detail, bubbles: true}));
  }
  function closeCompanion(reason) {
    const previous = companionSession;
    companionSession = null;
    if (previous) companionEvent('closed', {...companionDetail(previous), reason});
    return previous;
  }
  const makeItem = (id, params = {}, children) => {
    const item = createProgramItem(id);
    Object.assign(item.params || {}, params);
    if (children) item.children = children;
    return item;
  };
  const exampleItem = item => makeItem(item.id, item.params, item.children?.map(exampleItem));
  const modelExamples = () => (model.examples || []).map(example => ({...example,items:example.items.map(exampleItem)}));
  const home = document.createElement("section");
  home.className = "home-screen";
  home.setAttribute("aria-label", "小白编程主页");
  home.innerHTML = `<nav class="home-sidebar" aria-label="主页导航">
    <div class="home-product"><img src="${model.image}" alt=""><strong>${model.name}</strong></div>
    <span class="home-local">保存在此设备</span>
  </nav><main class="home-main">
    <section class="home-start" aria-labelledby="homeStartTitle">
      <div class="home-start-copy">
        <h1 id="homeStartTitle"><span>从这里开始</span><strong>构建新的程序</strong></h1>
        <div class="home-start-actions">
          <button class="home-start-button" id="newProject" type="button">
            <svg viewBox="0 0 80 72" aria-hidden="true"><path d="M17 11h29l15 15v33a6 6 0 0 1-6 6H17a6 6 0 0 1-6-6V17a6 6 0 0 1 6-6" fill="#d9eeff"/><path d="M24 5h27l15 15v32a6 6 0 0 1-6 6H24a6 6 0 0 1-6-6V11a6 6 0 0 1 6-6" fill="#248ff1"/><path d="M51 5v15h15" fill="#a9d9ff"/><path d="M29 30h24M29 39h15" stroke="white" stroke-width="4" stroke-linecap="round"/><circle cx="60" cy="55" r="15" fill="#fff"/><path d="M60 47v16m-8-8h16" stroke="#248ff1" stroke-width="4" stroke-linecap="round"/></svg>
            <span>新建作品</span>
          </button>
          <button class="home-start-button home-resume" id="resumeProject" type="button" hidden>
            <svg viewBox="0 0 80 72" aria-hidden="true"><rect x="12" y="10" width="57" height="48" rx="10" fill="#e0f2ff"/><path d="M35 26 23 38l12 12M25 38h22q14 0 14-14" fill="none" stroke="#278ce6" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/></svg>
            <span>返回编辑</span>
          </button>
        </div>
      </div>
      <div class="home-demo" aria-hidden="true">
        <div class="home-demo-flow">
          <div class="home-demo-blocks"></div>
          <span class="home-demo-caption">编程演示</span>
        </div>
        <span class="home-demo-arrow">→</span>
        <div class="home-demo-robot">
          <svg viewBox="0 0 200 220" focusable="false">
            <defs><linearGradient id="homeRobotShell" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#fff"/><stop offset="1" stop-color="#d8ecff"/></linearGradient></defs>
            <ellipse cx="101" cy="202" rx="70" ry="9" fill="#2a8be6" opacity=".12"/>
            <path d="M81 173v19m40-19v19" stroke="#84b9e5" stroke-width="17" stroke-linecap="round"/>
            <path d="M70 196h21m20 0h21" stroke="#f9fcff" stroke-width="17" stroke-linecap="round"/>
            <g class="home-robot-wave"><path d="M65 122 39 108 29 79" fill="none" stroke="#83baf0" stroke-width="16" stroke-linecap="round"/><rect x="17" y="60" width="24" height="30" rx="10" fill="url(#homeRobotShell)"/><path d="M25 61v-7m9 9 4-6" stroke="#83baf0" stroke-width="5" stroke-linecap="round"/></g>
            <path d="m136 123 22 14 8 22" fill="none" stroke="#83baf0" stroke-width="16" stroke-linecap="round"/><circle cx="167" cy="163" r="12" fill="url(#homeRobotShell)"/>
            <rect x="62" y="109" width="77" height="69" rx="23" fill="url(#homeRobotShell)" stroke="#c4dff4" stroke-width="2"/>
            <rect x="82" y="124" width="38" height="35" rx="8" fill="#277dc6"/>
            <g class="home-robot-lights" fill="#a9f8e2"><circle cx="93" cy="134" r="3"/><circle cx="109" cy="134" r="3"/><path d="M91 146q10 9 20 0" fill="none" stroke="#a9f8e2" stroke-width="3" stroke-linecap="round"/></g>
            <path d="M100 40V23" stroke="#8fbfe6" stroke-width="6"/><circle cx="100" cy="19" r="7" fill="#2394f3"/>
            <rect x="45" y="42" width="111" height="64" rx="24" fill="url(#homeRobotShell)" stroke="#c4dff4" stroke-width="2"/>
            <rect x="58" y="55" width="85" height="36" rx="14" fill="#b9e2fc"/>
            <path d="M77 73v2m46-2v2" stroke="#28658f" stroke-width="8" stroke-linecap="round"/><path d="M94 79q6 6 12 0" fill="none" stroke="#28658f" stroke-width="3" stroke-linecap="round"/>
          </svg>
        </div>
      </div>
    </section>
    <div class="home-section-heading"><h2></h2><span></span></div>
    <section class="building-books-intro" aria-labelledby="buildingBooksIntroTitle" hidden>
      <p class="building-books-eyebrow">每一次翻阅，都是新发现</p>
      <h1 id="buildingBooksIntroTitle">把想象，<span>搭成模样。</span></h1>
      <p class="building-books-invitation">选一本喜欢的图册，开启你的搭建之旅。</p>
    </section>
    <div class="home-grid"></div><div class="home-empty" hidden><img src="assets/home-icon-file.png" alt=""><p>还没有保存的作品</p></div>
    <p class="home-error" role="alert" hidden></p>
  </main>`;
  document.body.prepend(home);
  const dialog = document.createElement("dialog");
  dialog.className = "home-dialog";
  dialog.innerHTML = `<form><h2 id="projectDialogTitle"></h2><input aria-label="作品名称" maxlength="40" required><p hidden></p><div class="home-dialog-actions"><button type="button">取消</button><button type="submit">确定</button></div></form>`;
  dialog.setAttribute("aria-labelledby", "projectDialogTitle");
  document.body.append(dialog);
  let dialogAction = null;
  dialog.querySelector('[type="button"]').onclick = () => dialog.close();
  dialog.querySelector("form").onsubmit = event => {
    event.preventDefault();
    const name = dialog.querySelector("input").value.trim();
    if (!dialog.querySelector("input").hidden && !name) return;
    dialog.close();
    dialogAction?.(name);
  };
  function ask(title, initial, action, deletion = false) {
    dialogAction = action;
    dialog.querySelector("h2").textContent = title;
    const input = dialog.querySelector("input");
    input.hidden = deletion; input.required = !deletion; input.value = initial;
    const note = dialog.querySelector("p");
    note.hidden = !deletion; note.textContent = `删除“${initial}”？此操作无法撤销。`;
    dialog.querySelector('[type="submit"]').textContent = deletion ? "删除" : "确定";
    dialog.showModal();
    if (!deletion) { input.focus(); input.select(); }
  }
  function persist() {
    if (!storageReadable) return false;
    try { store.write(projects); return true; }
    catch {
      setStatus("保存失败：设备存储空间不足或不可用");
      const error = home.querySelector(".home-error");
      error.hidden = false; error.textContent = "保存失败：设备存储空间不足或不可用。";
      return false;
    }
  }
  function readProjects() {
    const warning = home.querySelector('.home-error');
    try {
      store = DeviceModels.createStore(localStorage, model.id);
      projects = store.read();
      activeId = store.getActive();
      if (window.cardMigrationError) {
        warning.textContent = '旧版小白作品迁移未完成，原数据已保留。';
        warning.hidden = false;
      }
    } catch (error) {
      storageReadable = false;
      setStatus(error.message);
      warning.textContent = error.message;
      warning.hidden = false;
    }
  }
  readProjects();
  const isFreeCanvasState = state => state?.schemaVersion === 2 && state?.kind === 'free-canvas' && Array.isArray(state.groups);
  const groupHasContent = group => Boolean(group?.items?.length || (typeof group?.startId === 'string' && group.startId));
  // Normalize only the in-memory editor/preview view. Stored older documents stay intact until saved.
  const workspaceState = state => isFreeCanvasState(state) ? CanvasWorkspace.normalize(state) : state;
  function isBlankState(state) {
    if (isFreeCanvasState(state)) return !workspaceState(state).groups.some(groupHasContent);
    return DeviceModels.blank(state);
  }
  function rejectLegacyProject() {
    const message = '这是旧版作品，原数据已保留。请新建自由画布作品。';
    if (home.hidden || location.hash === '#editor') { location.hash = 'home'; showHome(); }
    setStatus(message);
    const error = home.querySelector('.home-error');
    error.hidden = false; error.textContent = message;
    return false;
  }
  function rejectBlankSave() {
    setStatus("程序为空，未保存");
    window.showExecutionNotice?.("程序为空，未保存");
    return true;
  }
  function saveActive() {
    if (companionSession?.template) return true;
    if (workspaceProjectId !== activeId) return false;
    const project = projects.find(p => p.id === activeId);
    if (!project || project.modelId !== model.id || !isFreeCanvasState(project.state)) return false;
    const state = workspaceState(serializeWorkspaceState());
    if (isBlankState(state)) return true;
    project.state = state; project.updated = Date.now();
    if (persist()) setStatus("作品已保存");
    return true;
  }
  function saveCompanion() {
    const session = companionSession;
    if (!session?.template) return false;
    if (isBlankState(serializeWorkspaceState())) return rejectBlankSave();
    ask("另存作品", session.name, name => {
      if (companionSession !== session || model.id !== session.modelId || home.hidden === false) return;
      const state = workspaceState(serializeWorkspaceState());
      if (isBlankState(state)) { rejectBlankSave(); return; }
      const project = {
        id: crypto.randomUUID(), modelId: model.id, name, updated: Date.now(),
        state: clone(state), needsName: false, draft: false,
        companionId: session.id, guideId: session.guideId
      };
      projects.unshift(project);
      if (!persist()) { projects = projects.filter(item => item !== project); return; }
      activeId = project.id;workspaceProjectId = project.id;
      try { store.setActive(activeId); } catch { /* The saved copy remains in the project list. */ }
      const previousResumeKey = session.resumeKey;
      companionSession = {...session, template: false, projectId: project.id, resumeKey: project.id};
      document.querySelector(".brand-title").textContent = project.name;
      document.title = `${project.name} · Drluck CodeLab`;
      setStatus("作品已保存");
      companionEvent('saved', {...companionDetail(), previousResumeKey});
    });
    return true;
  }
  function saveFromEditor() {
    if (companionSession?.template) return saveCompanion();
    if (workspaceProjectId !== activeId) return false;
    const project = projects.find(p => p.id === activeId);
    if (!project || project.modelId !== model.id || !isFreeCanvasState(project.state)) return false;
    const state = workspaceState(serializeWorkspaceState());
    if (isBlankState(state)) return rejectBlankSave();
    project.state = state; project.updated = Date.now();
    if (!project.needsName) {
      if (persist()) setStatus("作品已保存");
      return true;
    }
    ask("保存作品", project.name, name => {
      project.name = name;
      project.needsName = false;
      project.draft = false;
      project.state = workspaceState(serializeWorkspaceState());
      project.updated = Date.now();
      if (persist()) {
        document.querySelector(".brand-title").textContent = project.name;
        document.title = `${project.name} · Drluck CodeLab`;
        setStatus("作品已保存");
      }
    });
    return true;
  }
  window.CardHome = {
    get modelId() {return model.id;},
    get activeProjectId() {return companionSession?.projectId || (companionSession?.template ? null : workspaceProjectId);},
    get activeModelId() {return companionSession?.modelId || projects.find(p=>p.id===activeId)?.modelId;},
    checkpoint() {if (!home.hidden || companionSession?.template) return;saveActive();if (!persist()) throw new Error('草稿保存失败。');},
    save: saveFromEditor,
    autosave: saveActive,
    load() {
      if (companionSession?.template) {
        applyWorkspaceState(clone(companionSession.state));renderProgram();renderPalette();commitHistory();
        setStatus("已重新读取配套程序");
        companionEvent('opened', companionDetail());
        return true;
      }
      const project = projects.find(p => p.id === activeId);
      if (!project) return false;
      if (!isFreeCanvasState(project.state)) return rejectLegacyProject();
      applyWorkspaceState(clone(workspaceState(project.state)));renderProgram();renderPalette();commitHistory();setStatus("已读取作品");
      return true;
    }
  };
  function enter(project, navigate = true) {
    if (project.modelId !== model.id) {setStatus("作品所属型号不匹配。");return false;}
    if (!isFreeCanvasState(project.state)) return rejectLegacyProject();
    if (storageReadable) home.querySelector('.home-error').hidden = true;
    companionVersion++;closeCompanion('project-change');
    if (typeof project.companionId === 'string') companionSession = {
      id: project.companionId, guideId: typeof project.guideId === 'string' ? project.guideId : null,
      modelId: project.modelId, name: project.name, resumeKey: project.id,
      projectId: project.id, template: false
    };
    activeId = project.id;workspaceProjectId = project.id;
    try { store.setActive(activeId); } catch { /* Saving reports storage failures. */ }
    const showEditor=()=>{home.hidden=true;document.body.classList.remove("home-open");};
    if(navigate&&!home.hidden)CardPageTransition.run(home,document.querySelector(".app"),showEditor);else showEditor();
    applyWorkspaceState(clone(workspaceState(project.state)));
    historySnapshots = [];historyIndex = -1;
    renderProgram();renderPalette();commitHistory();
    programCanvas.scrollLeft = 0;programCanvas.scrollTop = 0;
    document.querySelector(".brand-title").textContent = project.name;
    document.title = `${project.name} · Drluck CodeLab`;
    if (navigate) location.hash = "editor";
    if (companionSession) companionEvent('opened', companionDetail());
    return true;
  }
  window.CardCompanionPrograms = {
    get isActive() { return Boolean(companionSession); },
    get isTemplate() { return Boolean(companionSession?.template); },
    get current() { return companionDetail(); },
    async open(template) {
      if (!template || typeof template.id !== 'string' || !template.id || typeof template.name !== 'string' ||
          template.modelId !== model.id ||
          !(isFreeCanvasState(template.state) || Array.isArray(template.state) || Array.isArray(template.state?.program))) {
        throw new Error('配套程序无效或不属于当前设备型号。');
      }
      const state = clone(workspaceState(template.state)), ticket = ++companionVersion, scope = CardModelSession.capture();
      await window.CardProgram?.stop('已打开造型配套程序');
      await CardPageTransition.idle();
      if (ticket !== companionVersion || !scope.isCurrent() || document.hidden) return false;
      CardHome.checkpoint();
      // Callers can cancel a stale album request and suspend its reader at the actual handoff.
      if (typeof template.beforeOpen === 'function' && template.beforeOpen() === false) return false;
      closeParamEditor();cancelDrag();dialog.close();
      closeCompanion('program-change');
      workspaceProjectId = null;
      companionSession = {
        id: template.id, name: template.name, modelId: model.id,
        guideId: typeof template.guideId === 'string' ? template.guideId : null,
        resumeKey: template.id, template: true, state,
        onReturn: typeof template.onReturn === 'function' ? template.onReturn : null
      };
      // Preserve the previous user project's active pointer and the existing album view.
      const showEditor = () => {home.hidden=true;document.body.classList.remove('home-open');};
      if (!home.hidden) CardPageTransition.run(home,document.querySelector('.app'),showEditor);else showEditor();
      applyWorkspaceState(clone(state));historySnapshots=[];historyIndex=-1;
      renderProgram();renderPalette();commitHistory();
      programCanvas.scrollLeft=0;programCanvas.scrollTop=0;
      document.querySelector('.brand-title').textContent=template.name;
      document.title=`${template.name} · Drluck CodeLab`;
      location.hash='editor';
      companionEvent('opened', companionDetail());
      return true;
    },
    cancel() {
      companionVersion++;
      if (!companionSession) return false;
      if (!home.hidden) {closeCompanion('cancel');return true;}
      saveActive();location.hash='home';showHome('cancel');return true;
    }
  };
  function newProjectState() {
    const state = CanvasWorkspace.create(), groupId = CanvasWorkspace.uid('group');
    // Seed only a genuinely new project; reopening an empty/detached document
    // must preserve the user's saved structure and canvas view.
    state.groups.push({
      id: groupId, startId: CanvasWorkspace.uid('start'), items: [],
      x: Math.max(24, Math.min(80, programCanvas.clientWidth * .12)),
      y: Math.max(112, programCanvas.clientHeight * .45)
    });
    state.selectedGroupId = groupId;
    return state;
  }
  function create(name, state = newProjectState()) {
    const project = {id: crypto.randomUUID(), modelId: model.id, name, updated: Date.now(), state: clone(state), needsName: true, draft: isBlankState(state)};
    projects.unshift(project);
    if (project.draft || persist()) enter(project);
  }
  function previewSequence(items, includeStart = false, trigger = null) {
    const sequence = document.createElement("div");sequence.className = "home-preview-chain";
    if (includeStart) {
      const start = document.createElement("div");
      start.className = "block start";
      const message = model.messageColors?.find(option => option.value === trigger?.message && trigger.type === 'message');
      if (message) start.classList.add('message-start');
      start.setAttribute("aria-hidden", "true");
      const icon = document.createElement("img");
      icon.className = "start-art-icon";
      icon.classList.toggle("model-art-icon", !message && model.artStyle === "fitted");
      icon.src = message ? message.openIcon || model.messageStartIcon : model.startIcon || "assets/blocks/start.svg";
      icon.alt = "";
      icon.draggable = false;
      start.append(icon);
      if (message) {
        const bubble = document.createElement('span'); bubble.className = 'param-bubble option-dropdown-trigger';
        bubble.append(createDropdownArtwork()); start.append(bubble);
      }
      sequence.append(start);
    }
    (items || []).forEach(item => sequence.appendChild(createPreviewNode(item)));
    sequence.querySelectorAll("[data-node-path], [data-mode]").forEach(el => {delete el.dataset.nodePath;delete el.dataset.mode;});
    return sequence;
  }
  function preview(items, includeStart = false) {
    const wrap = document.createElement("div");wrap.className = "home-preview";
    const sequence = previewSequence(items, includeStart);
    const layout = BlockLayout.sequence(sequence);
    wrap.append(sequence);
    requestAnimationFrame(() => {
      const height = wrap.clientHeight || 110;
      const scale = Math.min(1, (wrap.clientWidth-12)/(layout.advance+8), height/layout.height);
      sequence.style.transform = `scale(${Math.max(.1,scale)})`;
      sequence.style.top = `${Math.max(0,(height-layout.height*scale)/2)}px`;
    });
    return wrap;
  }
  function previewWorkspace(state) {
    if (!isFreeCanvasState(state)) return preview(Array.isArray(state) ? state : state?.program || [], true);
    state = workspaceState(state);
    const wrap = document.createElement('div');wrap.className = 'home-preview home-preview-workspace';
    const layout = document.createElement('div');layout.className = 'home-preview-layout';
    Object.assign(layout.style, {position: 'absolute', transformOrigin: 'left top'});
    const boxes = [];
    const addGroup = group => {
      if (!groupHasContent(group)) return;
      const sequence = previewSequence(group.items, Boolean(group.startId), group.trigger);
      sequence.dataset.groupId = group.id;
      const size = BlockLayout.sequence(sequence);
      const x = Number.isFinite(group.x) ? group.x : 0;
      // Saved y is the outside connector baseline, including the extra beams of nested loops.
      const y = (Number.isFinite(group.y) ? group.y : 0) - size.anchor;
      Object.assign(sequence.style, {left: `${x}px`, top: `${y}px`});
      boxes.push({sequence, x, y, width: size.advance + 8, height: size.height});
      layout.append(sequence);
    };
    state.groups.forEach(addGroup);
    wrap.append(layout);
    if (!boxes.length) return wrap;
    const left = Math.min(...boxes.map(box => box.x)), top = Math.min(...boxes.map(box => box.y));
    const width = Math.max(...boxes.map(box => box.x + box.width)) - left;
    const height = Math.max(...boxes.map(box => box.y + box.height)) - top;
    boxes.forEach(box => Object.assign(box.sequence.style, {left: `${box.x - left}px`, top: `${box.y - top}px`}));
    Object.assign(layout.style, {width: `${width}px`, height: `${height}px`});
    requestAnimationFrame(() => {
      const availableWidth = Math.max(1, wrap.clientWidth - 12), availableHeight = wrap.clientHeight || 110;
      const scale = Math.min(1, availableWidth / width, availableHeight / height);
      layout.style.transform = `scale(${scale})`;
      layout.style.left = `${Math.max(0, (wrap.clientWidth - width * scale) / 2)}px`;
      layout.style.top = `${Math.max(0, (availableHeight - height * scale) / 2)}px`;
    });
    return wrap;
  }
  function card(project, index) {
    const article = document.createElement("article");article.className = "home-card";
    article.style.setProperty("--thumb-color", ["#edf5ff","#fff5dc","#eef8f3","#f3edff"][index%4]);
    const open = document.createElement("button");open.className = "home-card-open";
    open.setAttribute("aria-label", `打开：${project.name}`);
    const thumb = document.createElement("div");thumb.className = "home-thumb";
    thumb.append(previewWorkspace(project.state));
    const text = document.createElement("div");text.className = "home-card-text";
    const name = document.createElement("strong");name.textContent = project.name;
    const meta = document.createElement("small");
    meta.textContent = new Date(project.updated).toLocaleString("zh-CN", {month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"});
    text.append(name,meta);open.append(thumb,text);article.append(open);
    open.onclick = () => enter(project);
    {
      const menu = document.createElement("details");menu.className = "home-menu";
      const summary = document.createElement("summary");summary.textContent = "⋯";summary.setAttribute("aria-label",`${project.name}更多操作`);
      const actions = document.createElement("div");actions.className = "home-menu-items";
      const commands = {
        "重命名": () => ask("重命名作品", project.name, name => {project.name=name;project.needsName=false;persist();render();}),
        "复制": () => {projects.unshift({...clone(project),id:crypto.randomUUID(),name:`${project.name} 副本`,updated:Date.now(),needsName:false});persist();render();},
        "删除": () => ask("删除作品",project.name,()=>{projects=projects.filter(p=>p.id!==project.id);persist();render();},true)
      };
      Object.entries(commands).forEach(([label, action])=>{const button=document.createElement("button");button.textContent=label;button.onclick=()=>{menu.open=false;action();};actions.append(button);});
      menu.append(summary,actions);article.append(menu);
    }
    return article;
  }
  function render() {
    home.querySelector('.home-start').hidden = view === 'buildings';
    home.classList.toggle('building-library-open', view === 'buildings');
    home.querySelector('.building-books-intro').hidden = view !== 'buildings';
    home.querySelectorAll(".home-nav").forEach(button=>button.setAttribute("aria-selected",String(button.dataset.view===view)));
    if(view==='buildings'){CardBuildings.render(home,model);return;}
    CardBuildings.cancel();
    const entries = [...projects].sort((a,b)=>b.updated-a.updated);
    home.querySelector(".home-section-heading h2").textContent = "最近作品";
    home.querySelector(".home-section-heading span").textContent = `${entries.length} 个作品`;
    home.querySelector(".home-grid").replaceChildren(...entries.map((p,i)=>card(p,i)));
    home.querySelector(".home-empty").hidden = Boolean(entries.length);
    home.querySelector('#resumeProject').hidden = !projects.some(p => p.id === activeId);
    const demo = preview(modelExamples()[0]?.items || [], true);
    // Decorative, read-only clones use the same shapes and layout as the editor.
    demo.querySelectorAll('button, [tabindex]').forEach(el => el.tabIndex = -1);
    home.querySelector('.home-demo-blocks').replaceChildren(demo);
  }
  function showHome(reason = 'home') {
    companionVersion++;
    const returning = companionSession;
    // Notify after home rendering, so the viewer can restore the existing album safely.
    companionSession = null;
    const active = projects.find(project => project.id === activeId);
    if (active?.draft && isFreeCanvasState(active.state) && isBlankState(active.state)) {
      projects = projects.filter(project => project.id !== active.id);
      activeId = null;
      try { store.setActive(null); } catch { /* No saved blank project remains. */ }
    }
    closeParamEditor();
    const reveal=()=>{home.hidden=false;document.body.classList.add("home-open");};
    if(home.hidden&&location.hash!=="#bluetooth")CardPageTransition.run(document.querySelector(".app"),home,reveal,()=>{},-1);else reveal();
    document.title="Drluck CodeLab";render();
    if (returning) {
      companionEvent('closed', {...companionDetail(returning), reason});
      if (returning.onReturn) CardPageTransition.idle().then(() => {
        if (!home.hidden && model.id === returning.modelId && location.hash === '#home') returning.onReturn();
      }).catch(error => setStatus(error.message || '返回图册失败'));
    }
  }
  home.querySelector("#newProject").onclick = () => create(`我的作品 ${projects.length+1}`);
  home.querySelector('#resumeProject').onclick = () => {
    const project = projects.find(p => p.id === activeId);
    if (project) enter(project);
  };
  function renderNavigation() {
    const sidebar=home.querySelector('.home-sidebar');
    for(const feature of [...model.features,{id:'buildings',label:'搭建图',icon:'assets/home-icon-build.png'}]) {
      const button=document.createElement('button');button.className='home-nav';button.dataset.view=feature.id;
      button.setAttribute('role','tab');button.type='button';
      const img=document.createElement('img');img.src=feature.icon;img.alt='';
      const label=document.createElement('span');label.textContent=feature.label;button.append(img,label);
      button.onclick=()=>{companionVersion++;if(feature.id==='remote')model.remote?.open();else {view=feature.id;render();}};
      sidebar.insertBefore(button,sidebar.querySelector('.home-local'));
    }
  }
  renderNavigation();
  document.getElementById("homeBtn").onclick = () => {saveActive();location.hash="home";showHome();};
  window.addEventListener("hashchange",()=>{
    if(location.hash==="#bluetooth") return;
    if(location.hash!=="#editor") {if(home.hidden)saveActive();showHome();}
    else if(!home.hidden && !companionSession?.template) {
      const project=projects.find(p=>p.id===activeId);
      if(project)enter(project);else create(`我的作品 ${projects.length+1}`);
    }
  });
  document.addEventListener('card-workspace-changed',()=>{
    if (!home.hidden) return;
    saveActive();
  });
  window.addEventListener("beforeunload",()=>{if(home.hidden)saveActive();});
  window.addEventListener("resize",()=>{if(!home.hidden)render();});
  if(location.hash==="#editor" || location.hash==="#bluetooth") {
    const project=projects.find(p=>p.id===activeId);
    if(project)enter(project, false);else if(location.hash==="#editor")create(`我的作品 ${projects.length+1}`);else home.hidden=true;
  } else showHome();
})();
