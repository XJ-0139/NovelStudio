import { $, all, icon, escapeHtml as e, options, localDate, jobStates } from "/ui.js";

const analysisTypes = {
  foreshadowing: { name: "伏笔分析", icon: "flag", detail: "查找伏笔的埋设、强化与回收，关联分散在不同章节的线索。" },
  relationship: { name: "人物关系推理", icon: "users", detail: "梳理人物之间的关系、转折和动机，区分正文事实与推断。" },
  knowledge_gap: { name: "人物信息差", icon: "eye", detail: "以具体秘密为线索，跟踪人物何时知情、怀疑或受误导。" },
  character: { name: "人物提取", icon: "users", detail: "提取人物、身份与可追溯的性格或动机证据。" },
  event: { name: "时间线分析", icon: "clock", detail: "提取带有原文证据的事件，梳理发生时间与叙事顺序。" },
  setting: { name: "设定与剧情检查", icon: "book", detail: "核对设定一致性，并指出可在原文定位的因果疑点。" },
  outline: { name: "大纲梳理", icon: "align", detail: "提炼章节功能、关键转折和因果链，区分已有结构与修订建议。" },
  design: { name: "情节设计", icon: "graph", detail: "从人物目标、场景限制和既有伏笔出发，提出可选的情节方案。" },
};
const statusFilters = { all: "全部", active: "执行中", review: "可审核", problem: "失败或取消" };
const decisionLabels = { accepted: "已确认", rejected: "已驳回", pending: "待审核" };
const progressLabels = { queued: "等待执行", extract: "逐批提取", merge: "跨批汇总", complete: "处理结束" };
const knowledgeLabels = { knows: "知情", suspects: "怀疑", misled: "受误导", unaware: "不知情", unknown: "原文未确定" };
const certaintyLabels = { explicit: "原文明确", inferred: "有证据的推断" };
const active = job => job.status === "queued" || job.status === "running";
const typeName = kind => analysisTypes[kind]?.name || (kind === "rewrite" ? "正文改写" : "分析任务");
const number = value => (Number(value) || 0).toLocaleString("zh-CN");
const resultCount = entry => entry.evidence?.length || 0;

function duration(seconds) {
  seconds = Math.max(0, Math.floor(Number(seconds)));
  return seconds >= 60 ? `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒` : `${seconds} 秒`;
}

function elapsed(job) {
  const start = Date.parse(job.started || job.started_at);
  const finish = Date.parse(job.finished || job.finished_at);
  if (Number.isFinite(start) && (Number.isFinite(finish) || active(job))) {
    return duration(((Number.isFinite(finish) ? finish : Date.now()) - start) / 1000);
  }
  return "";
}

function statusTag(job) {
  const status = ["queued", "running", "succeeded", "failed", "cancelled"].includes(job.status) ? job.status : "";
  return `<span class="job-state ${status}">${jobStates[job.status] || "未知状态"}</span>`;
}

function describeScope(scope = [], limit = 3) {
  const labels = scope.slice(0, limit).map(chapter => {
    const part = chapter.parts > 1 ? `（片段 ${number(chapter.part)}/${number(chapter.parts)}）` : "";
    return `${chapter.title}${part}`;
  });
  return labels.join("、") + (scope.length > limit ? `等 ${number(scope.length)} 章` : "");
}

function progressBar(job, compact = false) {
  const progress = job.progress;
  if (job.mode !== "batch" || !progress?.total) return "";
  const label = progressLabels[progress.phase] || "处理批次";
  const count = `${number(progress.completed)} / ${number(progress.total)} 批`;
  return `<span class="analysis-progress${compact ? " compact" : ""}">
    <span><span>${label}</span><span>${count}${progress.failed ? ` · ${number(progress.failed)} 批失败` : ""}</span></span>
    <progress aria-label="${label}" aria-valuetext="${count}" max="${Number(progress.total)}" value="${Number(progress.completed) || 0}"></progress>
  </span>`;
}

function referenceLinks(indexes = []) {
  return indexes.map(index => Number.isInteger(index) && index >= 0
    ? `<button type="button" class="chip" data-analysis-reference="${index}">证据 ${index + 1}</button>` : "").join("");
}

