const DEFAULTS = {
  groqKey: "",
  geminiKey: "",
  groqModel: "openai/gpt-oss-120b",
  groqFallbackModel: "qwen/qwen3.8-27b",
  groqSearchModel: "openai/gpt-oss-20b",
  geminiModel: "gemini-2.5-flash-lite",
  useGroqSearch: true,
  enabled: true,
  mode: "keys"
};
const TEXT_FIELDS = ["groqKey", "geminiKey", "groqModel", "groqFallbackModel", "groqSearchModel", "geminiModel"];
const PLAIN = Object.keys(DEFAULTS).filter((k) => k !== "groqKey" && k !== "geminiKey");
// keys come from the extension's private store (secrets.js), everything else from chrome.storage.local
async function currentSettings(extra = []) {
  const [s, secrets] = await Promise.all([chrome.storage.local.get([...PLAIN, ...extra]), VeridotSecrets.get()]);
  return { ...DEFAULTS, ...s, ...secrets };
}

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
if (params.has("setup")) document.body.classList.add("page");

let ideas = [];
const safeHref = (u) => { try { const x = new URL(String(u)); return x.protocol === "https:" || x.protocol === "http:" ? x.href : "#"; } catch { return "#"; } };
let activeTag = "";

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null) el.append(kid);
  return el;
}

// ---------------------------------------------------------------- tabs
function show(tab) {
  for (const b of document.querySelectorAll(".tabs button")) b.classList.toggle("on", b.dataset.tab === tab);
  for (const t of ["ideas", "today", "settings"]) $(`tab-${t}`).classList.toggle("hidden", t !== tab);
  if (tab === "today") refreshToday();
}
for (const b of document.querySelectorAll(".tabs button")) b.onclick = () => show(b.dataset.tab);

// ---------------------------------------------------------------- ideas
function renderIdeas() {
  $("ideaCount").textContent = ideas.length;
  const q = $("search").value.toLowerCase();

  const tagCounts = {};
  for (const i of ideas) tagCounts[i.tag] = (tagCounts[i.tag] || 0) + 1;
  const tags = Object.entries(tagCounts).sort((a, b) => b[1] - a[1]).slice(0, 8);
  $("tagChips").replaceChildren(
    ...(tags.length > 1
      ? [h("button", { class: `chip${activeTag ? "" : " on"}`, onclick: () => { activeTag = ""; renderIdeas(); } }, "All"),
         ...tags.map(([t, n]) => h("button", { class: `chip${activeTag === t ? " on" : ""}`, onclick: () => { activeTag = activeTag === t ? "" : t; renderIdeas(); } }, `${t} · ${n}`))]
      : []));

  const list = ideas.filter((i) =>
    (!activeTag || i.tag === activeTag) &&
    (!q || `${i.tag} ${i.note} ${i.text} ${i.author}`.toLowerCase().includes(q)));

  const box = $("ideas");
  if (!list.length) {
    box.replaceChildren(h("div", { class: "empty" }, h("div", { class: "big" }, "💡"),
      ideas.length ? "No ideas match." : "No ideas yet. Scroll X — glowing bulbs land here."));
    return;
  }
  box.replaceChildren(...list.slice(0, 300).map((i, n) =>
    h("div", { class: "idea", style: `animation-delay:${Math.min(n, 12) * 20}ms` },
      h("div", {}, h("span", { class: "tag" }, i.tag), h("span", { class: "inote" }, i.note || "Idea")),
      h("div", { class: "src" }, `${(i.author || "").split(" @")[0]} — ${i.text}`),
      h("div", { class: "meta" },
        h("a", { href: safeHref(i.url), target: "_blank", rel: "noopener noreferrer" }, "Open"),
        h("button", { class: "dd", onclick: () => runDeep(i.id) },
          deepBusy.has(i.id) ? "Analysing…" : i.deep && expanded.has(i.id) ? "Hide deep dive" : "Deep dive"),
        h("button", { onclick: () => navigator.clipboard.writeText(`${i.note}\n${i.text}\n${i.url}`) }, "Copy"),
        h("button", { class: "del", onclick: () => removeIdea(i.id) }, "Delete"),
        h("span", { class: "date" }, new Date(i.savedAt).toLocaleDateString())),
      expanded.has(i.id) ? deepView(i) : null)));
}

// ---------------------------------------------------------------- deep dive
const expanded = new Set();
const deepBusy = new Set();
const deepErr = new Map();

