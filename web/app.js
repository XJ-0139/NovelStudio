import { $, all, icon, escapeHtml as e, options, localDate, statuses, kinds, phases,
  knowledgeStates, markdown, plain, decode, download } from "/ui.js";
import { relationWorkspace, bindRelationWorkspace, bindDetailEditor } from "/relationships.js";
import { createAnalysisCenter } from "/analysis.js";
import { createSkillLibrary } from "/skills.js";

const app = $("#app");
const dialog = $("#dialog");
const nav = {
  editor: ["pen", "正文编辑"], characters: ["users", "人物档案"], clues: ["flag", "伏笔管理"],
  timeline: ["clock", "故事时间线"], graph: ["graph", "知识图谱"], analysis: ["spark", "AI 分析中心"],
  skills: ["book", "技能库"],
};
const presets = ["收紧叙事节奏", "润色语言", "强化氛围"];
const state = {
  projects: [], project: null, chapter: null, knowledge: [], page: "editor", tab: "edit",
  settings: null, text: "", prompt: "", selection: null, active: null, proposal: null,
  saving: null, timer: null, navOpen: false, analysisOrder: "story", characterTab: "profiles", relations: null,
  selectedParagraphs: null, rewriteDrafts: new Map(),
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const path = suffix => `/projects/${state.project.id}${suffix || ""}`;
const skills = createSkillLibrary({ state, api, path, click, modal, form, field, area, toast, render });
const analysis = createAnalysisCenter({ state, api, path, flush, click, modal, form, field, area,
  toast, showRewrite, bindEvidence, evidenceList, skills });
const chapterPath = () => path("/chapters/" + state.chapter.id);
const words = value => [...value.replace(/\s/gu, "")].length.toLocaleString("zh-CN");

async function api(route, data, binary = false) {
  const headers = { "X-Novel-Studio": "1" };
  const config = { headers };
  if (data !== undefined) {
    headers["Content-Type"] = "application/json";
    config.method = "POST";
    config.body = JSON.stringify(data);
  }
  const response = await fetch("/api" + route, config);
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}));
    const error = new Error(problem.error || "本地服务暂时无法响应。");
    error.status = response.status;
    throw error;
  }
  return binary ? response.blob() : response.json();
}

let toastTimer;
function toast(message, error = false) {
  const box = $("#toast");
  box.textContent = message;
  box.className = error ? "visible error" : "visible";
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.className = ""; }, error ? 6500 : 3000);
}

function click(id, handler) {
  const button = document.getElementById(id);
  if (button) button.onclick = event => Promise.resolve().then(() => handler(event)).catch(error => toast(error.message, true));
}

function modal(title, body, footer = "", wide = false) {
  dialog.className = wide ? "wide" : "";
  dialog.innerHTML = `<header class="dialog-head"><h2 id="dialog-title">${e(title)}</h2>
    <button class="icon-button" id="close-dialog" aria-label="关闭">${icon("cross")}</button></header>
    <div class="dialog-body">${body}</div>${footer && `<footer class="dialog-foot">${footer}</footer>`}`;
  dialog.setAttribute("aria-labelledby", "dialog-title");
  if (!dialog.open) dialog.showModal();
  click("close-dialog", () => dialog.close());
}

function form(title, fields, onSubmit, label = "保存") {
  modal(title, `<form id="modal-form" class="form-stack">${fields}<p class="form-error" role="alert"></p></form>`,
    `<button class="button secondary" id="cancel-form">取消</button><button class="button primary" type="submit" form="modal-form">${e(label)}</button>`);
  click("cancel-form", () => dialog.close());
  $("#modal-form").onsubmit = async event => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const submit = $("button[type=submit]", dialog);
    submit.disabled = true;
    try { await onSubmit(fields); }
    catch (error) { const notice = $(".form-error", dialog); if (notice) notice.textContent = error.message; }
    finally { submit.disabled = false; }
  };
}

function field(label, name, value = "", attributes = "") {
  return `<label class="field">${e(label)}<input name="${name}" value="${e(value)}" ${attributes}></label>`;
}

function area(label, name, value = "", attributes = "") {
  return `<label class="field">${e(label)}<textarea name="${name}" rows="4" ${attributes}>${e(value)}</textarea></label>`;
}

function choose(label, name, records, current, attributes = "") {
  return `<label class="field">${e(label)}<select name="${name}" ${attributes}>${options(records, current)}</select></label>`;
}

function store(key, value) {
  try { if (value !== undefined) localStorage.setItem(key, value); else return localStorage.getItem(key); }
  catch { return null; }
}

function providers() {
  return state.settings.providers.map(item => [item.id, item.name]);
}

function selectedModel() {
  return state.settings.providers.find(item => item.id === state.settings.default);
}

function selectChapter(chapter) {
  state.chapter = chapter;
  state.text = chapter ? chapter.text : "";
  state.selection = null;
  state.selectedParagraphs = null;
  state.tab = "edit";
  state.proposal = null;
  state.prompt = "";
  if (chapter) store("chapter-" + state.project.id, chapter.id);
}

async function openProject(id, chapterId) {
  await flush();
  const project = await api("/projects/" + id);
  const knowledge = await api("/projects/" + id + "/knowledge");
  const entry = project.chapters.find(chapter => chapter.id === (chapterId || store("chapter-" + id))) || project.chapters[0];
  const chapter = entry ? await api(`/projects/${id}/chapters/${entry.id}`) : null;
  state.project = project;
  state.knowledge = knowledge;
  state.relations = null;
  state.page = "editor";
  state.navOpen = false;
  store("current-project", id);
  selectChapter(chapter);
  render();
}

async function openChapter(id, paragraphId, quote) {
  await flush();
  selectChapter(await api(path("/chapters/" + id)));
  state.page = "editor";
  state.navOpen = false;
  render();
  if (paragraphId) {
    const paragraph = state.chapter.paragraphs.find(item => item.id === paragraphId);
    if (!paragraph) return toast("原文位置已变化。", true);
    const writer = $("#writer");
    const chars = [...state.text];
    const offset = quote ? paragraph.text.indexOf(quote) : -1;
    const start = chars.slice(0, paragraph.start).join("").length + Math.max(0, offset);
    writer.focus();
    writer.setSelectionRange(start, start + (offset >= 0 ? quote.length : paragraph.text.length));
    const line = state.text.slice(0, start).split("\n").length;
    writer.scrollTop = (line - 2) * parseFloat(getComputedStyle(writer).lineHeight);
    recordSelection();
  }
}

async function flush() {
  clearTimeout(state.timer);
  while (state.saving || (state.chapter && state.text !== state.chapter.text)) {
    if (!state.saving) {
      const text = state.text;
      setSave("正在保存…", "busy");
      state.saving = api(chapterPath(), { text, revision: state.chapter.revision }).then(chapter => {
        state.chapter = chapter;
        if (state.text === text) state.text = chapter.text;
        setSave(state.text === chapter.text ? "已保存" : "等待保存", state.text === chapter.text ? "" : "busy");
      }).catch(error => {
        setSave("保存失败", "error");
        throw error;
      }).finally(() => { state.saving = null; });
    }
    await state.saving;
  }
}

function setSave(label, mood) {
  const indicator = $("#save-status");
  if (!indicator) return;
  indicator.className = "save-status " + mood;
  indicator.innerHTML = `${icon(mood ? "clock" : "check", 15)} ${e(label)}`;
}

