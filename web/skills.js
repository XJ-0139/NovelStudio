import { $, all, icon, escapeHtml as e, options, decode, markdown, localDate } from "/ui.js";

const kinds = { skill: "技能", agent: "Agent 指南" };
const fileTypes = ".md,.markdown,.txt,.json,.yaml,.yml";
const textFile = /\.(md|markdown|txt|json|yaml|yml)$/i;
const documentLimit = 32_000;
const referenceLimit = 12;
const selectionLimit = 6;
const contextLimit = 64_000;
const format = value => Number(value || 0).toLocaleString("zh-CN");

function sourceLabel(record) {
  return record.source === "builtin" ? "内置" : "本地";
}

function defaultFilename(kind) {
  return kind === "agent" ? "AGENTS.md" : "SKILL.md";
}

function characters(content) {
  return [...content].length;
}

async function readDocument(file) {
  if (!textFile.test(file.name)) throw new Error(`${file.name} 不是支持的文本格式。`);
  if (file.size > documentLimit * 4 + 4) throw new Error(`${file.name} 超过单个技能的长度限制。`);
  let content;
  try { content = (await decode(file)).replace(/\r\n?/g, "\n"); }
  catch { throw new Error(`无法读取 ${file.name} 的文本编码。`); }
  if (content.includes("\0")) throw new Error(`${file.name} 包含无效字符，请尝试另存为 UTF-8。`);
  return content;
}

function validateDocuments(content, references) {
  if (!content.trim()) throw new Error("请提供主文档内容。");
  if (references.length > referenceLimit) throw new Error(`每项技能最多添加 ${referenceLimit} 份参考资料。`);
  if (characters(content) + references.reduce((count, file) => count + characters(file.content), 0) > documentLimit) {
    throw new Error(`主文档与参考资料合计最多 ${format(documentLimit)} 字符。`);
  }
}

function kindSelect(value) {
  return `<label class="field">文档类型<select name="kind">${options(Object.entries(kinds), value)}</select></label>`;
}

function fileInput(label, name, multiple = false) {
  return `<label class="field">${label}<input name="${name}" type="file" accept="${fileTypes}"${multiple ? " multiple" : ""}></label>`;
}

function folderDocuments(files) {
  return files.filter(file => file.name && textFile.test(file.name)).map(file => ({
    file, path: file.webkitRelativePath?.split("/").slice(1).join("/") || file.name,
  })).sort((first, second) => first.path.localeCompare(second.path, "zh-CN", { numeric: true }));
}

