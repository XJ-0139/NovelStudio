import { $, all, escapeHtml as e, icon, options } from "/ui.js";

const knowledgeLabels = { knows: "知晓", suspects: "怀疑", misled: "误信", unaware: "不知情", unknown: "证据不足", conflict: "存在冲突" };
const confidence = { explicit: "原文明确", inferred: "根据原文推断" };
const clean = value => String(value || "").normalize("NFKC").trim().toLocaleLowerCase();
const actorKey = (actor, entryId) => actor.id || (actor.candidates?.length > 1 ? clean(actor.name) + ":" + entryId : clean(actor.name));

function person(actor) {
  const hint = actor.candidates?.length > 1 ? " · 有重名" : "";
  return `${e(actor.name)}${hint && `<span class="status-label uncertain">${hint}</span>`}`;
}

function references(evidence) {
  return `<div class="references">${evidence.map(ref => `<button type="button" class="evidence" data-rel-chapter="${e(ref.chapter_id)}" data-rel-anchor="${e(ref.paragraph_id)}"
    data-rel-quote="${e(ref.quote)}" ${ref.stale ? "disabled" : ""}><strong>${e(ref.chapter_title || "原文")}${ref.scene ? " · " + e(ref.scene) : ""}${ref.stale ? " · 引用已变化" : ""}</strong>
    <span>「${e(ref.quote)}」</span>${icon("arrow", 15)}</button>`).join("")}</div>`;
}

function relationCard(item, cutoff, query) {
  const timeline = item.timeline.filter(entry => visibleEvidence(entry, cutoff));
  if (!timeline.length || (query && !clean(`${item.source.name} ${item.target.name} ${timeline.map(entry => entry.title + " " + entry.after).join(" ")}`).includes(query))) return "";
  return `<article class="relation-card"><header><div class="relation-direction">${person(item.source)}${icon("arrow", 17)}${person(item.target)}</div>
    <span class="chapter-status">${timeline.length} 次变化</span></header>
    ${item.identity_conflict ? '<p class="notice">两端别名对应同一人物，请核对原文和人物档案。</p>' : ""}
    ${timeline.map(entry => `<div class="relation-step"><div class="relation-step-top"><strong>${e(entry.title)}</strong>
    <span class="status-label ${entry.stale ? "uncertain" : ""}">${entry.stale ? "原文已变化" : confidence[entry.certainty]}</span>
    <button class="icon-button" data-entity="${e(entry.entry_id)}" aria-label="编辑关系条目">${icon("pen", 15)}</button></div>
    <p class="state-transition">${entry.before ? `<span>${e(entry.before)}</span>${icon("arrow", 15)}` : ""}<strong>${e(entry.after)}</strong></p>
    <p>${e(entry.reason)}</p>${references(entry.evidence)}</div>`).join("")}</article>`;
}

function visibleEvidence(entry, cutoff) {
  if (cutoff === Infinity) return true;
  return !entry.stale && entry.evidence.length > 0 && entry.evidence.every(ref =>
    !ref.stale && ref.chapter_order != null && ref.chapter_order <= cutoff);
}

function recordOrder(entry) {
  const positions = entry.evidence.map(ref => [ref.chapter_order ?? -1, ref.paragraph_order ?? -1]);
  return positions.sort((a, b) => b[0] - a[0] || b[1] - a[1])[0] || [-1, -1];
}

function knowledgeAt(secret, cutoff) {
  if (cutoff === Infinity) return secret.latest;
  const grouped = new Map();
  for (const observation of secret.observations.filter(item => visibleEvidence(item, cutoff))) {
    const key = actorKey(observation.person, observation.entry_id);
    const position = recordOrder(observation);
    const current = grouped.get(key);
    const order = current ? position[0] - current.position[0] || position[1] - current.position[1] : 1;
    if (order > 0) grouped.set(key, { person: observation.person, position, states: [observation.state] });
    else if (order === 0 && !current.states.includes(observation.state)) current.states.push(observation.state);
  }
  return [...grouped.values()].map(item => ({ ...item, state: item.states.length > 1 ? "conflict" : item.states[0] }));
}