export function structuredDetails(entry) {
  const details = entry?.details;
  if (!details) return "";
  if (Array.isArray(details.changes)) {
    return `<section class="analysis-details"><h3>关系变化</h3>
      <div class="analysis-direction"><strong>${e(details.source)}</strong>${icon("arrow", 18)}<strong>${e(details.target)}</strong></div>
      <ol class="analysis-observations">${details.changes.map(change => `<li>
        <div class="analysis-observation-title"><strong>${e(change.before || "关系未明确")} ${icon("arrow", 14)} ${e(change.after || "关系未明确")}</strong>
        <span>${certaintyLabels[change.certainty] || ""}</span></div>
        ${change.reason ? `<p>${e(change.reason)}</p>` : ""}
        <div class="analysis-references">${referenceLinks(change.evidence_indexes)}</div>
      </li>`).join("")}</ol></section>`;
  }
  if (Array.isArray(details.observations)) {
    return `<section class="analysis-details"><h3>人物知情状态</h3>
      <p class="analysis-secret">${e(details.secret)}</p>
      <ol class="analysis-observations">${details.observations.map(observation => `<li>
        <div class="analysis-observation-title"><strong>${e(observation.person)} · ${knowledgeLabels[observation.state] || e(observation.state)}</strong>
        <span>${certaintyLabels[observation.certainty] || ""}</span></div>
        ${observation.reason ? `<p>${e(observation.reason)}</p>` : ""}
        <div class="analysis-references">${referenceLinks(observation.evidence_indexes)}</div>
      </li>`).join("")}</ol></section>`;
  }
  return "";
}