async function runDeep(id) {
  const idea = ideas.find((x) => x.id === id);
  if (idea?.deep) {
    expanded.has(id) ? expanded.delete(id) : expanded.add(id);
    return renderIdeas();
  }
  if (deepBusy.has(id)) return;
  deepBusy.add(id);
  deepErr.delete(id);
  expanded.add(id);
  renderIdeas();
  const res = await chrome.runtime.sendMessage({ type: "xtl-deepdive", id });
  deepBusy.delete(id);
  if (res?.ok) { const cur = ideas.find((x) => x.id === id); if (cur) cur.deep = res.deep; }
  else deepErr.set(id, res?.error || "Something went wrong — try again");
  renderIdeas();
}

function deepView(i) {
  if (deepErr.has(i.id)) return h("div", { class: "derr" }, deepErr.get(i.id));
  if (!i.deep) return h("div", { class: "deep" }, h("div", { class: "shim" }), h("div", { class: "shim w2" }), h("div", { class: "shim w3" }));
  const d = i.deep;
  const enc = encodeURIComponent(d.prompt);
  const open = (label, url) => h("a", { class: "chip link", href: url, target: "_blank" }, label);
  const copy = h("button", { class: "chip on" }, "Copy prompt");
  copy.onclick = async () => { await navigator.clipboard.writeText(d.prompt); copy.textContent = "Copied ✓"; };
  return h("div", { class: "deep" },
    h("div", { class: "dsec" }, "Summary"),
    h("p", {}, d.summary),
    d.why ? h("p", { class: "why" }, `→ ${d.why}`) : null,
    ...(d.questions?.length ? [h("div", { class: "dsec" }, "Questions that decide it"), h("ol", {}, ...d.questions.map((q) => h("li", {}, q)))] : []),
    h("div", { class: "dsec" }, "Research prompt"),
    h("pre", { class: "prompt" }, d.prompt),
    h("div", { class: "chips" }, copy,
      open("Claude ↗", `https://claude.ai/new?q=${enc}`),
      open("ChatGPT ↗", `https://chatgpt.com/?q=${enc}`),
      open("Perplexity ↗", `https://www.perplexity.ai/search?q=${enc}`)));
}

function removeIdea(id) {
  chrome.runtime.sendMessage({ type: "xtl-idea", save: false, tweet: { id } });
}

$("search").addEventListener("input", renderIdeas);

const csvCell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
$("export").onclick = () => {
  const rows = [["saved_at", "tag", "idea", "author", "tweet", "url", "summary", "research_prompt"],
    ...ideas.map((i) => [i.savedAt, i.tag, i.note, i.author, i.text, i.url, i.deep?.summary, i.deep?.prompt])];
  // BOM so Excel opens Hindi / emoji text correctly
  const blob = new Blob(["\ufeff" + rows.map((r) => r.map(csvCell).join(",")).join("\n")], { type: "text/csv" });
  const a = h("a", { href: URL.createObjectURL(blob), download: `x-ideas-${new Date().toISOString().slice(0, 10)}.csv` });
  a.click();
};
$("copyMd").onclick = async () => {
  const md = ideas.map((i) => `- **[${i.tag}]** ${i.note}\n  ${i.text.replace(/\n/g, " ")} — ${i.author}\n  ${i.url}`).join("\n");
  await navigator.clipboard.writeText(md);
  $("copyMd").textContent = "Copied ✓";
  setTimeout(() => ($("copyMd").textContent = "Copy as Markdown"), 1500);
};
$("clear").onclick = async () => {
  if (!ideas.length || !confirm(`Delete all ${ideas.length} saved ideas?`)) return;
  await chrome.storage.local.set({ ideas: [] });
};

// ---------------------------------------------------------------- back up / restore ideas
// A backup is the only way ideas move between installs (a store install gets a new extension ID).
function backupMsg(text, cls = "") { $("backupMsg").textContent = text; $("backupMsg").className = `backupmsg ${cls}`; }

$("backupIdeas").onclick = () => {
  if (!ideas.length) return backupMsg("No ideas to back up yet.");
  const data = { app: "veridot", kind: "ideas-backup", version: 1, exportedAt: new Date().toISOString(), ideas };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  h("a", { href: URL.createObjectURL(blob), download: `veridot-ideas-${new Date().toISOString().slice(0, 10)}.json` }).click();
  backupMsg(`Backed up ${ideas.length} idea${ideas.length === 1 ? "" : "s"}.`, "ok");
};