function knowledgeCards(secrets, cutoff, query) {
  const matched = secrets.map(secret => ({
    ...secret, day: knowledgeAt(secret, cutoff),
    history: secret.observations.filter(item => visibleEvidence(item, cutoff)),
  })).filter(secret => secret.history.length && (!query || clean(`${secret.secret} ${secret.history.map(entry => entry.person.name).join(" ")}`).includes(query)));
  return matched.map(item => `<article class="relation-card"><header><h2>${e(item.secret)}</h2>
    <span class="chapter-status">${item.history.length} 条记录</span></header>
    <div class="knowledge-matrix">${item.day.map(entry => `<div><span>${person(entry.person)}</span><strong class="knowledge-state ${e(entry.state)}">${knowledgeLabels[entry.state]}</strong></div>`).join("")
      || '<p class="muted">当前范围没有有效的知情证据。</p>'}</div>
    <details class="observation-history"><summary>查看知情记录和原文</summary>
      ${item.history.map(entry => `<div class="relation-step"><div class="relation-step-top"><strong>${person(entry.person)}</strong>
        <span class="knowledge-state ${e(entry.state)}">${knowledgeLabels[entry.state]}</span><span class="status-label ${entry.stale ? "uncertain" : ""}">${entry.stale ? "原文已变化" : confidence[entry.certainty]}</span>
        <button class="icon-button" data-entity="${e(entry.entry_id)}" aria-label="编辑知情条目">${icon("pen", 15)}</button></div>
        <p>${e(entry.reason)}</p>${references(entry.evidence)}</div>`).join("")}</details></article>`).join("");
}

export function relationWorkspace(view, mode, chapters) {
  return `<section class="relation-workspace">
    ${view.ambiguities.length ? `<details class="notice alias-notice"><summary>${view.ambiguities.length} 个别名对应多个人物</summary>
      <ul>${view.ambiguities.map(item => `<li>${e(item.name)} · ${item.candidates.map(actor => e(actor.name)).join("、")}</li>`).join("")}</ul>
      <p>重名记录会保留各自的证据。可在人物档案里调整别名。</p></details>` : ""}
    <div class="relation-filters"><label class="field">${mode === "gap" ? "搜索秘密或人物" : "搜索关系或人物"}<input id="relation-query" type="search" autocomplete="off" placeholder="${mode === "gap" ? "秘密或人物名" : "关系或人物名"}"></label>
    <label class="field">叙事范围<select id="relation-cutoff">${options([["", "全部章节"], ...chapters.map((chapter, index) => [String(index), `截至 ${chapter.title}`])], "")}</select></label></div>
    <div id="relation-list" class="relation-list"></div></section>`;
}

export function bindRelationWorkspace(view, mode, openChapter, editEntry) {
  const target = $("#relation-list");
  if (!target) return;
  const query = $("#relation-query");
  const selector = $("#relation-cutoff");
  function render() {
    const cutoff = selector.value ? Number(selector.value) + 1 : Infinity;
    const term = clean(query.value);
    const cards = mode === "gap" ? knowledgeCards(view.secrets, cutoff, term)
      : view.relationships.map(item => relationCard(item, cutoff, term)).join("");
    target.innerHTML = cards || '<div class="empty-card">当前范围没有已确认的结构化记录。可手动添加，或在 AI 分析中心生成并审核候选。</div>';
    for (const button of all("[data-rel-anchor]", target)) button.onclick =
      () => openChapter(button.dataset.relChapter, button.dataset.relAnchor, button.dataset.relQuote);
    for (const button of all("[data-entity]", target)) button.onclick = () => editEntry(button.dataset.entity);
  }
  query.oninput = selector.onchange = render;
  render();
}

function input(name, label, value = "", length = 120) {
  return `<label class="field">${label}<input name="${name}" value="${e(value)}" maxlength="${length}"></label>`;
}

function selection(name, label, values, selected, multiple = false) {
  const selectedValue = multiple ? new Set(selected.map(String)) : null;
  const entries = multiple ? values.map(([value, title]) => `<option value="${e(value)}"${selectedValue.has(value) ? " selected" : ""}>${e(title)}</option>`).join("")
    : options(values, selected);
  return `<label class="field">${label}<select name="${name}" ${multiple ? "multiple size=3" : ""}>${entries}</select></label>`;
}

