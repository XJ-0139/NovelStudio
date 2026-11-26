const icons = {
  book: '<path d="M12 7v14m0-14C9 4 5 4 2 5v14c4-1 7 0 10 2 3-2 6-3 10-2V5c-3-1-7-1-10 2Z"/>',
  pen: '<path d="m15 5 4 4m-2-6a2.8 2.8 0 0 1 4 4L9 19l-6 2 2-6Z"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-4m-3-12a4 4 0 0 1 0 8"/><circle cx="9.5" cy="7" r="4"/>',
  flag: '<path d="M4 22V3m0 2c4-4 8 4 15 0v11c-7 4-11-4-15 0"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  refresh: '<path d="M20 8a8 8 0 0 0-13-2l-3 3m0-5v5h5m-5 7a8 8 0 0 0 13 2l3-3m0 5v-5h-5"/>',
  graph: '<circle cx="5" cy="12" r="2.5"/><circle cx="18" cy="5" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="m7.3 10.8 8.4-4.6m-8.4 7 8.4 4.6"/>',
  spark: '<path d="M12 2l2.6 7.4L22 12l-7.4 2.6L12 22l-2.6-7.4L2 12l7.4-2.6L12 2Zm7 1v4m-2-2h4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  file: '<path d="M6 2h8l5 5v15H6zm8 0v6h5M9 13h7m-7 4h7"/>',
  upload: '<path d="M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5"/>',
  download: '<path d="M12 3v13m-5-5 5 5 5-5M4 17v4h16v-4"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="m9 3 6 0 1 3 3 1 2 4-2 3v4l-4 2-3-1-3 1-4-2v-4l-2-3 2-4 3-1 1-3Z"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  shield: '<path d="m12 22 3-2c4-3 5-6 5-14l-8-3-8 3c0 8 1 11 5 14zm-4-10 3 3 5-5"/>',
  compare: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16m-7-9h4m-2-2v4m8-2h4"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  cross: '<path d="m6 6 12 12M18 6 6 18"/>',
  align: '<path d="M4 5h16M4 10h16M4 15h16M4 20h10"/>',
  panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  eye: '<path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/>',
};

export const icon = (name, size = 18) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || icons.file}</svg>`;
export const escapeHtml = (value = "") => String(value).replace(/[&<>"']/g, ch =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
export const $ = (query, root = document) => root.querySelector(query);
export const all = (query, root = document) => [...root.querySelectorAll(query)];
export const options = (records, current) => records.map(([id, label]) =>
  `<option value="${escapeHtml(id)}"${id === current ? " selected" : ""}>${escapeHtml(label)}</option>`).join("");
export const localDate = value => new Intl.DateTimeFormat("zh-CN", {
  month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
}).format(new Date(value));

export const statuses = { draft: "草稿", revising: "修订中", done: "定稿" };
export const kinds = { character: "人物", relationship: "人物关系", knowledge_gap: "信息差", foreshadowing: "伏笔", event: "事件",
  item: "道具", setting: "设定", outline: "大纲", design: "情节设计" };
export const phases = { setup: "埋设", reinforcement: "强化", payoff: "回收" };
export const jobStates = { queued: "排队中", running: "运行中", succeeded: "已完成", failed: "失败", cancelled: "已取消" };
export const knowledgeStates = { open: "待回收", resolved: "已回收", discarded: "已废弃" };

export function markdown(text) {
  const inline = value => escapeHtml(value)
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`\n]+)`/g, "<code>$1</code>")
    .replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
  return text.split(/\n\s*\n/).filter(block => block.trim()).map(block => {
    const rows = block.split("\n");
    const heading = /^(#{1,6})\s+(.+)/.exec(rows[0]);
    if (heading) {
      const level = Math.min(heading[1].length + 1, 6);
      return `<h${level}>${inline(heading[2])}</h${level}>`
        + (rows.length > 1 ? `<p>${rows.slice(1).map(inline).join("<br>")}</p>` : "");
    }
    if (rows.every(row => /^[-*+]\s+/.test(row))) {
      return `<ul>${rows.map(row => `<li>${inline(row.slice(2))}</li>`).join("")}</ul>`;
    }
    if (rows.every(row => /^>\s?/.test(row))) {
      return `<blockquote>${rows.map(row => inline(row.replace(/^>\s?/, ""))).join("<br>")}</blockquote>`;
    }
    return `<p>${rows.map(inline).join("<br>")}</p>`;
  }).join("");
}

export function plain(text) {
  return text.replace(/^#{1,6}\s+/gm, "").replace(/^> ?/gm, "")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1").replace(/`([^`\n]+)`/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1").replace(/\[([^\]\n]+)\]\([^\n)]+\)/g, "$1");
}

export async function decode(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 255 && bytes[1] === 254) return new TextDecoder("utf-16le", { fatal: true }).decode(bytes);
  if (bytes[0] === 254 && bytes[1] === 255) return new TextDecoder("utf-16be", { fatal: true }).decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("gb18030", { fatal: true }).decode(bytes);
  }
}

export function download(name, data, type) {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_");
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}