export function createAnalysisCenter({ state, api, path, flush, click, modal, form, field, area,
  toast, showRewrite, bindEvidence, evidenceList, skills }) {
  const dialog = $("#dialog");
  let draftProject = null;
  let draft;
  let listing = [];
  let filter = "all";
  let selectedChapterQuery = "";
  let planning = false;
  let polling = false;
  let detailId = null;
  let detailSnapshot = "";

  function prepareDraft() {
    const project = state.project;
    if (draftProject === project.id) return;
    if (draftProject !== null) listing = [];
    draftProject = project.id;
    filter = "all";
    selectedChapterQuery = "";
    detailId = null;
    const first = state.chapter?.id || project.chapters[0]?.id;
    draft = { kind: "foreshadowing", provider: "", mode: "auto", chapters: new Set(first ? [first] : []) };
  }

  async function load() {
    prepareDraft();
    const project = state.project.id;
    const latest = await api(path("/jobs"));
    if (state.project?.id === project) listing = latest;
  }

  function chapterOptions() {
    const query = selectedChapterQuery.trim().toLocaleLowerCase();
    const project = state.project;
    const sections = project.volumes.map(volume => {
      const chapters = project.chapters.filter(item => item.volume_id === volume.id && item.title.toLocaleLowerCase().includes(query));
      if (!chapters.length) return "";
      return `<section class="analysis-volume"><h4>${e(volume.title)}</h4>${chapters.map(chapter =>
        `<label class="checkbox"><input type="checkbox" name="analysis-chapter" value="${e(chapter.id)}"
          ${draft.chapters.has(chapter.id) ? "checked" : ""}><span>${e(chapter.title)}</span></label>`).join("")}</section>`;
    }).join("");
    return sections || '<p class="muted">没有匹配的章节。</p>';
  }

  function taskRows() {
    const matches = job => filter === "all" || (filter === "active" && active(job))
      || (filter === "review" && job.status === "succeeded" && !job.stale
        && (job.pending_count > 0 || (job.pending_count == null && !job.decisions?.rewrite)))
      || (filter === "problem" && (job.status === "failed" || job.status === "cancelled"));
    const visible = listing.filter(matches);
    if (!visible.length) {
      const title = listing.length ? "没有符合筛选条件的任务" : "还没有分析任务";
      return `<div class="analysis-empty"><span class="feature-icon">${icon("spark", 21)}</span><strong>${title}</strong>
        ${listing.length ? "" : "<p>选择分析类型和章节后，任务进度和审核结果会显示在这里。</p>"}</div>`;
    }
    return `<div class="analysis-task-list">${visible.map(job => `<button type="button" class="analysis-task" data-analysis-job="${e(job.id)}">
      <span class="feature-icon">${icon(analysisTypes[job.kind]?.icon || "pen", 18)}</span>
      <span class="analysis-task-content"><strong>${typeName(job.kind)}${job.provider === "example" ? " · 示例" : ""}</strong>
        <small title="${e(describeScope(job.scope, 8))}">${e(describeScope(job.scope, 2)) || "章节"} · ${localDate(job.created)}</small>
        ${job.stale ? '<small class="analysis-outdated">正文已更新</small>'
          : job.pending_count > 0 ? `<small>${number(job.pending_count)} 条候选待审核</small>` : ""}
        ${job.error ? `<small class="analysis-error">${e(job.error)}</small>` : ""}
        ${progressBar(job, true)}</span>
      <span class="analysis-task-end">${statusTag(job)}${icon("chevron", 15)}</span>
    </button>`).join("")}</div>`;
  }

  function page() {
    prepareDraft();
    const models = state.settings.providers.map(model => [model.id, model.name]);
    const chapters = state.project.chapters;
    return `<main class="feature-page analysis-page">
      <header class="feature-heading"><div><h1>AI 分析中心</h1><p>沿章节整理故事线索，核对原文后确认模型的发现。</p></div></header>
      <div class="analysis-workspace">
        <section class="analysis-card analysis-compose" aria-labelledby="analysis-compose-title">
          <div class="analysis-card-heading"><span class="feature-icon">${icon("spark", 20)}</span><div><h2 id="analysis-compose-title">发起分析</h2><p>选择分析目标和正文范围</p></div></div>
          <form id="analysis-compose-form" class="form-stack">
            <label class="field">分析类型<select id="analysis-kind">${options(Object.entries(analysisTypes).map(([key, type]) => [key, type.name]), draft.kind)}</select></label>
            <p class="analysis-hint muted" id="analysis-type-hint">${e(analysisTypes[draft.kind].detail)}</p>
            <label class="field">模型服务<select id="analysis-model">${options(models, draft.provider || state.settings.default)}</select></label>
            ${skills.picker("analysis")}
            <fieldset class="analysis-mode"><legend>处理方式</legend>
              <label class="checkbox"><input type="radio" name="analysis-mode" value="auto" ${draft.mode === "auto" ? "checked" : ""}><span><strong>自动</strong><small>根据正文长度选择处理方式</small></span></label>
              <label class="checkbox"><input type="radio" name="analysis-mode" value="batch" ${draft.mode === "batch" ? "checked" : ""}><span><strong>跨批分析</strong><small>分批提取线索，再汇总跨章节关联</small></span></label>
            </fieldset>
            <fieldset class="analysis-scope"><legend>章节范围</legend>
              ${chapters.length ? `<div class="analysis-scope-actions"><span id="analysis-chapter-count" aria-live="polite"></span>
                <div><button type="button" class="button bare" id="analysis-current">当前章</button><button type="button" class="button bare" id="analysis-all">全选</button><button type="button" class="button bare" id="analysis-clear">清空</button></div></div>
                ${chapters.length > 8 ? '<input type="search" class="analysis-chapter-search" id="analysis-chapter-search" placeholder="筛选章节标题" aria-label="筛选章节标题" autocomplete="off">' : ""}
                <div class="analysis-chapters" id="analysis-chapters">${chapterOptions()}</div>` : '<p class="muted">导入文稿或新建章节后即可运行分析。</p>'}
            </fieldset>
            <p id="analysis-plan-error" class="form-error" role="alert"></p>
            <button type="submit" class="button primary" id="analysis-preview" ${chapters.length ? "" : "disabled"}>${icon("eye", 17)}预览分析计划</button>
          </form>
        </section>
        <section class="analysis-card analysis-queue" aria-labelledby="analysis-queue-title">
          <div class="analysis-card-heading"><span class="feature-icon">${icon("clock", 20)}</span><div><h2 id="analysis-queue-title">任务记录</h2><p>查看进度与候选结论</p></div>
            <button class="icon-button" type="button" id="analysis-refresh" aria-label="刷新任务" title="刷新任务">${icon("refresh", 16)}</button></div>
          <div class="analysis-filters" aria-label="任务筛选">${Object.entries(statusFilters).map(([key, label]) =>
            `<button type="button" aria-pressed="${filter === key}" data-analysis-filter="${key}">${label}</button>`).join("")}</div>
          <div id="analysis-job-list">${taskRows()}</div>
        </section>
      </div>
    </main>`;
  }

  function bindTasks() {
    for (const button of all("[data-analysis-job]")) button.onclick = () => {
      inspectJob(button.dataset.analysisJob).catch(error => toast(error.message, true));
    };
  }

  function updateTaskList() {
    const list = $("#analysis-job-list");
    if (!list) return;
    list.innerHTML = taskRows();
    bindTasks();
  }

  function bindChapterOptions() {
    const summary = $("#analysis-chapter-count");
    if (!summary) return;
    function updateCount() {
      summary.textContent = `已选 ${number(draft.chapters.size)} 章`;
      $("#analysis-preview").disabled = planning || !draft.chapters.size;
    }
    for (const box of all('[name="analysis-chapter"]')) box.onchange = () => {
      if (box.checked) draft.chapters.add(box.value);
      else draft.chapters.delete(box.value);
      updateCount();
    };
    updateCount();
  }

  function updateChapterOptions() {
    if (!$("#analysis-chapters")) return;
    $("#analysis-chapters").innerHTML = chapterOptions();
    bindChapterOptions();
  }

  function bind() {
    const composer = $("#analysis-compose-form");
    if (!composer) return;
    skills.bindPicker("analysis");
    $("#analysis-kind").onchange = event => {
      draft.kind = event.target.value;
      $("#analysis-type-hint").textContent = analysisTypes[draft.kind].detail;
    };
    $("#analysis-model").onchange = event => { draft.provider = event.target.value; };
    for (const box of all('[name="analysis-mode"]')) box.onchange = () => { if (box.checked) draft.mode = box.value; };
    const search = $("#analysis-chapter-search");
    if (search) {
      search.value = selectedChapterQuery;
      search.oninput = () => { selectedChapterQuery = search.value; updateChapterOptions(); };
    }
    bindChapterOptions();
    click("analysis-current", () => {
      const chapter = state.chapter?.id || state.project.chapters[0]?.id;
      draft.chapters = new Set(chapter ? [chapter] : []);
      updateChapterOptions();
    });
    click("analysis-all", () => {
      draft.chapters = new Set(state.project.chapters.map(chapter => chapter.id));
      updateChapterOptions();
    });
    click("analysis-clear", () => { draft.chapters.clear(); updateChapterOptions(); });
    click("analysis-refresh", async () => { await load(); updateTaskList(); });
    for (const button of all("[data-analysis-filter]")) button.onclick = () => {
      filter = button.dataset.analysisFilter;
      for (const other of all("[data-analysis-filter]")) other.setAttribute("aria-pressed", String(other === button));
      updateTaskList();
    };
    bindTasks();
    composer.onsubmit = async event => {
      event.preventDefault();
      if (planning || !draft.chapters.size) return;
      const notice = $("#analysis-plan-error");
      const button = $("#analysis-preview");
      const project = state.project;
      const request = { kind: draft.kind, mode: draft.mode, provider: draft.provider || state.settings.default, skills: skills.selected("analysis"),
        chapters: project.chapters.filter(chapter => draft.chapters.has(chapter.id)).map(chapter => chapter.id) };
      planning = true;
      button.disabled = true;
      notice.textContent = "";
      try {
        await flush();
        if (state.project?.id !== project.id || state.page !== "analysis") return;
        const plan = await api(`/projects/${project.id}/jobs/plan`, request);
        if (state.project?.id === project.id && state.page === "analysis") showPlan(project.id, request, plan);
      } catch (error) { notice.textContent = error.message; }
      finally {
        planning = false;
        button.disabled = !draft.chapters.size;
      }
    };
  }

  function batchList(batches = [], withStatus = false) {
    if (!batches.length) return "";
    return `<ol class="analysis-batches">${batches.map(batch => `<li>
      <div><strong>第 ${number(batch.index)} 批</strong><span>${e(describeScope(batch.scope, batch.scope?.length))}</span>
      ${withStatus && batch.error ? `<small class="analysis-error">${e(batch.error)}</small>` : ""}</div>
      ${withStatus ? statusTag(batch) : ""}</li>`).join("")}</ol>`;
  }

  function showPlan(projectId, request, plan) {
    const model = state.settings.providers.find(item => item.id === request.provider);
    const batch = plan.mode === "batch";
    const summary = batch
      ? (plan.merge ? "模型逐批提取候选，汇总阶段提交候选和关联原文摘录。" : "模型处理计划中的正文批次。")
      : "模型一次处理所选章节的全文和段落定位。";
    modal("确认分析计划", `<div class="notice">${icon("shield", 20)}<div>
      <strong>${e(model?.name || request.provider)}${model?.model ? ` · ${e(model.model)}` : ""}</strong>
      <p>${model?.external ? "所列正文将发送至模型服务。" : "所列正文将交给本机分析服务。"}${summary}</p>
      ${model?.url ? `<small class="analysis-destination">${e(model.url)}</small>` : ""}
      </div></div>
      <div class="analysis-plan-summary"><div><small>分析类型</small><strong>${typeName(request.kind)}</strong></div>
      <div><small>正文范围（含空白）</small><strong>${number(request.chapters.length)} 章 · ${number(plan.characters)} 字符</strong></div>
      <div><small>处理方式</small><strong>${batch ? `跨批 · ${number(plan.total)} 批` : "单次分析"}</strong></div></div>
      ${skills.describe(request.skills)}
      ${batchList(plan.batches)}
      <p id="analysis-run-error" class="form-error" role="alert"></p>`,
    `<button type="button" class="button secondary" id="analysis-plan-back">返回修改</button>
      <button type="button" class="button primary" id="analysis-run">${icon("spark", 17)}确认并运行</button>`);
    click("analysis-plan-back", () => dialog.close());
    click("analysis-run", async () => {
      const button = $("#analysis-run");
      const error = $("#analysis-run-error");
      button.disabled = true;
      try {
        const job = await api(`/projects/${projectId}/jobs`, {
          ...request, mode: plan.mode, revisions: plan.revisions, consent: true,
          provider_selection: { model: model.model, url: model.url },
        });
        dialog.close();
        toast("分析任务已提交");
        if (state.project?.id === projectId && state.page === "analysis") {
          await load();
          updateTaskList();
          await inspectJob(job.id);
        }
      } catch (problem) {
        if (dialog.open && error.isConnected) error.textContent = problem.message;
        else toast(problem.message, true);
      } finally { button.disabled = false; }
    });
  }

  function findingRows(job) {
    const findings = job.result?.findings;
    if (!Array.isArray(findings)) return "";
    if (!findings.length) return '<p class="analysis-notice muted">本次未找到可引用的候选结论。</p>';
    const pending = findings.filter(item => !job.decisions?.[item.id]).length;
    return `<section class="analysis-candidates"><h3>候选结论 <small>${pending} 条待审核 / ${findings.length} 条</small></h3>
      <div class="list">${findings.map(entry => {
        const decision = job.decisions?.[entry.id] || "pending";
        return `<button type="button" class="list-row" data-analysis-finding="${e(entry.id)}">
          <span><strong>${e(entry.title)}</strong><small>${resultCount(entry)} 条原文证据</small></span>
          <span class="analysis-decision ${decision}">${decisionLabels[decision]}</span>${icon("chevron", 16)}</button>`;
      }).join("")}</div></section>`;
  }

  function showJob(job) {
    if (job.status === "succeeded" && job.kind === "rewrite") {
      detailId = null;
      showRewrite(job);
      return;
    }
    const batchesOpen = $("#analysis-job-batches", dialog)?.open ?? (job.status === "failed");
    const scroll = dialog.scrollTop;
    const focused = dialog.contains(document.activeElement) && document.activeElement.id;
    detailId = job.id;
    detailSnapshot = JSON.stringify(job);
    const time = elapsed(job);
    const retry = job.retryable ? '<button type="button" class="button primary" id="analysis-retry">继续未完成批次</button>' : "";
    const restart = (job.stale || ["failed", "cancelled"].includes(job.status))
      && job.kind !== "rewrite"
      ? '<button type="button" class="button secondary" id="analysis-configure-again">重新配置分析</button>' : "";
    modal(typeName(job.kind), `<section id="analysis-job-overview" data-id="${e(job.id)}">
      <div class="analysis-job-status">${statusTag(job)}<span class="muted">${job.mode === "batch" ? "跨批分析" : "单次处理"} · ${localDate(job.created)}<span id="analysis-elapsed">${time ? ` · 用时 ${time}` : ""}</span></span></div>
      <p class="analysis-scope-description">${e(describeScope(job.scope, 10))}</p>
      ${job.skills?.length ? `<p class="analysis-scope-description">已用技能 · ${job.skills.map(item => e(item.title)).join("、")}</p>` : ""}
      ${progressBar(job)}
      ${job.error ? `<p class="analysis-notice analysis-error">${e(job.error)}</p>` : ""}
      ${job.stale ? '<p class="analysis-notice">正文已更新。可查看旧报告，重新运行后可以审核新的结论。</p>' : ""}
      ${job.batches?.length ? `<details class="analysis-batch-details" id="analysis-job-batches" ${batchesOpen ? "open" : ""}><summary>查看批次明细</summary>${batchList(job.batches, true)}</details>` : ""}
      ${findingRows(job)}
      <p class="form-error" id="analysis-job-action-error" role="alert"></p>
    </section>`,
    active(job) ? '<button type="button" class="button secondary" id="analysis-cancel-job">取消任务</button>' : retry + restart,
    Boolean(job.batches?.length || job.result?.findings?.length));
    dialog.scrollTop = scroll;
    if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
    click("analysis-cancel-job", async () => {
      const button = $("#analysis-cancel-job");
      const notice = $("#analysis-job-action-error");
      button.disabled = true;
      notice.textContent = "";
      try {
        const updated = await api(path(`/jobs/${job.id}/cancel`), {});
        if (dialog.open && $("#analysis-job-overview", dialog)?.dataset.id === job.id) showJob(updated);
        await load();
        updateTaskList();
      } catch (error) {
        if (dialog.open && notice.isConnected) notice.textContent = error.message;
        else toast(error.message, true);
      } finally { button.disabled = false; }
    });
    click("analysis-retry", () => retryDialog(job));
    click("analysis-configure-again", () => {
      draft.kind = job.kind in analysisTypes ? job.kind : draft.kind;
      draft.mode = job.mode === "batch" ? "batch" : "auto";
      if (state.settings.providers.some(item => item.id === job.provider)) draft.provider = job.provider;
      draft.chapters = new Set(job.scope.map(item => item.id));
      selectDraft();
      dialog.close();
      $("#analysis-kind")?.focus();
    });
    for (const button of all("[data-analysis-finding]", dialog)) button.onclick = () => {
      const entry = job.result.findings.find(item => item.id === button.dataset.analysisFinding);
      if (entry) reviewFinding(job, entry);
    };
  }

  function selectDraft() {
    const element = $(".analysis-page");
    if (!element) return;
    const scratch = document.createElement("template");
    scratch.innerHTML = page();
    element.replaceWith(scratch.content);
    bind();
  }

  async function inspectJob(id) {
    const job = await api(path("/jobs/" + id));
    showJob(job);
  }

  function retryDialog(job) {
    const model = state.settings.providers.find(item => item.id === job.provider);
    modal("继续分析任务", `<p>将复用已完成的批次，继续处理失败或未完成的批次。</p>
      <p class="analysis-notice">${e(model?.name || job.provider)} · ${e(describeScope(job.scope, 8))}
      ${model?.external ? "<br>待处理正文和汇总所需的摘录将发送至该模型服务。" : ""}</p>
      ${job.skills?.length ? `<p>仍使用原任务的技能文档 · ${job.skills.map(item => e(item.title)).join("、")}</p>` : ""}
      <p id="analysis-retry-error" class="form-error" role="alert"></p>`,
    '<button type="button" class="button secondary" id="analysis-retry-back">返回详情</button><button type="button" class="button primary" id="analysis-retry-run">确认继续</button>');
    click("analysis-retry-back", () => inspectJob(job.id));
    click("analysis-retry-run", async () => {
      const button = $("#analysis-retry-run");
      button.disabled = true;
      try {
        const updated = await api(path(`/jobs/${job.id}/retry`), { consent: true });
        showJob(updated);
        await load();
        updateTaskList();
        toast("分析任务已继续");
      } catch (error) {
        const notice = $("#analysis-retry-error");
        if (notice) notice.textContent = error.message;
        else toast(error.message, true);
      } finally { button.disabled = false; }
    });
  }

  function reviewFinding(job, entry) {
    const decision = job.decisions?.[entry.id];
    const evidence = entry.evidence || [];
    const details = structuredDetails(entry) + (evidence.length
      ? `<section class="analysis-source-evidence"><h3>原文证据</h3>${evidenceList(evidence, job.kind)}</section>` : "");
    async function review(accept, edits = {}) {
      await api(path(`/jobs/${job.id}/review`), { ...edits, accept, finding_id: entry.id });
      state.knowledge = await api(path("/knowledge"));
      await load();
      updateTaskList();
      await inspectJob(job.id);
      toast(accept ? "候选已确认并写入知识库" : "候选已驳回");
    }
    const back = '<button type="button" class="button secondary" id="analysis-review-back">返回候选列表</button>';
    const reject = '<button type="button" class="button secondary" id="analysis-reject-candidate">驳回候选</button>';
    if (decision || job.stale) {
      modal(entry.title, `<p>${e(entry.description)}</p>${details}`,
        back + (!decision ? reject : ""), Boolean(entry.details));
    } else {
      form("审核分析候选", field("名称", "title", entry.title, 'required maxlength="120"')
        + area("结论", "description", entry.description, 'required maxlength="12000"')
        + details + `<div class="buttons">${back}${reject}</div>`,
      values => review(true, Object.fromEntries(values)), "确认写入知识库");
      if (entry.details) dialog.classList.add("wide");
    }
    click("analysis-review-back", () => inspectJob(job.id));
    click("analysis-reject-candidate", () => review(false));
    bindEvidence(evidence);
    for (const [index, button] of all("[data-reference]", dialog).entries()) {
      const label = $("strong", button);
      if (label) label.prepend(`#${index + 1} · `);
    }
    for (const link of all("[data-analysis-reference]", dialog)) link.onclick = () => {
      const source = $("[data-reference=" + JSON.stringify(link.dataset.analysisReference) + "]", dialog);
      if (!source) return;
      source.focus({ preventScroll: true });
      source.scrollIntoView({ behavior: "smooth", block: "nearest" });
    };
  }

  setInterval(async () => {
    if (polling || state.page !== "analysis" || !$("#analysis-job-list")) return;
    const jobOverview = $("#analysis-job-overview", dialog);
    const visibleDetail = dialog.open && jobOverview?.dataset.id === detailId;
    const currentId = visibleDetail ? detailId : null;
    const previous = currentId ? JSON.parse(detailSnapshot) : null;
    const draining = previous?.mode === "batch" && ["failed", "cancelled"].includes(previous.status)
      && !previous.stale && !previous.retryable;
    if (!listing.some(active) && !draining && !(previous && active(previous))) return;
    polling = true;
    const project = state.project.id;
    try {
      const latest = await api(path("/jobs"));
      if (state.project?.id !== project || state.page !== "analysis") return;
      if (JSON.stringify(latest) !== JSON.stringify(listing)) {
        listing = latest;
        updateTaskList();
      }
      const current = listing.find(job => job.id === currentId);
      if (currentId && current) {
        const time = elapsed(current);
        if (time && $("#analysis-elapsed", dialog)) $("#analysis-elapsed", dialog).textContent = ` · 用时 ${time}`;
        if (active(current) || current.status !== previous.status || current.retryable !== previous.retryable) {
          const updated = await api(path("/jobs/" + currentId));
          if (state.project?.id === project && detailId === currentId && dialog.open && $("#analysis-job-overview", dialog)
              && JSON.stringify(updated) !== detailSnapshot) showJob(updated);
        }
      }
    } catch { /* A later poll or manual refresh can recover from temporary errors. */ }
    finally { polling = false; }
  }, 2000);

  return { page, bind, load };
}