export function bindDetailEditor(root, item, evidence, initialKind) {
  const container = $(".detail-editor", root);
  const kindField = $('[name="kind"]', root);
  const initial = item?.details || {};
  let templateKind;
  const choice = [...evidence.map((ref, i) => [String(i), `${i + 1}. ${ref.quote.slice(0, 56)}`]), ["new", "本次新增的章节引用"]];
  const states = Object.entries(knowledgeLabels).filter(([state]) => state !== "conflict");
  function row(kind, value = {}) {
    return `<fieldset class="detail-row"><legend>${kind === "relationship" ? "关系变化" : "知情记录"}</legend>
      <div class="type-fields">${kind === "relationship" ? input("from-state", "变化前", value.before) + input("to-state", "变化后", value.after)
        : input("participant", "人物", value.person) + selection("state", "状态", states, value.state || "unknown")}</div>
      ${input("reason", "依据或原因", value.reason, 1800)}
      <div class="type-fields">${selection("certainty", "确定程度", Object.entries(confidence), value.certainty || "explicit")}
        ${selection("evidence-index", "关联证据", choice, value.evidence_indexes || ["new"], true)}</div>
      <button type="button" class="button secondary remove-detail-row">移除此行</button></fieldset>`;
  }
  function draw(kind) {
    if (kind === templateKind) return;
    templateKind = kind;
    const details = (item?.kind || initialKind) === kind ? initial : {};
    const complex = ["relationship", "knowledge_gap"].includes(kind);
    container.hidden = !complex && kind !== "character";
    if (kind === "character") {
      container.innerHTML = input("aliases", "别名（用逗号、顿号分隔）", details.aliases?.join("、") || "", 1000);
      return;
    }
    if (!complex) {
      container.replaceChildren();
      return;
    }
    const rows = kind === "relationship" ? details.changes : details.observations;
    container.innerHTML = `<details ${rows?.length || kind === "knowledge_gap" || !item ? "open" : ""}><summary>结构化记录</summary>
      <div class="form-stack"><p class="muted">选择能定位到原文的引用。可关联多处证据。</p>
      ${kind === "relationship" ? '<div class="type-fields">' + input("source", "行为发起者", details.source) + input("target", "关系指向", details.target) + "</div>"
        : input("secret", "秘密或待确认事实", details.secret)}
      <div class="detail-rows">${(rows || []).map(value => row(kind, value)).join("")}</div>
      <button type="button" class="button secondary add-detail-row">${icon("plus", 15)}添加${kind === "relationship" ? "关系变化" : "知情记录"}</button></div></details>`;
  }
  container.onclick = event => {
    if (event.target.closest(".add-detail-row")) $(".detail-rows", container).insertAdjacentHTML("beforeend", row(templateKind));
    if (event.target.closest(".remove-detail-row")) event.target.closest(".detail-row").remove();
  };
  kindField.addEventListener("change", event => draw(event.target.value));
  draw(initialKind);
  return function details(values, originalIndex, newIndex) {
    const kind = values.get("kind");
    if (kind === "character") return { aliases: (values.get("aliases") || "").split(/[,，、\n]/).map(value => value.trim()).filter(Boolean) };
    if (!["relationship", "knowledge_gap"].includes(kind)) return undefined;
    const rows = all(".detail-row", container).map(node => {
      const read = name => $('[name="' + name + '"]', node)?.value.trim();
      const indices = [...$('[name="evidence-index"]', node).selectedOptions]
        .map(option => option.value === "new" ? newIndex : originalIndex.get(Number(option.value)));
      if (!indices.length || indices.some(index => index === undefined)) throw new Error("每条结构化记录都需要关联仍有效的引用。");
      const common = { reason: read("reason"), certainty: read("certainty"), evidence_indexes: indices };
      return kind === "relationship" ? { ...common, before: read("from-state"), after: read("to-state") }
        : { ...common, person: read("participant"), state: read("state") };
    });
    if (!rows.length) {
      if (kind === "knowledge_gap") throw new Error("请添加至少一条知情记录并关联原文。");
      return null;
    }
    return kind === "relationship" ? { source: values.get("source"), target: values.get("target"), changes: rows }
      : { secret: values.get("secret"), observations: rows };
  };
}