export function createSkillLibrary({ state, api, click, modal, form, field, area, toast, render }) {
  const dialog = $("#dialog");
  const chosen = new Map();
  let projectId;
  let records = [];
  let loadRequest = 0;
  let detailRequest = 0;
  let query = "";
  let source = "active";
  let kind = "all";

  async function load() {
    const request = ++loadRequest;
    const latest = await api("/skills");
    if (request === loadRequest) records = latest;
    return records;
  }

  function card(record) {
    const label = kinds[record.kind] || "文档";
    return `<button type="button" class="skill-card" data-skill-id="${e(record.id)}">
      <span class="skill-card-top">
        <span class="feature-icon">${icon(record.kind === "agent" ? "book" : "spark", 20)}</span>
        <span class="skill-tags"><span>${label}</span><span>${sourceLabel(record)}</span>${record.archived ? "<span>已归档</span>" : ""}</span>
      </span>
      <strong>${e(record.title)}</strong>
      ${record.description ? `<span class="skill-card-description">${e(record.description)}</span>` : ""}
      <span class="skill-card-foot"><span>${e(record.filename)} · ${format(record.doc_count)} 份文档</span>${icon("chevron", 16)}</span>
    </button>`;
  }

  function cards() {
    const term = query.trim().toLocaleLowerCase();
    const matches = records.filter(record => (source === "archived" ? record.archived
      : !record.archived && (source === "active" || record.source === source))
      && (kind === "all" || record.kind === kind)
      && [record.title, record.description, record.filename].some(value => String(value || "").toLocaleLowerCase().includes(term)));
    return `<p class="skill-match" role="status">共 ${format(matches.length)} 项</p>
      ${matches.length ? `<div class="skill-grid">${matches.map(card).join("")}</div>`
        : `<div class="empty-card">${source === "archived" && !term ? "暂无归档文档。" : "当前筛选条件没有匹配的文档。"}</div>`}`;
  }

  function page() {
    return `<main class="feature-page skill-page">
      <header class="feature-heading"><div><h1>技能库</h1><p>管理写作与分析任务可选用的技能和 Agent 指南。</p></div>
        <button type="button" class="button primary" id="skill-import">${icon("upload", 17)}导入文档</button>
      </header>
      <section class="skill-toolbar" aria-label="技能库筛选">
        <div class="skill-source-tabs" aria-label="文档来源">${[["active", "全部"], ["builtin", "内置"], ["custom", "本地"], ["archived", "归档"]]
          .map(([key, label]) => `<button type="button" data-skill-source="${key}" aria-pressed="${source === key}">${label}</button>`).join("")}
        </div>
        <div class="skill-toolbar-fields">
          <label class="field">文档类型<select id="skill-kind-filter">${options([["all", "全部类型"], ...Object.entries(kinds)], kind)}</select></label>
          <label class="field">搜索文档<input id="skill-search" type="search" value="${e(query)}" placeholder="标题、简介、文件名"></label>
        </div>
      </section>
      <section id="skill-card-results" aria-label="技能文档列表">${cards()}</section>
    </main>`;
  }

  function bindCards() {
    for (const item of all("[data-skill-id]")) {
      item.onclick = () => show(item.dataset.skillId).catch(error => toast(error.message, true));
    }
  }

  function updateCards() {
    const results = $("#skill-card-results");
    if (!results) return;
    results.innerHTML = cards();
    bindCards();
  }

  function bind() {
    if (!$("#skill-card-results")) return;
    click("skill-import", importSkill);
    $("#skill-search").oninput = event => { query = event.target.value; updateCards(); };
    $("#skill-kind-filter").onchange = event => { kind = event.target.value; updateCards(); };
    for (const tab of all("[data-skill-source]")) tab.onclick = () => {
      source = tab.dataset.skillSource;
      for (const other of all("[data-skill-source]")) other.setAttribute("aria-pressed", String(other === tab));
      updateCards();
    };
    bindCards();
  }

  function metadataFields(record) {
    return kindSelect(record.kind) + field("文档名称", "title", record.title || "", 'maxlength="120" placeholder="留空可从主文档提取"')
      + area("简介", "description", record.description || "", 'maxlength="500" placeholder="说明适用任务和用法"');
  }

  function referenceEditor(references) {
    if (!references.length) return "";
    return `<fieldset class="skill-ref-editor"><legend>已有参考资料</legend>${references.map((document, index) =>
      `<details><summary>${e(document.path)}</summary><div class="form-stack">
        ${field("文件名或相对路径", `ref-path-${index}`, document.path, 'maxlength="240"')}
        ${area("文档内容", `ref-text-${index}`, document.content, `maxlength="${documentLimit}"`)}
        <label class="checkbox"><input name="remove-ref" type="checkbox" value="${index}">移除此参考资料</label>
      </div></details>`).join("")}</fieldset>`;
  }

  async function collectReferences(values, previous = []) {
    const removed = new Set(values.getAll("remove-ref"));
    const retained = previous.flatMap((_, index) => removed.has(String(index)) ? [] : [{
      path: String(values.get(`ref-path-${index}`) || "").trim(),
      content: String(values.get(`ref-text-${index}`) || ""),
    }]);
    const files = values.getAll("references").filter(file => file.name);
    if (retained.length + files.length > referenceLimit) throw new Error(`每项技能最多添加 ${referenceLimit} 份参考资料。`);
    return retained.concat(await Promise.all(files.map(async file => ({ path: file.name, content: await readDocument(file) }))));
  }

  function formRecord(values, filename, content, references) {
    validateDocuments(content, references);
    const title = String(values.get("title") || "").trim();
    const description = String(values.get("description") || "").trim();
    return { kind: values.get("kind"), filename, content, references, title, description };
  }

  async function refreshAfterChange(message, record) {
    await load();
    if (state.page === "skills") render();
    if (dialog.open) present(record);
    toast(message);
  }

  function importSkill() {
    form("导入技能或 Agent 指南", `<p class="muted">导入主文档后，可为它附加参考资料。文档支持 Markdown、TXT、YAML 和 JSON。</p>
      ${metadataFields({ kind: "skill" })}
      <fieldset class="skill-primary-source"><legend>主文档</legend>
        <div class="skill-source-options"><label class="checkbox"><input name="primary-source" type="radio" value="file" checked>选择文件</label>
          <label class="checkbox"><input name="primary-source" type="radio" value="folder">选择文件夹</label>
          <label class="checkbox"><input name="primary-source" type="radio" value="paste">粘贴文本</label></div>
        <div id="skill-file-fields">${fileInput("主文档文件", "document")}</div>
        <div id="skill-folder-fields" class="form-stack" hidden>
          <label class="field">技能文件夹<input name="directory" type="file" webkitdirectory multiple></label>
          <p class="muted">优先识别 SKILL.md 或 AGENTS.md，参考资料会保留相对路径。</p>
          <div id="skill-folder-documents"></div>
        </div>
        <div id="skill-paste-fields" class="form-stack" hidden>
          ${field("文件名（可选）", "filename", "", 'maxlength="240" placeholder="例如 SKILL.md"')}
          ${area("主文档内容", "content", "", `maxlength="${documentLimit}" spellcheck="false"`)}
        </div>
      </fieldset>
      ${fileInput("另选参考资料（可多选）", "references", true)}
      <p class="muted skill-form-hint">每项可附 ${referenceLimit} 份参考资料，合计最多 ${format(documentLimit)} 字符。</p>`,
    async values => {
      const method = values.get("primary-source");
      const kind = values.get("kind");
      const references = await collectReferences(values);
      let filename, content;
      if (method === "folder") {
        const files = new Map(folderDocuments([...directory.files]).map(item => [item.path, item.file]));
        const primaryPath = values.get("folder-primary");
        if (!files.has(primaryPath)) throw new Error("请选择包含可用文本的技能文件夹。");
        const paths = values.getAll("folder-reference");
        if (paths.length + references.length > referenceLimit) throw new Error(`请选择最多 ${referenceLimit} 份参考资料。`);
        const prefix = primaryPath.slice(0, primaryPath.lastIndexOf("/") + 1);
        filename = primaryPath.slice(prefix.length);
        content = await readDocument(files.get(primaryPath));
        references.push(...await Promise.all(paths.map(async path => ({
          path: path.slice(prefix.length), content: await readDocument(files.get(path)),
        }))));
      } else if (method === "paste") {
        filename = String(values.get("filename") || "").trim() || defaultFilename(kind);
        content = String(values.get("content") || "");
      } else {
        const file = values.get("document");
        if (!file?.name) throw new Error("请选择主文档文件。");
        filename = file.name;
        content = await readDocument(file);
      }
      const saved = await api("/skills", formRecord(values, filename, content, references));
      source = "custom";
      query = "";
      await refreshAfterChange("文档已导入技能库", saved);
    }, "导入");
    dialog.classList.add("wide");
    for (const input of all('[name="primary-source"]', dialog)) input.onchange = () => {
      if (!input.checked) return;
      for (const method of ["file", "paste", "folder"]) {
        const section = $(`#skill-${method}-fields`, dialog);
        section.hidden = method !== input.value;
        for (const control of all("input, select, textarea", section)) control.disabled = section.hidden;
      }
    };
    const autoKind = name => {
      if (/(?:^|\/)AGENTS\.md$/i.test(name || "")) $('[name="kind"]', dialog).value = "agent";
      else if (/(?:^|\/)SKILL\.md$/i.test(name || "")) $('[name="kind"]', dialog).value = "skill";
    };
    $('[name="document"]', dialog).onchange = event => autoKind(event.target.files[0]?.name);
    const directory = $('[name="directory"]', dialog);
    if (!("webkitdirectory" in directory)) {
      $('[name="primary-source"][value="folder"]', dialog).parentElement.hidden = true;
    }
    directory.onchange = () => {
      const files = folderDocuments([...directory.files]);
      const section = $("#skill-folder-documents", dialog);
      if (!files.length) {
        section.innerHTML = '<p class="form-error">文件夹内没有可导入的文本。</p>';
        return;
      }
      const named = files.filter(item => /(?:^|\/)(SKILL|AGENTS)\.md$/i.test(item.path))
        .sort((first, second) => first.path.split("/").length - second.path.split("/").length
          || Number(/SKILL\.md$/i.test(second.path)) - Number(/SKILL\.md$/i.test(first.path)));
      const primary = (named[0] || files[0]).path;
      section.innerHTML = `<label class="field">选择主文档<select name="folder-primary">${options(files.map(item => [item.path, item.path]), primary)}</select></label>
        <div id="skill-folder-references"></div>`;
      const select = $('[name="folder-primary"]', section);
      const showReferences = () => {
        autoKind(select.value);
        const prefix = select.value.slice(0, select.value.lastIndexOf("/") + 1);
        const references = files.filter(item => item.path !== select.value && item.path.startsWith(prefix));
        const list = $("#skill-folder-references", section);
        list.innerHTML = references.length ? `<fieldset class="skill-folder-reference-list"><legend>随主文档导入的参考资料</legend>
          ${references.length > referenceLimit ? `<p class="muted">共有 ${format(references.length)} 份文本，请选最多 ${referenceLimit} 份。</p>` : ""}
          <div>${references.map(item => `<label class="checkbox"><input name="folder-reference" type="checkbox" value="${e(item.path)}"
            ${references.length <= referenceLimit ? "checked" : ""}><span>${e(item.path.slice(prefix.length))}</span></label>`).join("")}</div></fieldset>`
          : '<p class="muted">此主文档所在目录没有其他文字资料。</p>';
      };
      select.onchange = showReferences;
      showReferences();
    };
  }

  function edit(record) {
    const references = record.references || [];
    form("编辑技能文档", metadataFields(record)
      + field("主文档文件名", "filename", record.filename, 'required maxlength="240"')
      + area("主文档内容", "content", record.content, `required maxlength="${documentLimit}" spellcheck="false"`)
      + referenceEditor(references)
      + fileInput("新增参考资料（可多选）", "references", true), async values => {
      const next = formRecord(values, String(values.get("filename") || "").trim(),
        String(values.get("content") || ""), await collectReferences(values, references));
      const saved = await api(`/skills/${record.id}`, { ...next, revision: record.revision });
      await refreshAfterChange("技能文档已保存", saved);
    });
    dialog.classList.add("wide");
  }

  function archive(record) {
    const archived = !record.archived;
    modal(archived ? "归档文档" : "恢复文档",
      `<p><strong>${e(record.title)}</strong></p><p>${archived
        ? "归档会从任务选择器移除此文档。之后可在技能库的「归档」中恢复。"
        : "恢复后，可以在分析和正文改写任务中重新选择此文档。"}</p>
      <p id="skill-archive-error" class="form-error" role="alert"></p>`,
    `<button type="button" class="button secondary" id="skill-action-back">返回文档</button>
      <button type="button" class="button primary" id="skill-action-archive">${archived ? "确认归档" : "恢复文档"}</button>`);
    click("skill-action-back", () => present(record));
    click("skill-action-archive", async () => {
      const button = $("#skill-action-archive");
      button.disabled = true;
      try {
        const saved = await api(`/skills/${record.id}/archive`, { archived });
        await refreshAfterChange(archived ? "文档已归档" : "文档已恢复", saved);
      } catch (error) {
        const message = $("#skill-archive-error");
        if (message) message.textContent = error.message;
        else toast(error.message, true);
      } finally { button.disabled = false; }
    });
  }

  function clone(record) {
    form("复制为本地文档", `<p class="muted">复制后的主文档和参考资料都可编辑。</p>
      ${field("副本名称", "title", `${record.title.slice(0, 112)}（副本）`, 'required maxlength="120"')}`,
    async values => {
      const saved = await api(`/skills/${record.id}/clone`, { title: values.get("title") });
      source = "custom";
      query = "";
      await refreshAfterChange("已创建本地副本", saved);
    }, "创建副本");
  }

  function present(record) {
    const documents = [{ path: record.filename, content: record.content }, ...(record.references || [])];
    let documentIndex = 0;
    let raw = false;
    const builtin = record.source === "builtin";
    modal(record.title, `<div class="skill-detail">
      <div class="skill-detail-meta"><span>${kinds[record.kind] || "文档"}</span><span>${sourceLabel(record)}${builtin ? " · 只读" : ""}</span>
        ${record.archived ? "<span>已归档</span>" : ""}
        <span>${format(record.size)} 字符</span>${record.updated ? `<span>更新于 ${localDate(record.updated)}</span>` : ""}</div>
      ${record.description ? `<p class="skill-detail-description">${e(record.description)}</p>` : ""}
      <div class="skill-preview-toolbar">
        <label class="field">预览文档<select id="skill-preview-document">${options(documents.map((document, index) =>
          [String(index), index === 0 ? `主文档 · ${document.path}` : `参考资料 · ${document.path}`]), "0")}</select></label>
        <div class="segmented" id="skill-preview-mode"><button type="button" id="skill-reading" class="current" aria-pressed="true">阅读</button>
          <button type="button" id="skill-raw-source" aria-pressed="false">原文</button></div>
      </div>
      <div class="skill-document" id="skill-preview-content" aria-label="文档内容"></div>
    </div>`, `<div class="skill-detail-buttons">
      ${builtin ? '<button type="button" class="button primary" id="skill-clone">复制为本地</button>'
        : `<button type="button" class="button secondary" id="skill-archive">${record.archived ? "恢复文档" : "归档"}</button>
          <button type="button" class="button primary" id="skill-edit">${icon("pen", 16)}编辑</button>`}
    </div>`, true);
    function display() {
      const document = documents[documentIndex];
      const isMarkdown = /\.(md|markdown)$/i.test(document.path);
      $("#skill-preview-mode", dialog).hidden = !isMarkdown;
      $("#skill-reading", dialog).classList.toggle("current", !raw);
      $("#skill-raw-source", dialog).classList.toggle("current", raw);
      $("#skill-reading", dialog).setAttribute("aria-pressed", String(!raw));
      $("#skill-raw-source", dialog).setAttribute("aria-pressed", String(raw));
      const body = $("#skill-preview-content", dialog);
      body.innerHTML = isMarkdown && !raw ? `<article class="skill-markdown">${markdown(document.content) || "<p>文档为空。</p>"}</article>`
        : `<pre>${e(document.content) || "文档为空。"}</pre>`;
      body.scrollTop = 0;
    }
    $("#skill-preview-document", dialog).onchange = event => { documentIndex = Number(event.target.value); display(); };
    click("skill-reading", () => { raw = false; display(); });
    click("skill-raw-source", () => { raw = true; display(); });
    click("skill-edit", () => edit(record));
    click("skill-archive", () => archive(record));
    click("skill-clone", () => clone(record));
    display();
  }

  async function show(id) {
    const serial = ++detailRequest;
    const record = await api(`/skills/${id}`);
    if (serial === detailRequest && state.page === "skills") present(record);
  }

  function activeSelections(scope) {
    if (state.project?.id !== projectId) {
      projectId = state.project?.id;
      chosen.clear();
    }
    if (!chosen.has(scope)) chosen.set(scope, new Set());
    const picks = chosen.get(scope);
    const allowed = new Set(records.filter(record => !record.archived).map(record => record.id));
    for (const id of picks) if (!allowed.has(id)) picks.delete(id);
    return picks;
  }

  function selected(scope) {
    const byId = new Map(records.map(record => [record.id, record]));
    return [...activeSelections(scope)].map(id => ({ id, revision: byId.get(id).revision }));
  }

  function describe(scopeOrReferences) {
    const references = Array.isArray(scopeOrReferences) ? scopeOrReferences : selected(scopeOrReferences);
    if (!references.length) return "";
    const byId = new Map(records.map(record => [record.id, record]));
    const labels = references.map(reference => {
      const record = byId.get(reference.id);
      return `<li>${e(reference.title || record?.title || reference.id)}${record?.doc_count ? ` · ${format(record.doc_count)} 份文档` : ""}</li>`;
    }).join("");
    return `<section class="skill-send-summary"><strong>提供给模型的技能与 Agent 指南</strong>
      <ul>${labels}</ul><p>包含所选主文档及其参考资料。</p></section>`;
  }

  function picker(scope) {
    const available = records.filter(record => !record.archived);
    const picks = activeSelections(scope);
    const names = [...picks].map(id => available.find(record => record.id === id)?.title).filter(Boolean);
    return `<details class="skill-picker" id="skill-picker-${e(scope)}">
      <summary>${icon("book", 15)}<span>技能与 Agent 指南</span><small data-selection-summary>${picks.size ? `已选 ${picks.size}` : "可选"}</small>
        <span class="skill-selection-names" data-selection-names ${names.length ? "" : "hidden"}>${e(names.join("、"))}</span></summary>
      <div class="skill-picker-content">
        ${available.length ? `<div class="skill-picker-list">${available.map(record =>
          `<label class="checkbox"><input type="checkbox" value="${e(record.id)}"${picks.has(record.id) ? " checked" : ""}>
          <span>${e(record.title)}<small>${kinds[record.kind] || "文档"} · ${sourceLabel(record)} · ${format(record.size)} 字符</small></span></label>`).join("")}</div>
          <p class="skill-picker-hint">所选文档用于本次任务的模型提示。</p>`
          : '<p class="muted">可在技能库导入文档。</p>'}
        <p class="form-error" data-selection-error role="alert"></p>
      </div>
    </details>`;
  }

  function bindPicker(scope, onChange) {
    const root = document.getElementById(`skill-picker-${scope}`);
    if (!root) return;
    const picks = activeSelections(scope);
    const byId = new Map(records.map(record => [record.id, record]));
    const summary = $("[data-selection-summary]", root);
    const names = $("[data-selection-names]", root);
    const notice = $("[data-selection-error]", root);
    for (const box of all('input[type="checkbox"]', root)) box.onchange = () => {
      if (box.checked) {
        const total = [...picks, box.value].reduce((size, id) => size + Number(byId.get(id)?.size || 0), 0);
        if (picks.size >= selectionLimit || total > contextLimit) {
          box.checked = false;
          notice.textContent = `单个任务最多选择 ${selectionLimit} 项、合计 ${format(contextLimit)} 字符。`;
          return;
        }
        picks.add(box.value);
      } else picks.delete(box.value);
      notice.textContent = "";
      summary.textContent = picks.size ? `已选 ${picks.size}` : "可选";
      names.hidden = !picks.size;
      names.textContent = [...picks].map(id => byId.get(id).title).join("、");
      if (onChange) onChange(selected(scope));
    };
  }

  return { load, page, bind, picker, selected, bindPicker, describe };
}