function projectNavigation() {
  const project = state.project;
  const volumes = project?.volumes || [];
  return `<aside class="sidebar ${state.navOpen ? "open" : ""}" data-project-id="${project?.id || ""}">
    <div class="brand"><span class="brand-mark">${icon("book", 23)}</span><span>Novel Studio<small>小说工作台</small></span></div>
    <button id="projects" class="project-switch"><span class="project-art">${icon("book", 17)}</span><span><strong>${e(project?.title || "选择项目")}</strong><small>${project?.demo ? "示例项目" : "本地项目"}</small></span>${icon("down", 14)}</button>
    <div class="nav-section">
      <p class="section-label">工作区</p>
      ${Object.entries(nav).map(([id, [name, title]]) => `<button class="nav-item ${state.page === id ? "selected" : ""}" data-page="${id}" ${state.page === id ? 'aria-current="page"' : ""}>${icon(name, 17)}${title}</button>`).join("")}
    </div>
    <div class="outline">
      <div class="outline-head"><p class="section-label">卷章目录</p><button id="add-chapter" class="icon-button" title="新建卷或章节" aria-label="新建卷或章节">${icon("plus", 16)}</button></div>
      ${volumes.map(volume => `<details data-volume="${volume.id}" ${store("closed-" + volume.id) === "yes" ? "" : "open"}><summary>${icon("down", 13)}${e(volume.title)}</summary>
        ${project.chapters.filter(chapter => chapter.volume_id === volume.id).map(chapter =>
          `<button class="chapter-item ${state.chapter?.id === chapter.id && state.page === "editor" ? "selected" : ""}" data-chapter="${chapter.id}">${icon("file", 14)}<span>${e(chapter.title)}</span></button>`).join("")}</details>`).join("")}
    </div>
    <div class="sidebar-foot"><button id="import" class="nav-item">${icon("upload", 17)}导入文稿</button>
      <button id="settings" class="nav-item">${icon("settings", 17)}模型设置</button>
      <div class="local-label"><span></span>本地工作区</div></div>
  </aside>`;
}

function header() {
  return `<header class="topbar"><div class="breadcrumb">
    <button class="icon-button mobile-menu" id="toggle-nav" aria-label="显示导航">${icon("panel", 20)}</button>
    <span class="top-project">${e(state.project?.title || "工作台")}</span>${icon("chevron", 13)}<strong>${nav[state.page][1]}</strong>
    </div><div class="top-actions">
      <button id="search" class="button search-button">${icon("search", 16)}<span>搜索</span><kbd>${/Mac/.test(navigator.platform) ? "⌘" : "Ctrl"} K</kbd></button>
      <button id="export-project" class="button secondary" title="导出项目">${icon("download", 16)}<span>导出</span></button>
    </div></header>`;
}

function editor() {
  const chapter = state.chapter;
  if (!chapter) return `<div class="blank"><span class="feature-icon">${icon("pen", 23)}</span><h1>开始写第一章</h1>
    <p>新建章节，或导入已有的 TXT 和 Markdown 文稿。</p>
    <div class="buttons"><button class="button primary" id="blank-add">${icon("plus", 16)}新建章节</button>
    <button class="button secondary" id="blank-import">导入文稿</button></div></div>`;
  const volume = state.project.volumes.find(item => item.id === chapter.volume_id);
  const order = state.project.chapters.filter(item => item.volume_id === volume.id).findIndex(item => item.id === chapter.id) + 1;
  return `<div class="writing-layout"><main class="writing">
    <div class="document-heading"><div class="chapter-kicker"><span>${e(volume.title)}</span><i></i><span>第 ${order} 章</span></div>
    <div class="document-title"><h1>${e(chapter.title)}</h1><button class="icon-button" id="chapter-meta" title="编辑章节信息" aria-label="编辑章节信息">${icon("pen", 16)}</button></div>
    <span class="chapter-status">${statuses[chapter.status]}</span></div>
    <div class="editor-frame"><div class="editor-bar">
      <div class="segmented"><button id="mode-edit" class="${state.tab === "edit" ? "current" : ""}">${icon("align", 14)}编辑</button>
      <button id="mode-preview" class="${state.tab === "preview" ? "current" : ""}">${icon("eye", 15)}预览</button></div>
      <div class="editor-actions"><button class="button bare" id="history">${icon("clock", 16)}<span>历史版本</span></button>
      <button class="icon-button" id="export-chapter" aria-label="导出章节" title="导出章节">${icon("download", 17)}</button></div></div>
      <div class="page-paper">${state.tab === "edit"
        ? '<textarea id="writer" aria-label="Markdown 正文" placeholder="在这里写下正文…" spellcheck="false"></textarea>'
        : `<article class="reading">${markdown(state.text) || '<p class="muted">本章还没有正文。</p>'}</article>`}</div>
      <footer class="editor-foot"><span>Markdown</span><span id="word-count">${words(state.text)} 字符</span>
      <span id="save-status" class="save-status ${state.text === chapter.text ? "" : "busy"}">${state.text === chapter.text ? icon("check", 15) + " 已保存" : icon("clock", 15) + " 等待保存"}</span></footer>
    </div>
  </main>${assistantPanel()}</div>`;
}