$("restoreIdeas").onclick = () => $("restoreFile").click();

const cleanStr = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
function cleanIdea(i) {
  if (!i || !/^[\w-]{1,40}$/.test(String(i.id))) return null;
  const deep = i.deep && typeof i.deep.prompt === "string" ? {
    summary: cleanStr(i.deep.summary, 600), why: cleanStr(i.deep.why, 300),
    questions: (Array.isArray(i.deep.questions) ? i.deep.questions : []).map((q) => cleanStr(q, 220)).filter(Boolean).slice(0, 6),
    prompt: String(i.deep.prompt).slice(0, 4000), at: cleanStr(i.deep.at, 40)
  } : undefined;
  const url = safeHref(i.url);
  return {
    id: String(i.id), author: cleanStr(i.author, 80), text: String(i.text ?? "").slice(0, 1000),
    url: url === "#" ? `https://x.com/i/status/${i.id}` : url,
    tag: cleanStr(i.tag, 24) || "idea", note: cleanStr(i.note, 200),
    savedAt: isNaN(Date.parse(i.savedAt)) ? new Date().toISOString() : new Date(i.savedAt).toISOString(),
    ...(deep ? { deep } : {})
  };
}

$("restoreFile").onchange = async (e) => {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (!file) return;
  if (file.size > 5e6) return backupMsg("That file is too large to be a Veridot backup.", "bad");
  try {
    const data = JSON.parse(await file.text());
    if (data?.app !== "veridot" || !Array.isArray(data.ideas)) throw new Error("not a backup");
    const incoming = data.ideas.map(cleanIdea).filter(Boolean);
    const { ideas: cur = [] } = await chrome.storage.local.get("ideas");
    const have = new Set(cur.map((i) => i.id));
    const added = incoming.filter((i) => !have.has(i.id));
    const merged = [...cur, ...added].sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt)).slice(0, 2000);
    await chrome.storage.local.set({ ideas: merged });
    backupMsg(added.length ? `Restored ${added.length} idea${added.length === 1 ? "" : "s"}.` : "Those ideas are already here.", "ok");
  } catch {
    backupMsg("That file isn't a Veridot backup. Choose the .json file from Back up ideas.", "bad");
  }
};

// ---------------------------------------------------------------- update notice (GitHub installs don't update themselves)
const newer = (a, b) => {
  const pa = String(a).replace(/^v/, "").split(".").map(Number), pb = String(b).replace(/^v/, "").split(".").map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
  return false;
};
async function showUpdate() {
  const { update } = await chrome.storage.local.get("update");
  const mine = chrome.runtime.getManifest().version;
  const url = safeHref(update?.url);
  if (!update?.latest || !newer(update.latest, mine) || !url.startsWith("https://github.com/")) return;
  const b = $("updateBanner");
  b.href = url;
  b.textContent = `Version ${String(update.latest).replace(/^v/, "")} is out. Download the update`;
  b.classList.remove("hidden");
}

// ---------------------------------------------------------------- today
async function refreshToday() {
  const st = (await chrome.runtime.sendMessage({ type: "xtl-status" })) || {};
  const s = st.stats || {};
  $("sGreen").textContent = s.green || 0;
  $("sRed").textContent = s.red || 0;
  $("sAmber").textContent = s.amber || 0;
  $("sIdeas").textContent = s.ideas || 0;
  $("qClassify").textContent = s.classify || 0;
  $("qGemini").textContent = s.gemini || 0;
  $("qGroqSearch").textContent = s.groqSearch || 0;

  const settings = await currentSettings();
  const cd = st.cooldowns || {};
  const state = (el, prefix, configured) => {
    const active = Object.entries(cd).filter(([p, c]) => p.startsWith(prefix) && c.until > Date.now());
    if (!configured) { el.className = "state off"; el.textContent = "Off"; return; }
    if (!active.length) { el.className = "state ok"; el.textContent = "● Ready"; return; }
    const until = Math.max(...active.map(([, c]) => c.until));
    el.className = "state cool";
    el.textContent = `Paused · ${new Date(until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
    el.title = active[0][1].why || "";
  };
  state($("pGroq"), "groq:", !!settings.groqKey);
  state($("pGemini"), "gemini", !!settings.geminiKey);
  state($("pGroqSearch"), "groqSearch", !!settings.groqKey && settings.useGroqSearch !== false);
}
$("resetPauses").onclick = async () => {
  await chrome.runtime.sendMessage({ type: "xtl-reset-cooldowns" });
  refreshToday();
};

// ---------------------------------------------------------------- settings
function setSwitch(el, on) {
  el.classList.toggle("on", !!on);
  el.setAttribute("aria-checked", String(!!on));
}

async function loadSettings() {
  const s = await currentSettings(["blurFalse"]);
  for (const k of TEXT_FIELDS) $(k).value = s[k];
  setSwitch($("power"), s.enabled);
  setSwitch($("useGroqSearch"), s.useGroqSearch);
  setSwitch($("blurFalse"), s.blurFalse);
  updateStatus(s);
  return s;
}

function updateStatus(s) {
  const line = $("statusLine");
  if (!s.enabled) { line.className = "sub off"; line.replaceChildren(h("i"), "Paused on X"); }
  else if (!s.groqKey && s.mode === "local") { line.className = "sub warn"; line.replaceChildren(h("i"), "On-device mode · add keys to fact-check news"); }
  else if (!s.groqKey) { line.className = "sub warn"; line.replaceChildren(h("i"), "Needs a Groq key → Settings"); }
  else if (!s.geminiKey) { line.className = "sub ok"; line.replaceChildren(h("i"), "Active · add Gemini for Google checks"); }
  else { line.className = "sub ok"; line.replaceChildren(h("i"), "Active on X"); }
}

for (const id of ["power", "useGroqSearch", "blurFalse"]) {
  $(id).onclick = async () => {
    const key = id === "power" ? "enabled" : id;
    const on = !$(id).classList.contains("on");
    setSwitch($(id), on);
    await chrome.storage.local.set({ [key]: on });
    updateStatus(await currentSettings());
  };
}

for (const eye of document.querySelectorAll(".eye")) {
  eye.onclick = () => {
    const input = $(eye.dataset.for);
    input.type = input.type === "password" ? "text" : "password";
  };
}

$("save").onclick = async () => {
  const values = {};
  for (const k of TEXT_FIELDS) values[k] = $(k).value.trim() || DEFAULTS[k];
  values.groqKey = $("groqKey").value.trim();
  values.geminiKey = $("geminiKey").value.trim();

  $("save").disabled = true;
  $("save").textContent = "Testing…";
  for (const id of ["tGroq", "tGemini"]) { $(id).className = "test wait"; $(id).textContent = "· testing…"; }

  const { groqKey, geminiKey, ...plain } = values;
  await chrome.storage.local.set(plain);
  await VeridotSecrets.set({ groqKey, geminiKey });
  await chrome.runtime.sendMessage({ type: "xtl-secrets-changed" });
  const res = await chrome.runtime.sendMessage({ type: "xtl-test-keys", keys: values });
  const mark = (id, r, optional) => {
    const warn = r.ok && /not found/i.test(r.msg);
    $(id).className = `test ${warn ? "warn" : r.ok ? "ok" : optional && r.msg.startsWith("No key") ? "wait" : "bad"}`;
    $(id).textContent = `· ${r.ok ? "✓ " : ""}${r.msg}`;
  };
  if (res) { mark("tGroq", res.groq, false); mark("tGemini", res.gemini, true); }
  await chrome.runtime.sendMessage({ type: "xtl-reset-cooldowns" });

  $("save").disabled = false;
  $("save").textContent = "Test & save";
  $("saved").textContent = res?.groq.ok ? "Saved ✓ — open X and scroll" : "Saved";
  setTimeout(() => ($("saved").textContent = ""), 4000);
  updateStatus(await currentSettings());
};

$("clearCache").onclick = async () => {
  await chrome.runtime.sendMessage({ type: "xtl-clear-cache" });
  $("clearCache").textContent = "Cache cleared ✓ — reload X to re-check";
};

// ---------------------------------------------------------------- live updates
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== "local") return;
  if (ch.ideas) { ideas = ch.ideas.newValue || []; renderIdeas(); }
  if (ch.stats && !$("tab-today").classList.contains("hidden")) refreshToday();
});

(async () => {
  const s = await loadSettings();
  ideas = (await chrome.storage.local.get("ideas")).ideas || [];
  renderIdeas();
  showUpdate();
  if ((!s.groqKey && s.mode !== "local") || params.has("setup")) {
    $("setupBanner").classList.remove("hidden");
    show("settings");
  }
})();