function assistantPanel() {
  const model = selectedModel();
  const context = state.knowledge.filter(item => item.evidence.some(ref => ref.chapter_id === state.chapter.id));
  const scenes = state.chapter.paragraphs.filter(item => /^#{2,6}\s/.test(item.text));
  const active = state.active?.project === state.project.id;
  return `<aside class="assistant-panel">
    <div class="assist-title"><span class="feature-icon">${icon("spark", 21)}</span><div><h2>AI 编辑助手</h2><p>按你的要求修改文字</p></div></div>
    <div class="panel-content">
      <label for="prompt" class="input-title">编辑提示词</label>
      <textarea id="prompt" maxlength="4000" placeholder="例如，压缩环境描写，保留灯塔、信封和明天的日期。">${e(state.prompt)}</textarea>
      <div class="presets">${presets.map(value => `<button class="chip" data-preset="${value}">${value}</button>`).join("")}</div>
      <div class="scope-line">${icon("file", 15)}<span id="edit-scope" aria-live="polite">${scopeText()}</span>
        ${state.tab === "edit" ? '<button type="button" class="chip select-paragraph" id="select-paragraph">按段落选择</button>' : ""}</div>
      <button class="model-line" id="quick-settings"><span>${icon("spark", 14)}${e(model.name)}</span>${icon("down", 14)}</button>
      ${skills.picker("rewrite")}
      <button class="button primary action-wide" id="generate" ${active ? "disabled" : ""}>${icon("spark", 17)}${active ? "正在生成改写…" : "生成改写"}${icon("arrow", 17)}</button>
      ${active ? '<button id="cancel-rewrite" class="button bare action-wide">取消任务</button>' : ""}
      ${state.proposal ? `<button id="review-proposal" class="button secondary action-wide">${icon("compare", 16)}查看改写对比</button>` : ""}
      ${state.chapter.example && !active ? `<button id="example" class="example-button">${icon("compare", 15)}查看示例对比</button>` : ""}
      <div class="privacy-note">${icon("shield", 15)}<span>查看差异并采纳后，改写才会保存到正文。</span></div>
    </div>
    <section class="context"><h3>章节上下文</h3>
      ${context.length ? context.map(item => `<button class="context-item" data-entity="${item.id}">${icon(item.kind === "foreshadowing" ? "flag" : "clock", 15)}<span>${e(item.title)}</span><small>${kinds[item.kind]}</small></button>`).join("") : '<p class="muted">本章还没有关联条目。</p>'}
      ${scenes.length ? `<h3>场景</h3>${scenes.map(item => `<button class="context-item" data-anchor="${item.id}">${icon("file", 15)}<span>${e(item.scene)}</span></button>`).join("")}` : ""}
    </section>
  </aside>`;
}

function render() {
  const previousOutline = $(".outline");
  const outlinePosition = previousOutline && previousOutline.closest(".sidebar").dataset.projectId === state.project?.id ? previousOutline.scrollTop : 0;
  let content;
  if (state.page === "skills") {
    content = skills.page();
  } else if (!state.project) {
    content = '<main class="blank"><h1>创建小说项目</h1><button id="create-blank" class="button primary">新建项目</button></main>';
  } else {
    const screens = { editor, characters: () => knowledgePage("character"), clues: () => knowledgePage("foreshadowing"),
      timeline, graph, analysis: analysis.page };
    content = screens[state.page]();
  }
  app.innerHTML = `${projectNavigation()}<div class="workspace">${header()}${content}</div>`;
  $(".outline").scrollTop = outlinePosition;
  app.setAttribute("aria-busy", "false");
  bind();
}

function scopeText() {
  if (!state.selection) return "当前章节 · 全文";
  const label = state.selectedParagraphs ? `选中 ${state.selectedParagraphs.ids.length} 段` : "选中文字";
  return `${label} · ${words(state.text.slice(...state.selection))} 字符`;
}

function recordSelection() {
  const writer = $("#writer");
  if (!writer) return;
  if (state.selectedParagraphs && (state.selectedParagraphs.start !== writer.selectionStart ||
      state.selectedParagraphs.end !== writer.selectionEnd)) state.selectedParagraphs = null;
  state.selection = writer.selectionStart === writer.selectionEnd ? null : [writer.selectionStart, writer.selectionEnd];
  $("#edit-scope").textContent = scopeText();
}

async function selectParagraphs() {
  const writer = $("#writer");
  if (!writer) return;
  const start = [...writer.value.slice(0, writer.selectionStart)].length;
  const end = [...writer.value.slice(0, writer.selectionEnd)].length;
  await flush();
  if ($("#writer") !== writer) return;
  const chosen = state.chapter.paragraphs.filter(item => {
    const right = item.start + [...item.text].length;
    return start === end ? item.start <= start && right >= start : item.start < end && right > start;
  });
  if (!chosen.length) {
    writer.focus();
    return toast("请将光标放在段落里，或拖选要改写的段落。", true);
  }
  const first = chosen[0];
  const last = chosen[chosen.length - 1];
  const chars = [...state.text];
  const left = chars.slice(0, first.start).join("").length;
  const right = chars.slice(0, last.start).join("").length + last.text.length;
  state.selectedParagraphs = { ids: chosen.map(item => item.id), start: left, end: right };
  writer.focus();
  writer.setSelectionRange(left, right);
  recordSelection();
}

function bind() {
  click("projects", projectPicker);
  click("settings", settingsDialog);
  click("quick-settings", settingsDialog);
  click("search", search);
  click("toggle-nav", () => { state.navOpen = !state.navOpen; $(".sidebar").classList.toggle("open", state.navOpen); });
  click("add-chapter", chapterMenu);
  click("blank-add", createChapter);
  click("create-blank", createProject);
  click("import", importDialog);
  click("blank-import", importDialog);
  click("export-project", exportDialog);
  click("chapter-meta", chapterMeta);
  click("history", history);
  click("export-chapter", exportChapter);
  click("mode-edit", () => { state.tab = "edit"; render(); $("#writer").focus(); });
  click("mode-preview", () => { state.tab = "preview"; state.selection = null; state.selectedParagraphs = null; render(); });
  click("select-paragraph", selectParagraphs);
  click("generate", () => rewrite(false));
  click("example", () => rewrite(true));
  click("review-proposal", () => showRewrite(state.proposal));
  click("cancel-rewrite", () => api(path(`/jobs/${state.active.id}/cancel`), {}));
  click("create-entity", () => editKnowledge(null, state.page === "clues" ? "foreshadowing" : state.page === "timeline" ? "event"
    : state.page === "characters" && state.characterTab !== "profiles" ? (state.characterTab === "gap" ? "knowledge_gap" : "relationship") : "character"));
  all("[data-page]").forEach(button => button.onclick = () => navigate(button.dataset.page).catch(error => toast(error.message, true)));
  all("[data-chapter]").forEach(button => button.onclick = () => openChapter(button.dataset.chapter).catch(error => toast(error.message, true)));
  for (const group of all("details[data-volume]")) {
    group.ontoggle = () => store("closed-" + group.dataset.volume, group.open ? "no" : "yes");
  }
  all("[data-entity]").forEach(button => button.onclick = () => editKnowledge(state.knowledge.find(item => item.id === button.dataset.entity)));
  all("[data-anchor]").forEach(button => button.onclick = () => openChapter(state.chapter.id, button.dataset.anchor).catch(error => toast(error.message, true)));
  all("[data-order]").forEach(button => button.onclick = () => { state.analysisOrder = button.dataset.order; render(); });
  all("[data-character-tab]").forEach(button => button.onclick = () => {
    state.characterTab = button.dataset.characterTab;
    render();
  });
  const writer = $("#writer");
  if (writer) {
    writer.value = state.text;
    if (state.selection) writer.setSelectionRange(...state.selection);
    writer.oninput = () => {
      state.selectedParagraphs = null;
      state.text = writer.value;
      $("#word-count").textContent = `${words(state.text)} 字符`;
      setSave("等待保存", "busy");
      recordSelection();
      clearTimeout(state.timer);
      state.timer = setTimeout(() => flush().catch(error => toast(error.message, true)), 700);
    };
    writer.onselect = writer.onpointerup = writer.onkeyup = recordSelection;
  }
  const prompt = $("#prompt");
  if (prompt) prompt.oninput = () => { state.prompt = prompt.value; };
  for (const button of all("[data-preset]")) button.onclick = () => {
    const value = button.dataset.preset;
    const details = { "收紧叙事节奏": "收紧叙事节奏，删去重复和多余的动作，保留关键情节与人物口吻。",
      "润色语言": "润色语言，使句子自然、准确，保留原有视角、语气和事实。",
      "强化氛围": "强化环境与情绪的氛围，优先用具体的细节呈现，保留情节与人名。" };
    state.prompt = prompt.value = details[value];
    prompt.focus();
  };
  bindGraph();
  analysis.bind();
  if (state.page === "skills") skills.bind();
  if (state.page === "editor" && writer) skills.bindPicker("rewrite");
  if (state.page === "characters" && state.relations && state.characterTab !== "profiles") {
    bindRelationWorkspace(state.relations, state.characterTab, (...arguments_) => openChapter(...arguments_).catch(error => toast(error.message, true)),
      id => editKnowledge(state.knowledge.find(item => item.id === id)));
  }
}

async function navigate(page) {
  if (!state.project && page !== "skills") return createProject();
  await flush();
  if (page === "skills") await skills.load();
  if (page === "characters" || page === "graph") state.relations = await api(path("/relations"));
  if (page === "analysis") await analysis.load();
  state.page = page;
  state.navOpen = false;
  render();
}

function projectPicker() {
  modal("小说项目", `<div class="list">${state.projects.map(project =>
    `<button class="list-row" data-project="${project.id}"><span class="project-art">${icon("book", 17)}</span><span><strong>${e(project.title)}</strong><small>${e(project.description)}</small></span>${icon(state.project?.id === project.id ? "check" : "chevron", 16)}</button>`).join("")}</div>`,
    `${state.project ? '<button class="button secondary" id="edit-project">编辑当前项目</button>' : ""}<button class="button primary" id="new-project">新建项目</button>`);
  click("new-project", createProject);
  click("edit-project", () => {
    const project = state.project;
    form("编辑项目", field("项目名称", "title", project.title, 'required maxlength="120"') + area("项目简介", "description", project.description, 'maxlength="500"'),
    async values => {
      state.project = await api(path(), Object.fromEntries(values));
      state.projects = await api("/projects");
      dialog.close();
      render();
    });
  });
  for (const item of all("[data-project]", dialog)) item.onclick = async () => {
    try { await openProject(item.dataset.project); dialog.close(); }
    catch (error) { toast(error.message, true); }
  };
}

function createProject() {
  form("新建项目", field("项目名称", "title", "", 'required maxlength="120"') + area("项目简介", "description", "", 'maxlength="500"'), async values => {
    await flush();
    const project = await api("/projects", Object.fromEntries(values));
    state.projects = await api("/projects");
    await openProject(project.id);
    dialog.close();
    toast("项目已创建");
  }, "创建项目");
}

function chapterMenu() {
  if (!state.project) return createProject();
  modal("卷章目录", `<div class="buttons"><button class="button primary" id="new-chapter">新建章节</button><button class="button secondary" id="new-volume">新建卷</button></div>
    <div class="list section-list">${state.project.volumes.map((volume, index) => `<button class="list-row" data-organize-volume="${volume.id}">
      ${icon("book", 18)}<span><strong>${e(volume.title)}</strong><small>第 ${index + 1} 卷 · ${state.project.chapters.filter(item => item.volume_id === volume.id).length} 章</small></span>${icon("pen", 15)}</button>`).join("")}</div>`);
  click("new-chapter", createChapter);
  click("new-volume", () => form("新建卷", field("卷名", "title", "", 'required maxlength="120"'), async values => {
    await flush();
    await api(path("/volumes"), { title: values.get("title") });
    state.project = await api(path());
    dialog.close();
    render();
  }, "创建卷"));
  for (const button of all("[data-organize-volume]", dialog)) button.onclick = () => {
    const volumes = state.project.volumes;
    const id = button.dataset.organizeVolume;
    const index = volumes.findIndex(volume => volume.id === id);
    form("整理卷", field("卷名", "title", volumes[index].title, 'required maxlength="120"')
      + field("卷顺序", "position", index + 1, `type="number" min="1" max="${volumes.length}" required`),
    async values => {
      await flush();
      state.project = await api(path("/volumes/" + id), { title: values.get("title"), position: Number(values.get("position")) });
      dialog.close();
      render();
    });
  };
}

function createChapter() {
  if (!state.project) return createProject();
  form("新建章节", field("章节名", "title", "", 'required maxlength="120"')
    + choose("所属卷", "volume_id", state.project.volumes.map(item => [item.id, item.title]), state.chapter?.volume_id),
  async values => {
    await flush();
    const [chapter] = await api(path("/chapters"), { chapters: [Object.fromEntries(values)] });
    state.project = await api(path());
    await openChapter(chapter.id);
    dialog.close();
    $("#writer").focus();
  }, "创建章节");
}

function chapterMeta() {
  const chapter = state.chapter;
  const project = state.project;
  const cycle = volume => project.chapters.filter(item => item.volume_id === volume);
  form("章节信息", field("章节名", "title", chapter.title, 'required maxlength="120"')
    + choose("写作状态", "status", Object.entries(statuses), chapter.status)
    + choose("所属卷", "volume_id", project.volumes.map(item => [item.id, item.title]), chapter.volume_id)
    + field("章顺序", "position", cycle(chapter.volume_id).findIndex(item => item.id === chapter.id) + 1,
      `type="number" required min="1" max="${cycle(chapter.volume_id).length}"`), async fields => {
    await flush();
    state.chapter = await api(chapterPath() + "/organize", { ...Object.fromEntries(fields), position: Number(fields.get("position")) });
    state.project = await api(path());
    dialog.close();
    render();
  });
  $('[name="volume_id"]', dialog).onchange = event => {
    const volume = event.target.value;
    const position = $('[name="position"]', dialog);
    position.max = cycle(volume).filter(item => item.id !== chapter.id).length + 1;
    position.value = position.max;
  };
}

function importDialog() {
  if (!state.project) return createProject();
  const volumes = state.project.volumes.map(item => [item.id, item.title]);
  form("导入文稿", `<p class="muted">支持 .txt、.md 和 .markdown。文件夹导入会将子目录识别为卷。</p>
    ${choose("导入到", "volume", volumes, state.chapter?.volume_id)}
    <label class="field">选择文件<input name="files" type="file" accept=".txt,.md,.markdown" multiple></label>
    <label class="field">或选择文件夹<input name="folder" type="file" webkitdirectory multiple></label>
    <label class="checkbox"><input name="split" type="checkbox" checked>按「第一章」「Chapter 1」等标题自动拆章</label>`,
  async values => {
    await flush();
    const uploads = values.getAll("files").concat(values.getAll("folder")).filter(file => /\.(txt|md|markdown)$/i.test(file.name));
    if (!uploads.length) throw new Error("请选择 TXT 或 Markdown 文件。");
    if (uploads.length > 150) throw new Error("单次最多导入 150 个文件，请分批导入。");
    const ordered = uploads.sort((a, b) => (a.webkitRelativePath || a.name).localeCompare(b.webkitRelativePath || b.name, "zh-CN", { numeric: true }));
    const documents = [];
    for (const file of ordered) {
      if (file.size > 6_000_000) throw new Error(`${file.name} 超过大小上限。`);
      let text;
      try { text = (await decode(file)).replace(/\r\n?/g, "\n"); }
      catch { throw new Error(`无法识别 ${file.name} 的文本编码。`); }
      const folders = (file.webkitRelativePath || "").split("/");
      const volume = folders.length > 2 ? folders.slice(1, -1).join(" / ").slice(0, 120) : "";
      documents.push({ name: file.name, text, volume });
    }
    const chapters = await api(path("/import/preview"), { documents, split: values.has("split") });
    const volumeId = values.get("volume");
    const destination = volumes.find(([id]) => id === volumeId)?.[1];
    modal("核对导入目录", `<p class="muted">已识别 ${chapters.length} 章，合计 ${chapters.reduce((sum, part) => sum + part.words, 0).toLocaleString("zh-CN")} 字符。可以修改章名。</p>
      <form id="import-review" class="import-preview" aria-label="导入章节">
        ${chapters.map((part, index) => `<label class="import-row"><span>${index + 1}</span><input name="title" value="${e(part.title)}" maxlength="120" required aria-label="第 ${index + 1} 项章名"><small>${e(part.volume_title || destination)} · ${part.words} 字符</small></label>`).join("")}
      </form><p class="form-error" id="import-error" role="alert"></p>`,
      '<button class="button secondary" id="import-back">返回</button><button class="button primary" type="submit" form="import-review">确认导入</button>', true);
    click("import-back", importDialog);
    $("#import-review").onsubmit = async event => {
      event.preventDefault();
      const button = $("button[type=submit]", dialog);
      const titles = new FormData(event.target).getAll("title");
      button.disabled = true;
      try {
        const created = await api(path("/chapters"), { chapters: chapters.map((part, index) => ({ ...part, title: titles[index], volume_id: volumeId })) });
        state.project = await api(path());
        await openChapter(created[0].id);
        dialog.close();
        toast(`已导入 ${created.length} 章`);
      } catch (error) { $("#import-error").textContent = error.message; }
      finally { button.disabled = false; }
    };
  }, "预览导入目录");
}

function exportButtons(project) {
  return `<div class="list"><button class="list-row" id="download-md">${icon("file", 20)}<span><strong>Markdown (.md)</strong><small>保留 Markdown 格式</small></span>${icon("download", 17)}</button>
    <button class="list-row" id="download-txt">${icon("file", 20)}<span><strong>纯文本 (.txt)</strong><small>UTF-8 编码</small></span>${icon("download", 17)}</button>
    ${project ? `<button class="list-row" id="download-zip">${icon("book", 20)}<span><strong>项目备份 (.zip)</strong><small>原始章节、知识库、锚点与历史版本</small></span>${icon("download", 17)}</button>` : ""}</div>`;
}

async function exportChapter() {
  await flush();
  const { title, text } = state.chapter;
  modal("导出章节", exportButtons(false));
  click("download-md", () => download(title + ".md", text, "text/markdown;charset=utf-8"));
  click("download-txt", () => download(title + ".txt", plain(text), "text/plain;charset=utf-8"));
}

async function exportDialog() {
  if (!state.project) return toast("请先创建项目。", true);
  await flush();
  modal("导出项目", exportButtons(true));
  const project = state.project;
  const exportText = async type => {
    const lines = [`# ${project.title}`];
    for (const volume of project.volumes) {
      lines.push(`## ${volume.title}`);
      for (const entry of project.chapters.filter(chapter => chapter.volume_id === volume.id)) {
        const chapter = await api(`/projects/${project.id}/chapters/${entry.id}`);
        lines.push(`### ${chapter.title}`, chapter.text);
      }
    }
    const text = lines.join("\n\n");
    download(`${project.title}.${type}`, type === "txt" ? plain(text) : text, type === "txt" ? "text/plain;charset=utf-8" : "text/markdown;charset=utf-8");
  };
  click("download-md", () => exportText("md"));
  click("download-txt", () => exportText("txt"));
  click("download-zip", async () => download(project.title + ".zip", await api(`/projects/${project.id}/export`, undefined, true)));
}

async function settingsDialog() {
  const settings = state.settings;
  const kind = settings.default;
  const dynamic = id => {
    const current = settings.providers.find(item => item.id === id);
    const command = id === "codex" ? '<p class="muted">在终端运行 <code>codex login</code> 完成授权。模型名称留空时使用 CLI 默认模型。</p>' : "";
    return field("模型名称（可手工输入）", "model", current.model, 'maxlength="160"')
      + '<div id="model-picker" hidden></div>'
      + (["ollama", "compatible"].includes(id) ? field("接口基础地址", "url", current.url, 'type="url" maxlength="600" required') : "")
      + (current.key_env ? `<p class="muted">从本机环境变量 <code>${current.key_env}</code> 读取密钥 · ${current.key_present ? "已设置" : "未设置"}</p>` : "")
      + command + '<div class="buttons"><button class="button secondary" type="button" id="load-models">读取模型列表</button>'
      + '<button class="button secondary" type="button" id="check-provider">测试连接</button></div>'
      + '<p id="connection-result" class="muted" role="status"></p>';
  };
  form("模型设置", choose("模型服务", "provider", providers(), kind)
    + `<div class="form-stack" id="provider-fields">${dynamic(kind)}</div><label class="checkbox"><input type="checkbox" name="default" checked>设为默认模型服务</label>`,
  async values => {
    state.settings = await api("/settings", { ...Object.fromEntries(values), default: values.has("default") });
    dialog.close();
    render();
    toast("模型设置已保存");
  });
  function register() {
    const address = $('[name="url"]', dialog);
    const model = $('[name="model"]', dialog);
    const picker = $("#model-picker");
    const message = $("#connection-result");
    let catalogTicket = 0;
    if (address) address.oninput = () => {
      catalogTicket++;
      picker.hidden = true;
      message.textContent = "";
      $("#load-models").disabled = false;
    };
    click("load-models", async () => {
      const button = $("#load-models");
      const ticket = ++catalogTicket;
      button.disabled = true;
      picker.hidden = true;
      message.textContent = "正在读取模型列表…";
      try {
        const request = { provider: $('[name="provider"]', dialog).value };
        if (address) request.url = address.value;
        const { models } = await api("/settings/models", request);
        if (ticket !== catalogTicket || !picker.isConnected || !dialog.open) return;
        if (models.length) {
          const values = [["", "选择一个模型"], ...models.map(item =>
            [item.id, item.label === item.id ? item.id : `${item.label} · ${item.id}`])];
          picker.innerHTML = choose("服务返回的模型", "model-choice", values, model.value);
          picker.hidden = false;
          $('[name="model-choice"]', picker).onchange = event => {
            if (event.target.value) model.value = event.target.value;
          };
          model.oninput = () => { $('[name="model-choice"]', picker).value = model.value; };
        }
        message.textContent = models.length ? `已读取 ${models.length} 个模型。请选择支持文本生成的模型。` : "服务返回了空目录，你可以手工输入模型名称。";
      } catch (error) {
        if (ticket === catalogTicket && message.isConnected) message.textContent = error.message;
      } finally {
        if (ticket === catalogTicket) button.disabled = false;
      }
    });
    click("check-provider", async event => {
      const message = $("#connection-result");
      const button = event.currentTarget || $("#check-provider");
      button.disabled = true;
      message.textContent = "正在检查已保存的配置…";
      try { message.textContent = (await api("/settings/check", { provider: $('[name="provider"]', dialog).value })).message; }
      catch (error) { message.textContent = error.message; }
      finally { button.disabled = false; }
    });
  }
  $('[name="provider"]', dialog).onchange = event => { $("#provider-fields").innerHTML = dynamic(event.target.value); register(); };
  register();
}

function confirmSend(title, model, content, submit, back) {
  modal(title,
    `<div class="notice">${icon("shield", 21)}<div><strong>${e(model.name)}${model.model ? " · " + e(model.model) : ""}</strong><p>${model.external ? "所列内容将发送到模型服务进行处理。" : "所列内容将发送到本机模型接口。"}</p>${model.url ? `<small>${e(model.url)}</small>` : ""}</div></div>
    <div class="send-scope">${content}</div><p class="form-error" id="send-error" role="alert"></p>`,
    `<button class="button secondary" id="send-cancel">${back ? "返回对比" : "取消"}</button><button class="button primary" id="send-confirm">确认发送</button>`);
  click("send-cancel", () => back ? back() : dialog.close());
  click("send-confirm", async () => {
    const button = $("#send-confirm");
    button.disabled = true;
    try { await submit(); }
    catch (error) { const message = $("#send-error"); if (message) message.textContent = error.message; }
    finally { button.disabled = false; }
  });
}

async function rewrite(demo) {
  if (state.active) return;
  const prompt = state.prompt.trim();
  if (!demo && !prompt) { $("#prompt").focus(); return toast("请先输入编辑提示词。", true); }
  await flush();
  const chapter = state.chapter;
  const model = selectedModel();
  const [start, end] = demo || !state.selection ? [0, state.text.length] : state.selection;
  const selected = state.text.slice(start, end);
  if (!selected.trim()) return toast("请先输入或选择正文。", true);
  const pid = state.project.id;
  const selectedSkills = demo ? [] : skills.selected("rewrite");
  const data = {
    kind: "rewrite", chapters: [chapter.id], revision: chapter.revision, provider: demo ? "example" : model.id,
    start: [...state.text.slice(0, start)].length, end: [...state.text.slice(0, end)].length, prompt,
    consent: true, provider_selection: { model: model.model, url: model.url }, skills: selectedSkills,
  };
  if (!demo && state.selectedParagraphs) data.paragraph_ids = state.selectedParagraphs.ids;
  const submit = () => submitRewrite(pid, chapter.id, data);
  if (demo) return submit();
  confirmSend("确认改写范围", model, `<p><strong>${e(chapter.title)}</strong> · ${scopeText()}</p>
    <pre>${e(selected)}</pre><p><strong>提示词</strong></p><p>${e(prompt)}</p>${skills.describe(selectedSkills)}`, submit);
}

async function submitRewrite(pid, cid, data) {
  const request = await api(`/projects/${pid}/jobs`, data);
  dialog.close();
  state.active = { id: request.id, project: pid };
  render();
  watchRewrite(pid, cid, request.id);
}

async function watchRewrite(pid, cid, id) {
  try {
    let job;
    do {
      await sleep(650);
      job = await api(`/projects/${pid}/jobs/${id}`);
    } while (["queued", "running"].includes(job.status));
    state.active = null;
    if (state.project?.id === pid && state.chapter?.id === cid && state.page === "editor") {
      if (job.status === "succeeded") {
        state.proposal = job;
        render();
        if (!dialog.open) showRewrite(job);
      } else {
        render();
        toast(job.error || "任务已取消", job.status === "failed");
      }
    } else {
      if (state.page === "analysis" && state.project?.id === pid) { await analysis.load(); render(); }
      if (job.status === "succeeded" && state.page === "analysis" && state.project?.id === pid && !dialog.open) {
        showRewrite(job);
      } else {
        toast(job.status === "succeeded" ? "改写已完成，可在分析中心查看" : (job.error || "改写任务已结束"), job.status === "failed");
      }
    }
  } catch (error) {
    state.active = null;
    render();
    toast(error.message, true);
  }
}

function diffDialog(title, diff, settings) {
  let mode = "split";
  let latest;
  let sequence = 0;
  let editTimer;
  const { left = "修改前", right = "修改后", detail = "", accept, reject, action = "采纳改写",
    disabled = false, editor, followUp = "" } = settings;
  modal(title, `<div class="diff-toolbar"><div><span id="diff-counts"></span><span class="muted">${e(detail)}</span></div>
    <div class="segmented"><button id="split-diff" class="current">并排</button><button id="inline-diff">行内</button>
    ${editor ? '<button id="edit-diff">手动编辑</button>' : ""}</div></div>
    <div id="diff-content"></div>${followUp}<p class="form-error" id="diff-error" role="alert"></p>`,
    `<button class="button secondary" id="reject-diff">${reject ? "舍弃改写" : "关闭"}</button>
    ${accept ? `<button class="button primary" id="accept-diff" ${disabled ? "disabled" : ""}>${icon("check", 16)}${e(action)}</button>` : ""}`, true);
  const content = $("#diff-content");
  const counts = $("#diff-counts");
  const error = $("#diff-error");
  const acceptButton = $("#accept-diff");
  const segment = ([code, text]) => code === 0 ? e(text) : `<mark class="${code < 0 ? "removed" : "added"}">${e(text)}</mark>`;
  const side = (rows, sign) => rows.filter(([code]) => code * sign >= 0).map(segment).join("");

  function showCounts(current) {
    counts.innerHTML = `<span class="diff-count removed">−${current.removed} 字符</span><span class="diff-count added">+${current.added} 字符</span>`;
  }

  function updateAccept() {
    if (editor) acceptButton.disabled = editor.value() === editor.original;
  }

  function displayEditor(ticket) {
    counts.innerHTML = "";
    content.innerHTML = `<div class="diff-grid"><section><h3>修改前 · ${e(editor.scope)}</h3><pre id="rewrite-original"></pre></section>
      <section><h3><label for="rewrite-draft">手动编辑改稿</label></h3><div class="rewrite-draft-area">
      <pre class="rewrite-draft-highlights" aria-hidden="true"></pre>
      <textarea id="rewrite-draft" class="rewrite-draft" spellcheck="false"></textarea></div></section></div>`;
    const original = $("#rewrite-original");
    const input = $("#rewrite-draft");
    const highlights = $(".rewrite-draft-highlights", content);
    original.textContent = editor.original;
    input.value = editor.value();
    const trailingLine = value => value.endsWith("\n") ? " " : "";
    const syncScroll = () => { highlights.scrollTop = input.scrollTop; };
    const current = draft => ticket === sequence && input.isConnected && dialog.open && draft === input.value;
    let highlightedDraft;

    async function refresh(draft) {
      if (!current(draft)) return;
      try {
        const change = await editor.compareSelection(draft);
        if (!current(draft)) return;
        const scroll = original.scrollTop;
        original.innerHTML = side(change.rows, -1);
        original.scrollTop = scroll;
        highlights.innerHTML = side(change.rows, 1) + trailingLine(draft);
        highlightedDraft = draft;
        showCounts(change);
        error.textContent = "";
        syncScroll();
      } catch (problem) {
        if (current(draft)) error.textContent = problem.message;
      }
    }

    function schedule(event) {
      const draft = input.value;
      editor.change(draft);
      updateAccept();
      if (highlightedDraft !== undefined && highlightedDraft !== draft) {
        highlights.replaceChildren();
        highlightedDraft = undefined;
      }
      clearTimeout(editTimer);
      if (!event.isComposing) editTimer = setTimeout(() => refresh(draft), 140);
    }

    input.oninput = schedule;
    input.oncompositionend = schedule;
    input.onscroll = syncScroll;
    input.focus();
    refresh(input.value);
  }

  async function display() {
    const ticket = ++sequence;
    clearTimeout(editTimer);
    error.textContent = "";
    $("#split-diff").classList.toggle("current", mode === "split");
    $("#inline-diff").classList.toggle("current", mode === "inline");
    if (editor) $("#edit-diff").classList.toggle("current", mode === "edit");
    updateAccept();
    if (mode === "edit") {
      displayEditor(ticket);
      return;
    }
    const draft = editor?.value();
    if (editor && draft !== latest) {
      counts.textContent = "";
      content.innerHTML = '<p class="muted" role="status">正在更新对比…</p>';
      try {
        const updated = await editor.compare(draft);
        if (ticket !== sequence || !content.isConnected || !dialog.open) return;
        diff = updated;
        latest = draft;
      } catch (problem) {
        if (ticket === sequence && content.isConnected && dialog.open) {
          counts.textContent = "";
          content.replaceChildren();
          error.textContent = problem.message;
        }
        return;
      }
    }
    showCounts(diff);
    content.innerHTML = mode === "split"
      ? `<div class="diff-grid"><section><h3>${e(left)}</h3><pre>${side(diff.rows, -1)}</pre></section>
      <section><h3>${e(right)}</h3><pre>${side(diff.rows, 1)}</pre></section></div>`
      : `<div class="diff-grid inline"><section><h3>完整变更</h3><pre>${diff.rows.map(segment).join("")}</pre></section></div>`;
  }
  if (editor) latest = editor.generated;
  display();
  click("split-diff", () => { mode = "split"; return display(); });
  click("inline-diff", () => { mode = "inline"; return display(); });
  click("edit-diff", () => { mode = "edit"; return display(); });
  click("reject-diff", async () => {
    try { if (reject) await reject(); dialog.close(); }
    catch (problem) { error.textContent = problem.message; }
  });
  click("accept-diff", async () => {
    acceptButton.disabled = true;
    try { await accept(); dialog.close(); }
    catch (problem) { error.textContent = problem.message; }
    finally { acceptButton.disabled = false; updateAccept(); }
  });
}

function showRewrite(job) {
  const result = job.result;
  const bottom = job.decisions.rewrite;
  const legacy = result.selection && !result.scope;
  const stage = result.scope?.type === "paragraph" ? `所选 ${result.scope.paragraph_count} 段`
    : result.selection ? "所选文字" : "整章";
  const chars = [...result.original];
  const scope = result.scope || { start: 0, end: chars.length };
  const prefix = chars.slice(0, scope.start).join("");
  const suffix = chars.slice(scope.end).join("");
  const generated = result.text.slice(prefix.length, result.text.length - suffix.length);
  const draft = state.rewriteDrafts.get(job.id) || { text: generated, prompt: "" };
  const editable = !bottom && !job.stale && !legacy;
  const label = bottom ? (bottom === "accepted" ? "已采纳" : "已舍弃")
    : job.stale ? "正文已变化，请重新生成" : job.provider === "example" ? "预设示例 · 未调用模型"
      : `${result.basis_job_id ? "再次改写 · " : ""}${stage}`;
  async function review(accept) {
    await flush();
    const update = accept && editable ? { draft: draft.text } : {};
    const chapter = await api(path(`/jobs/${job.id}/review`), { accept, ...update });
    if (chapter && state.chapter?.id === chapter.id) selectChapter(chapter);
    state.rewriteDrafts.delete(job.id);
    if (state.proposal?.id === job.id || (chapter && state.proposal?.result.chapter_id === chapter.id)) state.proposal = null;
    if (state.page === "analysis") await analysis.load();
    render();
    toast(accept ? "已采纳并保存改写" : "已舍弃改写");
  }
  const originalRange = result.original.slice(prefix.length, result.original.length - suffix.length);
  const editor = editable ? {
    scope: stage, generated, original: originalRange,
    value: () => draft.text,
    change: text => { draft.text = text; state.rewriteDrafts.set(job.id, draft); },
    compare: text => api("/diff", { before: result.original, after: prefix + text.replace(/^\ufeff+/, "") + suffix }),
    compareSelection: text => api("/diff", { before: originalRange, after: text }),
  } : null;
  const followUp = editable ? `<details class="rewrite-followup" ${draft.prompt ? "open" : ""}><summary>用提示词继续改写</summary>
    <label class="field">补充提示词<textarea id="rewrite-followup-prompt" rows="3" maxlength="4000"
      placeholder="例如，保留上一轮的节奏，把对话写得更克制。">${e(draft.prompt)}</textarea></label>
    <button type="button" class="button secondary" id="refine-rewrite">${icon("spark", 16)}预览发送范围</button></details>` : "";
  const used = (job.skills || []).map(item => item.title).join("、");
  diffDialog("改写前后对比", result.diff, { detail: used ? label + " · 技能 " + used : label,
    accept: bottom ? null : () => review(true), reject: bottom ? null : () => review(false),
    disabled: job.stale || result.original === result.text, editor, followUp });
  const followInput = $("#rewrite-followup-prompt");
  if (!followInput) return;
  followInput.oninput = () => {
    draft.prompt = followInput.value;
    state.rewriteDrafts.set(job.id, draft);
  };
  click("refine-rewrite", async () => {
    const notice = $("#diff-error");
    const prompt = draft.prompt.trim();
    if (!prompt) { notice.textContent = "请输入补充提示词。"; followInput.focus(); return; }
    if (!draft.text.trim()) { notice.textContent = "请先填写需要继续改写的内容。"; return; }
    if (state.active) { notice.textContent = "有改写任务正在运行，请等待它完成。"; return; }
    await flush();
    const model = state.settings.providers.find(item => item.id === job.provider) || selectedModel();
    const selectedSkills = skills.selected("rewrite");
    const pid = job.project_id;
    const data = {
      kind: "rewrite", chapters: [result.chapter_id], revision: result.revision, provider: model.id, prompt,
      basis_job_id: job.id, draft: draft.text, skills: selectedSkills, consent: true,
      provider_selection: { model: model.model, url: model.url },
    };
    confirmSend("确认继续改写", model, `<p><strong>当前改稿 · ${e(stage)}</strong> · ${words(data.draft)} 字符</p>
      <pre>${e(data.draft)}</pre><p><strong>补充提示词</strong></p><p>${e(prompt)}</p>${skills.describe(selectedSkills)}`,
    () => submitRewrite(pid, result.chapter_id, data), () => showRewrite(job));
  });
}

async function history() {
  await flush();
  const base = chapterPath();
  const versions = await api(base + "/versions");
  modal("历史版本", versions.length ? `<div class="list">${versions.map(version => `<button class="list-row" data-version="${version.id}">
    ${icon("clock", 19)}<span><strong>${localDate(version.time)}</strong><small>${{ ai: "采纳改写前", edit: "编辑前", restore: "恢复前" }[version.source]}</small></span>${icon("compare", 17)}</button>`).join("")}</div>`
    : '<p class="muted">首次保存正文修改后，旧稿会出现在这里。</p>');
  for (const row of all("[data-version]", dialog)) row.onclick = async () => {
    try {
      const endpoint = base + "/versions/" + row.dataset.version;
      const { text } = await api(endpoint);
      const diff = await api("/diff", { before: state.text, after: text });
      diffDialog("对比历史版本", diff, { left: "当前正文", right: "历史版本", action: "恢复此版本",
        accept: async () => {
          const restored = await api(endpoint, { revision: state.chapter.revision });
          selectChapter(restored);
          render();
          toast("已恢复历史版本");
        } });
    } catch (error) { toast(error.message, true); }
  };
}

function search() {
  if (!state.project) return;
  modal("搜索项目", `<div class="search-fields"><label class="field">搜索词<input id="search-query" placeholder="输入人物、关键词或原文片段" maxlength="120" autocomplete="off"></label>
    <label class="field">范围<select id="search-scope"><option value="all">全项目</option><option value="manuscript">仅正文</option><option value="titles">仅章名</option><option value="knowledge">仅知识库</option></select></label></div>
    <p id="search-status" class="muted search-status" role="status"></p><div class="list search-results" id="search-results"></div>`, "", true);
  const query = $("#search-query");
  const scope = $("#search-scope");
  const results = $("#search-results");
  const status = $("#search-status");
  let sequence = 0;
  let timer;
  query.focus();
  async function show(ticket) {
    const text = query.value.trim();
    results.replaceChildren();
    status.textContent = text ? "正在搜索…" : "";
    if (!text) return;
    try {
      await flush();
      const response = await api(path("/search"), { query: text, scope: scope.value });
      if (ticket !== sequence || !results.isConnected) return;
      status.textContent = !response.results.length ? "没有匹配的条目。" : `找到 ${response.results.length} 条${response.truncated ? "，部分命中已折叠，可输入更具体的关键词" : ""}。`;
      results.innerHTML = response.results.map((item, index) => `<button class="list-row search-result" data-search="${index}">
        ${icon(item.type === "excerpt" ? "align" : item.type === "chapter" ? "file" : "graph", 17)}<span><strong>${e(item.title)}</strong>
        <small>${e(item.scene || (item.type === "excerpt" ? "正文" : item.type === "chapter" ? "章节" : kinds[item.kind]))}</small>
        ${item.snippet ? `<p>${e(item.snippet)}</p>` : ""}</span>${icon("chevron", 16)}</button>`).join("");
      for (const target of all("[data-search]", results)) target.onclick = async () => {
        try {
          const entry = response.results[Number(target.dataset.search)];
          if (entry.type === "knowledge") editKnowledge(state.knowledge.find(item => item.id === entry.id));
          else { await openChapter(entry.id, entry.paragraph_id, entry.quote); dialog.close(); }
        } catch (error) { toast(error.message, true); }
      };
    } catch (error) {
      if (ticket === sequence && results.isConnected) status.textContent = error.message;
    }
  }
  query.oninput = scope.onchange = () => {
    clearTimeout(timer);
    const ticket = ++sequence;
    timer = setTimeout(() => show(ticket), 180);
  };
}

function pageHeading(name, summary, button = "") {
  return `<div class="feature-heading"><div><h1>${e(name)}</h1><p>${e(summary)}</p></div>${button}</div>`;
}

function evidenceList(evidence, kind = "foreshadowing") {
  return evidence.length ? `<div class="evidence-list">${evidence.map((ref, index) => {
    const chapter = state.project.chapters.find(item => item.id === ref.chapter_id);
    const phase = kind === "foreshadowing" ? phases[ref.phase] + " · " : "";
    return `<button type="button" class="evidence" data-reference="${index}"><strong>${phase}${e(chapter?.title || "章节")}</strong>
      <span>「${e(ref.quote)}」</span>${icon("arrow", 16)}</button>`;
  }).join("")}</div>` : "";
}

function bindEvidence(evidence) {
  for (const button of all("[data-reference]", dialog)) button.onclick = async () => {
    const ref = evidence[Number(button.dataset.reference)];
    try { await openChapter(ref.chapter_id, ref.paragraph_id, ref.quote); dialog.close(); }
    catch (error) { toast(error.message, true); }
  };
}

function entityCard(item) {
  return `<button data-entity="${item.id}" class="entity-card"><div class="card-top"><span class="feature-icon">${icon(item.kind === "foreshadowing" ? "flag" : "users", 18)}</span>
    <span class="chapter-status">${item.kind === "foreshadowing" ? knowledgeStates[item.status] : kinds[item.kind]}</span></div>
    <h2>${e(item.title)}</h2><p>${e(item.description || "暂无描述")}</p>
    ${item.details?.aliases?.length ? `<p class="muted">别名 · ${item.details.aliases.map(e).join("、")}</p>` : ""}
    ${item.expected ? `<p class="muted">预计回收 · ${e(item.expected)}</p>` : ""}
    ${item.evidence.length ? `<div class="phase-row">${item.evidence.map(ref => `<span>${phases[ref.phase]}</span>`).join("")}</div>` : ""}</button>`;
}

function knowledgePage(kind) {
  const clue = kind === "foreshadowing";
  const tab = state.characterTab;
  const items = state.knowledge.filter(item => clue ? item.kind === kind : item.kind === "character");
  const tabs = clue ? "" : `<div class="segmented knowledge-tabs" aria-label="人物视图">${[["profiles","人物档案"],["relationships","关系演变"],["gap","信息差"]]
    .map(([id, label]) => `<button class="${tab === id ? "current" : ""}" data-character-tab="${id}" aria-pressed="${tab === id}">${label}</button>`).join("")}</div>`;
  const action = clue ? "添加伏笔" : tab === "gap" ? "记录信息差" : tab === "relationships" ? "添加关系" : "添加人物";
  let content = items.length ? `<div class="entity-grid">${items.map(entityCard).join("")}</div>` : '<div class="empty-card">这里还没有记录。</div>';
  if (!clue && tab !== "profiles" && state.relations) {
    const legacy = tab === "relationships" ? state.knowledge.filter(item => item.kind === "relationship" && !item.details?.changes?.length) : [];
    content = relationWorkspace(state.relations, tab, state.project.chapters);
    if (legacy.length) content += `<section class="legacy-rel"><h2>待补充变化的关系</h2><div class="entity-grid">${legacy.map(entityCard).join("")}</div></section>`;
  }
  return `<main class="feature-page">${pageHeading(clue ? "伏笔管理" : "人物档案",
    clue ? "记录埋设、强化与回收，随时返回对应原文。" : "追踪人物别名、关系变化和各自在不同章节掌握的信息。",
    `<button class="button primary" id="create-entity">${icon("plus", 17)}${action}</button>`)}
    ${tabs}${content}</main>`;
}

function editKnowledge(item, kind = item?.kind || "character") {
  if (!state.project) return;
  const evidence = item?.evidence || [];
  const paragraphChoices = (state.chapter?.paragraphs || []).map(paragraph => [
    paragraph.id, paragraph.text.replace(/\s+/g, " ").slice(0, 56),
  ]);
  const formContent = choose("条目类型", "kind", Object.entries(kinds), kind)
    + field("名称", "title", item?.title, 'required maxlength="120"') + area("描述", "description", item?.description, 'maxlength="12000"')
    + `<div class="type-fields" id="clue-fields">${choose("伏笔状态", "status", Object.entries(knowledgeStates), item?.status || "open")}
      ${field("预计回收位置", "expected", item?.expected, 'maxlength="120"')}</div>`
    + `<div id="event-fields">${field("故事发生时间", "time", item?.time, 'placeholder="例如 0001-01-02 19:00" maxlength="120"')}</div>`
    + `<label class="field">关联知识条目<select name="links" multiple size="3">${state.knowledge.filter(other => other.id !== item?.id)
      .map(other => `<option value="${other.id}" ${item?.links.includes(other.id) ? "selected" : ""}>${kinds[other.kind]} · ${e(other.title)}</option>`).join("")}</select></label>`
    + evidenceList(evidence, item?.kind || kind)
    + (evidence.length ? `<fieldset><legend>移除引用</legend>${evidence.map((ref, i) => `<label class="checkbox"><input type="checkbox" name="remove" value="${i}">${e(ref.quote.slice(0, 45))}</label>`).join("")}</fieldset>` : "")
    + (paragraphChoices.length ? `<details><summary>引用当前章节 · ${e(state.chapter.title)}</summary><div class="form-stack">
      ${choose("选择段落", "paragraph", [["", "不添加引用"], ...paragraphChoices])}${choose("证据类型", "phase", Object.entries(phases), "setup")}
      ${field("摘录（留空取段首）", "quote", "", 'maxlength="500"')}</div></details>` : "")
    + '<div class="detail-editor"></div>';
  let collectDetails;
  form(item ? "编辑知识条目" : "添加知识条目", formContent, async values => {
    await flush();
    const remove = new Set(values.getAll("remove"));
    const refs = [];
    const indexMap = new Map();
    for (const [i, ref] of evidence.entries()) {
      if (!remove.has(String(i))) {
        indexMap.set(i, refs.length);
        refs.push(ref);
      }
    }
    let newReference;
    if (values.get("paragraph")) {
      const paragraph = state.chapter.paragraphs.find(other => other.id === values.get("paragraph"));
      if (!paragraph) throw new Error("段落已经变化，请重新选择。");
      newReference = refs.length;
      refs.push({ chapter_id: state.chapter.id, paragraph_id: paragraph.id, phase: values.get("phase"),
        quote: String(values.get("quote") || "").trim() || [...paragraph.text].slice(0, 500).join("") });
    }
    const details = collectDetails(values, indexMap, newReference);
    await api(path("/knowledge"), { ...Object.fromEntries(values), id: item?.id, links: values.getAll("links"), evidence: refs, details });
    state.knowledge = await api(path("/knowledge"));
    if (state.page === "characters" || state.page === "graph") state.relations = await api(path("/relations"));
    dialog.close();
    render();
    toast("知识条目已保存");
  });
  bindEvidence(evidence);
  collectDetails = bindDetailEditor(dialog, item, evidence, kind);
  const kindSelect = $('[name="kind"]', dialog);
  const toggleFields = () => {
    $("#clue-fields").hidden = kindSelect.value !== "foreshadowing";
    $("#event-fields").hidden = kindSelect.value !== "event";
  };
  kindSelect.onchange = toggleFields;
  toggleFields();
}

function timeline() {
  const positions = new Map(state.project.chapters.map((chapter, index) => [chapter.id, index]));
  const chapterIndex = item => Math.min(...item.evidence.map(ref => positions.get(ref.chapter_id) ?? Infinity));
  const events = state.knowledge.filter(item => item.kind === "event").sort((a, b) => state.analysisOrder === "story"
    ? (a.time || "龘").localeCompare(b.time || "龘", "zh-CN", { numeric: true }) : chapterIndex(a) - chapterIndex(b));
  return `<main class="feature-page">${pageHeading("故事时间线", "在故事发生顺序和章节叙事顺序之间切换。",
    `<button class="button primary" id="create-entity">${icon("plus", 17)}添加事件</button>`)}
    <div class="segmented timeline-switch"><button data-order="story" class="${state.analysisOrder === "story" ? "current" : ""}">故事时间</button>
      <button data-order="chapter" class="${state.analysisOrder === "chapter" ? "current" : ""}">叙事顺序</button></div>
    <div class="timeline">${events.map(item => {
      const index = chapterIndex(item);
      const chapter = state.project.chapters[index];
      return `<div class="timeline-entry"><span class="timeline-point"></span><small>${e(state.analysisOrder === "story" ? item.time || "未填写故事时间" : chapter?.title || "未关联章节")}</small>${entityCard(item)}</div>`;
    }).join("") || '<div class="empty-card">添加事件并关联原文，建立故事时间线。</div>'}</div></main>`;
}

function graph() {
  return `<main class="feature-page">${pageHeading("知识图谱", "选择一个条目，查看与它相连的人物、事件、伏笔、道具和设定。",
    `<button class="button primary" id="create-entity">${icon("plus", 17)}添加条目</button>`)}
    ${state.knowledge.length ? `<section class="graph-card">
    <label class="field graph-select">中心条目<select id="graph-center">${options(state.knowledge.map(item => [item.id, `${kinds[item.kind]} · ${item.title}`]), state.graphFocus)}</select></label>
      <div id="graph-nodes"></div></section>` : '<div class="empty-card">创建知识条目并添加关联后，图谱会显示它们之间的关系。</div>'}</main>`;
}

function bindGraph() {
  const select = $("#graph-center");
  if (!select) return;
  function draw() {
    state.graphFocus = select.value;
    const center = state.knowledge.find(item => item.id === select.value);
    const neighbors = new Set(center.links);
    for (const item of state.knowledge) if (item.links.includes(center.id)) neighbors.add(item.id);
    for (const edge of state.relations?.relationships || []) {
      if (edge.identity_conflict) continue;
      const actors = [edge.source.id, edge.target.id].filter(Boolean);
      const records = edge.timeline.filter(entry => !entry.stale).map(entry => entry.entry_id);
      if (!records.length) continue;
      if (actors.includes(center.id) || records.includes(center.id)) {
        for (const id of [...actors, ...records]) if (id !== center.id) neighbors.add(id);
      }
    }
    for (const secret of state.relations?.secrets || []) {
      for (const entry of secret.observations) {
        if (entry.stale || !entry.person.id) continue;
        if (entry.person.id === center.id) neighbors.add(entry.entry_id);
        if (entry.entry_id === center.id) neighbors.add(entry.person.id);
      }
    }
    const links = state.knowledge.filter(item => neighbors.has(item.id));
    const node = (item, middle) => `<button class="graph-node ${middle ? "middle" : ""}" data-node="${item.id}"><small>${kinds[item.kind]}</small><strong>${e(item.title)}</strong></button>`;
    $("#graph-nodes").innerHTML = `<div class="graph-center">${node(center, true)}</div>
      ${links.length ? `<div class="graph-links">${links.map(item => node(item, false)).join("")}</div>` : '<p class="muted graph-empty">该条目还没有关联。</p>'}`;
    for (const button of all("[data-node]")) button.onclick = () => {
      if (button.dataset.node === select.value) return editKnowledge(center);
      select.value = button.dataset.node;
      draw();
    };
  }
  select.onchange = draw;
  draw();
}

window.addEventListener("keydown", event => {
  if (!(event.ctrlKey || event.metaKey)) return;
  if (event.key.toLowerCase() === "s") {
    event.preventDefault();
    flush().catch(error => toast(error.message, true));
  } else if (event.key.toLowerCase() === "k") {
    event.preventDefault();
    search();
  }
});
window.addEventListener("beforeunload", event => {
  if (state.chapter && state.chapter.text !== state.text) { event.preventDefault(); event.returnValue = ""; }
});

if (location.protocol === "studio:") window.novelStudioFlush = flush;

async function start() {
  try {
    [state.projects, state.settings] = await Promise.all([api("/projects"), api("/settings"), skills.load()]);
    const last = state.projects.find(item => item.id === store("current-project")) || state.projects[0];
    if (last) await openProject(last.id);
    else render();
  } catch (error) {
    app.innerHTML = `<div class="blank"><h1>无法打开工作台</h1><p>${e(error.message)}</p><button class="button primary" id="retry">重试</button></div>`;
    app.setAttribute("aria-busy", "false");
    click("retry", start);
  }
}
start();
