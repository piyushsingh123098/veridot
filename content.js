// Veridot 1.0 — content script
// Finds tweets as you scroll, sends them for analysis, and draws the UI:
//   • status badge on each avatar (green / red / amber, spinner while checking)
//   • 💡 bulb that flies into the HUD when an idea gets saved
//   • glass hover card with verdict, reason and sources (click the dot to pin it)
//   • draggable HUD with live counters → click it for the Live / Ideas / Usage panel (Alt+L)

(() => {
  "use strict";
  if (window.__xtlLoaded) return;
  window.__xtlLoaded = true;

  const CFG = { batch: 8, wait: 1400, minLen: 25, greyTimeout: 150000, errorBackoff: 30000, logMax: 80 };

  const S = {
    enabled: true,
    blur: false,
    alive: true,
    results: new Map(),  // id -> result
    sent: new Map(),     // id -> time sent
    skipped: new Set(),  // too short / ads
    retryAt: new Map(),  // id -> earliest retry time after an error
    meta: new Map(),     // id -> {author, text, url}
    counted: new Map(),  // id -> dot counted this session
    saved: new Set(),
    ideas: [],
    session: { green: 0, red: 0, amber: 0 },
    log: [],
    pending: [],
    timer: null,
    ver: 0,
    warn: "",
    stats: null,
    cooldowns: {},
    tab: "live",
    filter: "all",
    ideaQuery: "",
    lookahead: true,
    pre: new Map(),      // id -> time received ahead of scroll
    seen: new Set(),     // pre ids that have since appeared on screen
    textIndex: new Map(),// normalized text -> id, to match look-ahead tweets to on-screen ones
    alias: new Map(),    // on-screen id -> look-ahead id (when X hides the status link)
    expanded: new Set(), // ideas with the deep dive open
    deepBusy: new Set(),
    deepErr: new Map()
  };
  const LOOKAHEAD_MAX = 30; // never run more than this many unseen tweets ahead (protects free quota)

  const normKey = (s) => String(s || "").split("\n[link preview]")[0]
    .replace(/https?:\/\/\S+/g, "").replace(/^(@\w+\s+)+/, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase().slice(0, 80);

  const LABEL = { green: "Verified", red: "Likely false", amber: "Unverified", grey: "Checking…" };

  const ICON = {
    green: '<svg viewBox="0 0 16 16"><path d="M4 8.4l2.6 2.6L12 5.6" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    red: '<svg viewBox="0 0 16 16"><path d="M8 3.8v5.4" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/><circle cx="8" cy="12.2" r="1.4" fill="#fff"/></svg>',
    amber: '<svg viewBox="0 0 16 16"><path d="M5.9 6.1a2.2 2.2 0 1 1 3.1 2c-.7.3-1 .8-1 1.5" fill="none" stroke="#fff" stroke-width="2.1" stroke-linecap="round"/><circle cx="8" cy="12.4" r="1.3" fill="#fff"/></svg>',
    grey: "",
    bulb: '<svg viewBox="0 0 24 24"><path d="M9 18h6M10 21h4M12 2.8a6.2 6.2 0 0 0-3.6 11.3c.6.5 1 1.2 1 2V16h5.2v-.1c0-.8.4-1.5 1-2A6.2 6.2 0 0 0 12 2.8z"/></svg>',
    lens: '<svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.4 15.4L21 21"/></svg>',
    close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    ext: '<svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>'
  };

  // ------------------------------------------------------------------ tiny DOM helper
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "html") el.innerHTML = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
    return el;
  }
  const safeHref = (u) => { try { const x = new URL(String(u)); return x.protocol === "https:" || x.protocol === "http:" ? x.href : "#"; } catch { return "#"; } };
  const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return "source"; } };
  const ago = (t) => {
    const s = Math.max(1, Math.round((Date.now() - t) / 1000));
    return s < 60 ? `${s}s` : s < 3600 ? `${Math.round(s / 60)}m` : s < 86400 ? `${Math.round(s / 3600)}h` : `${Math.round(s / 86400)}d`;
  };

  // ------------------------------------------------------------------ extension messaging (survives extension reloads)
  function send(msg) {
    try {
      if (!chrome.runtime?.id) throw new Error("dead");
      return chrome.runtime.sendMessage(msg).catch(() => {});
    } catch {
      die();
      return Promise.resolve();
    }
  }
  function die() {
    if (!S.alive) return;
    S.alive = false;
    observer.disconnect();
    setWarn("Extension was updated — reload this page");
  }

  // ------------------------------------------------------------------ styles inside shadow roots
  const BADGE_CSS = `
    :host { all: initial; }
    .wrap { position: absolute; inset: 0; pointer-events: none; }
    button { all: unset; box-sizing: border-box; pointer-events: auto; cursor: pointer; position: absolute; display: grid; place-items: center; border-radius: 50%; }
    .dot { right: -4px; bottom: -4px; width: 17px; height: 17px; border: 2.5px solid var(--xtl-ring, #000); transition: transform .18s ease; }
    .dot:hover { transform: scale(1.3); }
    .dot svg { width: 10px; height: 10px; display: block; }
    .green { background: #00ba7c; color: #00ba7c; }
    .red   { background: #f4212e; color: #f4212e; animation: breathe 2.2s ease-in-out infinite; }
    .amber { background: #ffad1f; color: #ffad1f; }
    .grey  { background: #536471; color: #1d9bf0; cursor: default; }
    .grey::before {
      content: ""; position: absolute; inset: -5px; border-radius: 50%;
      background: conic-gradient(from 0deg, transparent 0 55%, #1d9bf0 100%);
      -webkit-mask: radial-gradient(circle, transparent 7.5px, #000 8px);
              mask: radial-gradient(circle, transparent 7.5px, #000 8px);
      animation: spin .8s linear infinite;
    }
    .pop { animation: pop .55s cubic-bezier(.3, 1.7, .5, 1) both; }
    .ripple { position: absolute; inset: -2px; border-radius: 50%; border: 2px solid currentColor; pointer-events: none; animation: ripple .9s ease-out forwards; }
    .bulb { right: -10px; top: -10px; width: 22px; height: 22px; background: var(--xtl-ring, #000); transition: transform .2s ease; }
    .bulb:hover { transform: scale(1.2) rotate(-10deg); }
    .bulb svg { width: 16px; height: 16px; fill: none; stroke: #8b98a5; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; transition: fill .3s, stroke .3s, filter .3s; }
    .bulb.on svg { fill: #ffd400; stroke: #d49b00; filter: drop-shadow(0 0 5px rgba(255, 212, 0, .85)); }
    .bulb.on { animation: hover 3.2s ease-in-out infinite; }
    .bulb.on.fresh svg { animation: flicker 1.2s ease-out; }
    @keyframes spin { to { transform: rotate(1turn); } }
    @keyframes pop { 0% { transform: scale(0); } 60% { transform: scale(1.4); } 100% { transform: scale(1); } }
    @keyframes ripple { from { transform: scale(1); opacity: .9; } to { transform: scale(3.4); opacity: 0; } }
    @keyframes breathe { 0%, 100% { box-shadow: 0 0 0 0 rgba(244, 33, 46, .6); } 50% { box-shadow: 0 0 0 6px rgba(244, 33, 46, 0); } }
    @keyframes hover { 0%, 100% { translate: 0 0; } 50% { translate: 0 -2px; } }
    @keyframes flicker {
      0% { fill: transparent; filter: none; } 12% { fill: #ffd400; } 20% { fill: transparent; filter: none; }
      32% { fill: #ffd400; filter: drop-shadow(0 0 12px #ffd400); } 100% { fill: #ffd400; }
    }
    @media (prefers-reduced-motion: reduce) { * { animation: none !important; } }
  `;

  const UI_CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .root {
      --paper: #edebe6; --mist: #8a9099; --line: rgba(237, 235, 230, .12); --lift: rgba(237, 235, 230, .05);
      --green: #00ba7c; --red: #f4212e; --amber: #ffad1f; --idea: #ffd400;
      font: 400 14px/1.45 "Veridot Sans", -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: var(--paper); -webkit-font-smoothing: antialiased;
    }
    .glass { background: #000; border: 1px solid var(--line); box-shadow: 0 18px 50px rgba(0, 0, 0, .7); }
    button { font: inherit; color: inherit; }
    :focus-visible { outline: 2px solid var(--paper); outline-offset: 2px; border-radius: 6px; }

    /* ---------- wordmark: the i's dot is the product's badge ---------- */
    .mark { font-weight: 600; letter-spacing: -.025em; display: inline-flex; align-items: baseline; }
    .mark .i { position: relative; }
    .mark .i b { position: absolute; left: calc(50% + .05em); top: .1em; width: .22em; height: .22em; border-radius: 50%; background: var(--green); transform: translateX(-50%); box-shadow: 0 0 .4em rgba(0, 186, 124, .7); }

    /* ---------- HUD ---------- */
    .hud {
      position: fixed; left: 20px; bottom: 20px; z-index: 2147483000;
      display: flex; align-items: center; gap: 14px; padding: 9px 16px 9px 13px;
      border-radius: 999px; cursor: pointer; user-select: none; touch-action: none;
      animation: rise .5s ease both; transition: border-color .2s;
    }
    .hud:hover { border-color: rgba(237, 235, 230, .3); }
    .hud.dragging { cursor: grabbing; transition: none; }
    .lens { position: relative; width: 12px; height: 12px; border-radius: 50%; border: 2px solid var(--paper); flex: none; }
    .lens svg { display: none; }
    .busy .lens { border-color: rgba(237, 235, 230, .25); border-top-color: var(--paper); animation: spin .9s linear infinite; }
    .counts { display: flex; gap: 13px; font-weight: 600; font-size: 14px; font-variant-numeric: tabular-nums; }
    .c { display: inline-flex; align-items: center; gap: 6px; }
    .c i { width: 7px; height: 7px; border-radius: 50%; display: inline-block; }
    .c.g i { background: var(--green); } .c.r i { background: var(--red); } .c.a i { background: var(--amber); }
    .c.i svg { width: 14px; height: 14px; fill: var(--idea); stroke: #c99400; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
    .c b { display: inline-block; min-width: 7px; }
    .c.bump b { animation: bump .45s ease; }
    .status { font-size: 12.5px; color: var(--mist); white-space: nowrap; display: none; padding-left: 12px; border-left: 1px solid var(--line); }
    .busy .status.check, .ahead .status.check { display: inline; }
    .ahead .status.check { color: var(--green); }
    .status.warn { display: none; color: var(--amber); max-width: 240px; overflow: hidden; text-overflow: ellipsis; }
    .warned .status.warn { display: inline; }
    .warned .status.check { display: none; }

    /* ---------- hover card ---------- */
    .tip {
      position: fixed; z-index: 2147483001; width: 300px; padding: 14px 15px 12px; border-radius: 14px;
      opacity: 0; transform: translateY(4px); pointer-events: none; transition: opacity .15s, transform .15s;
    }
    .tip.show { opacity: 1; transform: none; pointer-events: auto; }
    .tip.pinned { border-color: rgba(237, 235, 230, .45); }
    .th { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
    .pill { display: inline-flex; align-items: center; gap: 7px; font-weight: 500; font-size: 13px; }
    .pill i { width: 8px; height: 8px; border-radius: 50%; background: currentColor; }
    .pill.green { color: var(--green); } .pill.red { color: #ff6b74; } .pill.red i { background: var(--red); }
    .pill.amber { color: var(--amber); } .pill.grey { color: var(--mist); } .pill.idea { color: var(--idea); }
    .via { color: var(--mist); font-size: 12px; margin-left: auto; }
    .claim { font-weight: 500; margin: 0 0 4px; }
    .reason { color: rgba(237, 235, 230, .72); font-size: 13.5px; }
    .srcs { display: flex; flex-wrap: wrap; gap: 4px 14px; margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--line); }
    .src { color: var(--paper); text-decoration: underline; text-decoration-color: rgba(237, 235, 230, .35); text-underline-offset: 3px; font-size: 13px; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .src:hover { text-decoration-color: var(--paper); }
    .src .fav { display: none; }
    .hint { color: var(--mist); font-size: 12px; margin-top: 10px; }

    /* ---------- panel ---------- */
    .panel {
      position: fixed; z-index: 2147483000; width: 380px; max-height: min(580px, 72vh); display: flex; flex-direction: column;
      border-radius: 18px; overflow: hidden; opacity: 0; pointer-events: none; transform: translateY(8px);
      transition: opacity .18s, transform .22s ease;
    }
    .panel.open { opacity: 1; pointer-events: auto; transform: none; }
    .ph { display: flex; align-items: center; padding: 15px 12px 6px 18px; }
    .ph h3 { margin: 0 auto 0 0; font-size: 19px; }
    .icon-btn { all: unset; cursor: pointer; width: 30px; height: 30px; border-radius: 50%; display: grid; place-items: center; color: var(--mist); }
    .icon-btn:hover { color: var(--paper); background: var(--lift); }
    .icon-btn svg { width: 15px; height: 15px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; }
    .tabs { display: flex; gap: 18px; padding: 6px 18px 0; border-bottom: 1px solid var(--line); }
    .tab { all: unset; cursor: pointer; padding: 6px 0 10px; color: var(--mist); font-weight: 500; position: relative; }
    .tab:hover { color: var(--paper); }
    .tab.on { color: var(--paper); }
    .tab.on::after { content: ""; position: absolute; left: 0; right: 0; bottom: -1px; height: 2px; background: var(--paper); }
    .tab .n { color: var(--mist); font-weight: 400; margin-left: 3px; font-variant-numeric: tabular-nums; }
    .body { overflow-y: auto; padding: 4px 18px 16px; scrollbar-width: thin; scrollbar-color: var(--line) transparent; }

    .chips { display: flex; gap: 6px; padding: 12px 0 4px; flex-wrap: wrap; }
    .chip { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 7px; padding: 4px 11px; border-radius: 999px; font-size: 12.5px; border: 1px solid var(--line); color: var(--mist); }
    .chip:hover { color: var(--paper); }
    .chip.on { background: var(--paper); color: #000; border-color: var(--paper); }
    .chip i { width: 7px; height: 7px; border-radius: 50%; }
    .chip i.g { background: var(--green); } .chip i.r { background: var(--red); } .chip i.a { background: var(--amber); }
    a.chip.link { color: var(--paper); text-decoration: none; }

    .item { display: flex; gap: 12px; padding: 14px 0; border-bottom: 1px solid var(--line); cursor: pointer; }
    .item:last-child { border-bottom: 0; }
    .item:hover .txt { text-decoration: underline; text-decoration-color: rgba(237, 235, 230, .3); text-underline-offset: 3px; }
    .item .bar { width: 7px; height: 7px; border-radius: 50%; flex: none; margin-top: 7px; }
    .item .bar.green { background: var(--green); } .item .bar.red { background: var(--red); } .item .bar.amber { background: var(--amber); }
    .item .bar.idea { display: none; }
    .item .main { min-width: 0; flex: 1; }
    .item .top { display: flex; gap: 6px; align-items: baseline; font-size: 12.5px; color: var(--mist); }
    .item .top b { color: var(--paper); font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 200px; }
    .item .top .t { margin-left: auto; flex: none; font-variant-numeric: tabular-nums; }
    .item .txt { margin-top: 3px; font-size: 14.5px; line-height: 1.38; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .item .sub { color: var(--mist); font-size: 13px; margin-top: 4px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .item .acts { display: flex; gap: 14px; margin-top: 9px; font-size: 13px; }
    .item .acts button { all: unset; cursor: pointer; color: var(--mist); }
    .item .acts button:hover { color: var(--paper); text-decoration: underline; }
    .item .acts button.dd { color: var(--paper); font-weight: 500; }
    .item .acts button.del:hover { color: var(--red); }
    .tagchip { display: block; color: var(--mist); font-size: 12px; font-weight: 400; margin-bottom: 2px; }
    .item.idea-item { cursor: default; }
    .item.idea-item .txt { -webkit-line-clamp: 3; font-weight: 500; }
    .empty { text-align: center; color: var(--mist); padding: 40px 16px; }
    .empty .big { display: none; }
    .search { width: 100%; padding: 9px 12px; margin: 12px 0 0; border-radius: 10px; border: 1px solid var(--line); background: var(--lift); color: var(--paper); font: inherit; outline: none; }
    .search::placeholder { color: var(--mist); }
    .search:focus { border-color: rgba(237, 235, 230, .5); }

    .deep { margin-top: 12px; padding: 14px; border-radius: 12px; border: 1px solid var(--line); background: var(--lift); cursor: auto; }
    .dsec { color: var(--mist); font-size: 12px; margin: 12px 0 4px; }
    .dsec:first-child { margin-top: 0; }
    .deep p { margin: 0 0 4px; font-size: 13.5px; }
    .deep .why { color: var(--paper); }
    .deep ol { margin: 0; padding-left: 18px; font-size: 13.5px; color: rgba(237, 235, 230, .85); }
    .deep li { margin: 3px 0; }
    .prompt { white-space: pre-wrap; font: 12px/1.55 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; max-height: 190px; overflow: auto; padding: 10px 12px; margin: 0 0 10px;
      border-radius: 10px; background: #000; border: 1px solid var(--line); user-select: text; color: rgba(237, 235, 230, .88); }
    .deep .chips { padding: 0; }
    .shim { height: 9px; border-radius: 5px; margin: 8px 0; background: linear-gradient(90deg, var(--lift), var(--line), var(--lift)); background-size: 200% 100%; animation: shim 1.1s linear infinite; }
    .shim.w2 { width: 78%; } .shim.w3 { width: 52%; }
    .derr { color: #ff6b74; font-size: 12.5px; margin-top: 8px; }

    .row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 11px 0; border-bottom: 1px solid var(--line); }
    .row:last-child { border-bottom: 0; }
    .row .k { color: rgba(237, 235, 230, .85); display: inline-flex; align-items: center; gap: 8px; }
    .row .v { font-weight: 500; font-variant-numeric: tabular-nums; text-align: right; }
    .state { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; color: var(--mist); }
    .state i { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
    .state.ok { color: var(--green); } .state.cool { color: var(--amber); }
    .sec { color: var(--mist); font-size: 12.5px; margin: 16px 0 2px; }
    .switch { all: unset; cursor: pointer; flex: none; width: 36px; height: 21px; border-radius: 999px; background: rgba(237, 235, 230, .16); position: relative; transition: background .2s; }
    .switch::after { content: ""; position: absolute; top: 3px; left: 3px; width: 15px; height: 15px; border-radius: 50%; background: var(--paper); transition: transform .22s ease; }
    .switch.on { background: var(--green); }
    .switch.on::after { transform: translateX(15px); background: #000; }
    .bannerwarn { margin: 12px 0 0; padding: 10px 12px; border-radius: 11px; font-size: 13px; color: var(--amber); background: rgba(255, 173, 31, .07); border: 1px solid rgba(255, 173, 31, .22); }

    /* ---------- effects ---------- */
    .spark { position: fixed; width: 5px; height: 5px; border-radius: 50%; background: var(--idea); z-index: 2147483002; pointer-events: none; }
    .ghost { position: fixed; z-index: 2147483002; pointer-events: none; width: 20px; height: 20px; }
    .ghost svg { width: 100%; height: 100%; fill: var(--idea); stroke: #c99400; stroke-width: 1.5; }

    @keyframes rise { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; } }
    @keyframes bump { 40% { transform: scale(1.45); } }
    @keyframes spin { to { transform: rotate(1turn); } }
    @keyframes shim { to { background-position: -200% 0; } }
    @media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
  `;

  // ------------------------------------------------------------------ build global UI
  const ui = {};
  function buildUI() {
    ui.host = h("div", { id: "xtl-ui" });
    const sr = ui.host.attachShadow({ mode: "open" });
    sr.append(h("style", {}, UI_CSS));
    const root = h("div", { class: "root" });
    sr.append(root);

    const counter = (cls, key, icon) =>
      h("span", { class: `c ${cls}`, "data-k": key }, icon ? h("span", { html: icon }) : h("i"), h("b", {}, "0"));
    ui.counts = {
      green: counter("g", "green"),
      red: counter("r", "red"),
      amber: counter("a", "amber"),
      ideas: counter("i", "ideas", ICON.bulb)
    };
    ui.check = h("span", { class: "status check" }, "");
    ui.warnEl = h("span", { class: "status warn" }, "");
    ui.hud = h("div", { class: "hud glass", title: "Veridot — click for details, drag to move (Alt+L)" },
      h("div", { class: "lens", html: ICON.lens }),
      h("div", { class: "counts" }, ui.counts.green, ui.counts.red, ui.counts.amber, ui.counts.ideas),
      ui.check, ui.warnEl);

    ui.tip = h("div", { class: "tip glass", role: "tooltip" });
    ui.panelBody = h("div", { class: "body" });
    ui.tabs = h("div", { class: "tabs" });
    ui.panel = h("div", { class: "panel glass" },
      h("div", { class: "ph" },
        h("h3", { class: "mark" }, "Ver", h("span", { class: "i" }, "ı", h("b")), "dot"),
        h("button", { class: "icon-btn", title: "Close (Esc)", html: ICON.close, onclick: () => togglePanel(false) })),
      ui.tabs, ui.panelBody);
    ui.layer = h("div");
    root.append(ui.panel, ui.hud, ui.tip, ui.layer);
    document.documentElement.append(ui.host);

    wireHud();
    wireTip();
  }

  // ------------------------------------------------------------------ theme
  function applyTheme() {
    const bg = getComputedStyle(document.body).backgroundColor;
    const m = (bg.match(/[\d.]+/g) || ["0", "0", "0"]).map(Number);
    const [r, g, b, a = 1] = m;
    const solid = a === 0 ? "rgb(0,0,0)" : `rgb(${r},${g},${b})`;
    const lum = a === 0 ? 0 : (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    document.documentElement.style.setProperty("--xtl-ring", solid);
    ui.host.style.setProperty("--bg-solid", solid);
    const theme = lum > 0.5 ? "light" : "dark";
    if (ui.host.dataset.theme !== theme) ui.host.dataset.theme = theme;
  }

  // ------------------------------------------------------------------ tweet discovery
  // X keeps renaming/removing its data-testid labels, so each lookup tries the old label first,
  // then structure X can't easily drop: /status/ links, lang="" on tweet text, profile_images avatars.
  const ARTICLE = "article";
  const STATUS_RX = /\/status\/(\d{5,25})(?:[/?#]|$)/;

  function statusId(article) {
    const withTime = article.querySelector('a[href*="/status/"] time')?.closest("a");
    const first = withTime || [...article.querySelectorAll('a[href*="/status/"]')].find((a) => STATUS_RX.test(a.getAttribute("href") || ""));
    return first?.getAttribute("href")?.match(STATUS_RX)?.[1] || null;
  }

  function hashId(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
    return "h" + (h >>> 0).toString(36);
  }

  function tweetId(article) {
    const real = statusId(article);
    if (real) return real;
    // last resort: a stable id from the tweet's own text
    const txt = (article.textContent || "").replace(/\s+/g, " ").trim().slice(0, 300);
    return txt.length >= CFG.minLen ? hashId(txt) : null;
  }

  function textEl(article) {
    const byTestId = article.querySelector('[data-testid="tweetText"]');
    if (byTestId) return byTestId;
    // tweet text divs carry lang="..."; pick the longest one (the main post, not a quoted snippet)
    let best = null;
    for (const el of article.querySelectorAll("div[lang], span[lang]")) {
      if (el.parentElement?.closest("[lang]") && article.contains(el.parentElement.closest("[lang]"))) continue;
      if (!best || el.textContent.length > best.textContent.length) best = el;
    }
    return best;
  }

  function isPromoted(article) {
    if (article.closest('[data-testid="placementTracking"]')) return true;
    return [...article.querySelectorAll("span")].some((s) => /^(Ad|Promoted)$/.test(s.textContent.trim()));
  }

  function extract(article, id) {
    if (isPromoted(article)) return null;
    const tEl = textEl(article);
    let text = tEl?.innerText.trim() || "";
    if (tEl) tEl.setAttribute("data-xtl-text", "");
    if (!text) {
      text = (article.innerText || "").split("\n").map((l) => l.trim())
        .filter((l) => l.length > 2 && !/^[\d.,KMBk·\s]+$/.test(l) && !/^(Show more|Translate post|Quote|Repost|Reply)$/i.test(l))
        .slice(2).join("\n");
    }
    const card = article.querySelector('[data-testid="card.wrapper"]');
    if (card) {
      const ct = card.innerText.replace(/\s+/g, " ").trim();
      if (ct) text += `\n[link preview] ${ct.slice(0, 240)}`;
    }
    if (text.length < CFG.minLen) return null;
    const nameEl = article.querySelector('[data-testid="User-Name"]');
    const lines = (article.innerText || "").split("\n").map((l) => l.trim()).filter(Boolean);
    const handleAt = lines.findIndex((l) => /@\w{1,15}/.test(l));
    const author = (nameEl ? nameEl.innerText : lines.slice(0, handleAt >= 0 && handleAt < 3 ? handleAt + 1 : 1).join(" ").replace(/\s·.*$/, ""))
      .replace(/\s*\n\s*/g, " ").slice(0, 80);
    const url = /^\d+$/.test(id) ? `https://x.com/i/status/${id}` : `https://x.com/search?q=${encodeURIComponent(text.slice(0, 80))}`;
    return { id, text: text.slice(0, 1200), author, url };
  }

  // on-screen id → the id its verdict lives under (differs when X hid the status link but we got it ahead)
  function effId(article) {
    const id = tweetId(article);
    return id ? S.alias.get(id) || id : null;
  }

  function aheadCount() {
    const cutoff = Date.now() - 10 * 60e3;
    let n = 0;
    for (const [id, t] of S.pre) if (t > cutoff && !S.seen.has(id)) n++;
    return n;
  }

  function markSeen(id) {
    if (!S.pre.has(id) || S.seen.has(id)) return;
    S.seen.add(id);
    const r = S.results.get(id);
    if (r) countResult(id, r);
    updateHud();
  }

  // tweets X downloaded but hasn't drawn yet (from prefetch.js)
  window.addEventListener("message", (e) => {
    if (e.source !== window || e.origin !== location.origin || e.data?.source !== "xtl-prefetch") return;
    if (!Array.isArray(e.data.tweets)) return;
    if (!S.enabled || !S.alive || !S.lookahead || document.visibilityState !== "visible") return;
    for (const raw of e.data.tweets.slice(0, 40)) {
      if (!raw || typeof raw.text !== "string" || typeof raw.id !== "string") continue;
      const id = String(raw?.id || "");
      if (!/^\d+$/.test(id) || S.results.has(id) || S.sent.has(id) || S.skipped.has(id)) continue;
      if (aheadCount() >= LOOKAHEAD_MAX) break;
      const text = String(raw.text || "").slice(0, 1200);
      if (text.length < CFG.minLen) { S.skipped.add(id); continue; }
      S.pre.set(id, Date.now());
      queue({ id, text, author: String(raw.author || "").slice(0, 80), url: `https://x.com/i/status/${id}`, pre: true });
    }
  });

  function queue(t) {
    S.meta.set(t.id, t);
    S.textIndex.set(normKey(t.text), t.id);
    S.sent.set(t.id, Date.now());
    S.pending.push(t);
    if (S.pending.length >= CFG.batch) flush();
    else if (!S.timer) S.timer = setTimeout(flush, CFG.wait);
    updateHud();
  }

  function flush() {
    clearTimeout(S.timer);
    S.timer = null;
    while (S.pending.length) send({ type: "xtl-analyze", tweets: S.pending.splice(0, CFG.batch) });
  }

  function scan() {
    if (!S.enabled || !S.alive) return;
    const now = Date.now();
    for (const article of document.querySelectorAll(ARTICLE)) {
      const id = effId(article);
      if (!id) continue;
      if (S.pre.has(id)) markSeen(id);
      const r = S.results.get(id);
      if (r) {
        ensureBadge(article, id, r);
        if (r.dot === "grey" && now - (S.sent.get(id) || 0) > CFG.greyTimeout) {
          const t = S.meta.get(id) || extract(article, id);
          if (t) queue(t); // still stuck — the worker probably restarted; ask again
        }
        continue;
      }
      if (S.sent.has(id) || S.skipped.has(id)) continue;
      if ((S.retryAt.get(id) || 0) > now) continue;
      const t = extract(article, id);
      if (!t) { S.skipped.add(id); continue; }
      const preId = S.textIndex.get(normKey(t.text));
      if (preId && preId !== id) { S.alias.set(id, preId); markSeen(preId); continue; } // already checked ahead
      queue(t);
    }
  }

  // ------------------------------------------------------------------ per-tweet badge
  function place(article, host) {
    const av = article.querySelector('[data-testid="Tweet-User-Avatar"]') || article.querySelector('img[src*="profile_images"]');
    const ar = article.getBoundingClientRect();
    let left = 16, top = 12, size = 40;
    if (av) {
      const r = av.getBoundingClientRect();
      if (r.width) { left = r.left - ar.left; top = r.top - ar.top; size = Math.min(r.width, r.height); }
    }
    const css = `left:${left}px;top:${top}px;width:${size}px;height:${size}px`;
    if (host.dataset.pos !== css) { host.dataset.pos = css; host.style.cssText = css; }
  }

  function ensureBadge(article, id, r) {
    if (!article.dataset.xtlPos) {
      if (getComputedStyle(article).position === "static") article.style.position = "relative";
      article.dataset.xtlPos = "1";
    }
    let host = article.querySelector(":scope > .xtl-badge-host");
    if (!host) {
      host = h("div", { class: "xtl-badge-host" });
      const sr = host.attachShadow({ mode: "open" });
      sr.append(h("style", {}, BADGE_CSS), h("div", { class: "wrap" }));
      wireBadge(host, sr);
      article.append(host);
    }
    place(article, host);
    const key = `${id}:${r._v}:${S.saved.has(id) ? 1 : 0}`;
    if (host.dataset.key !== key) {
      const prevDot = host.dataset.id === id ? host.dataset.dot : null;
      host.dataset.key = key;
      host.dataset.id = id;
      host.dataset.dot = r.dot || "";
      renderBadge(host, id, r, prevDot);
    }
    if ((article.dataset.xtl || "") !== (r.dot || "")) article.dataset.xtl = r.dot || "";
  }

  function renderBadge(host, id, r, prevDot) {
    const wrap = host.shadowRoot.querySelector(".wrap");
    wrap.replaceChildren();
    if (r.dot) {
      const d = h("button", { class: `dot ${r.dot}`, "aria-label": LABEL[r.dot], html: ICON[r.dot] });
      if (r.dot !== "grey" && (prevDot === "grey" || r._fresh)) {
        d.classList.add("pop");
        d.append(h("span", { class: "ripple" }));
        d.addEventListener("animationend", (e) => { if (e.animationName === "pop") d.classList.remove("pop"); });
      }
      wrap.append(d);
    }
    if (r.idea) {
      const on = S.saved.has(id);
      const b = h("button", { class: `bulb${on ? " on" : ""}`, "aria-label": on ? "Saved idea" : "Save idea", html: ICON.bulb });
      wrap.append(b);
      if (on && r._fresh && !r._celebrated) {
        r._celebrated = true;
        b.classList.add("fresh");
        requestAnimationFrame(() => celebrate(b));
      }
    }
  }

  function wireBadge(host, sr) {
    const kindOf = (btn) => (btn.classList.contains("bulb") ? "bulb" : "dot");
    sr.addEventListener("click", (e) => {
      const btn = e.target.closest("button");
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      if (kindOf(btn) === "bulb") toggleIdea(host.dataset.id, btn);
      else if (!btn.classList.contains("grey")) toggleTip(btn, host.dataset.id, "dot");
    });
    sr.addEventListener("pointerover", (e) => {
      const btn = e.target.closest("button");
      if (btn) hoverTip(btn, host.dataset.id, kindOf(btn));
    });
    sr.addEventListener("pointerout", (e) => {
      const btn = e.target.closest("button");
      if (btn && !btn.contains(e.relatedTarget)) scheduleHide();
    });
    // stop X from opening the tweet / profile when tapping our badge
    for (const ev of ["mousedown", "pointerdown", "mouseup"]) sr.addEventListener(ev, (e) => { if (e.target.closest("button")) e.stopPropagation(); });
  }

  // ------------------------------------------------------------------ hover card
  const tipS = { anchor: null, id: null, kind: null, pinned: false, showT: 0, hideT: 0 };

  function wireTip() {
    ui.tip.addEventListener("pointerenter", () => clearTimeout(tipS.hideT));
    ui.tip.addEventListener("pointerleave", scheduleHide);
    window.addEventListener("scroll", () => {
      if (!ui.tip.classList.contains("show")) return;
      if (!tipS.pinned || !tipS.anchor?.isConnected) hideTip();
      else positionTip();
    }, { passive: true });
  }

  function hoverTip(anchor, id, kind) {
    if (tipS.pinned) return;
    clearTimeout(tipS.hideT);
    clearTimeout(tipS.showT);
    tipS.showT = setTimeout(() => showTip(anchor, id, kind, false), 90);
  }
  function scheduleHide() {
    clearTimeout(tipS.showT);
    if (tipS.pinned) return;
    tipS.hideT = setTimeout(hideTip, 240);
  }
  function toggleTip(anchor, id, kind) {
    if (tipS.pinned && tipS.id === id && tipS.kind === kind) return hideTip();
    showTip(anchor, id, kind, true);
  }
  function hideTip() {
    ui.tip.classList.remove("show", "pinned");
    tipS.pinned = false;
    tipS.anchor = null;
  }

  function sourceChip(s) {
    const host = hostOf(s.url);
    const label = /^[\w.-]+\.[a-z]{2,}$/i.test(s.title || "") ? s.title : host.includes("vertexaisearch") ? (s.title || "source") : host;
    let hue = 0;
    for (const ch of label) hue = (hue * 31 + ch.charCodeAt(0)) % 360;
    return h("a", { class: "src", href: safeHref(s.url), target: "_blank", rel: "noopener noreferrer", title: s.title || label },
      h("span", { class: "fav", style: `background:hsl(${hue} 65% 45%)` }, label[0]?.toUpperCase() || "?"),
      h("span", {}, label));
  }

  function showTip(anchor, id, kind, pin) {
    const r = S.results.get(id);
    if (!r) return;
    clearTimeout(tipS.hideT);
    const kids = [];
    if (kind === "bulb") {
      const on = S.saved.has(id);
      kids.push(
        h("div", { class: "th" }, h("span", { class: "pill idea" }, h("i"), on ? "Saved idea" : "Idea"),
          r.ideaTag ? h("span", { class: "via" }, r.ideaTag) : null),
        h("div", { class: "claim" }, r.ideaNote || "Worth a look"),
        h("div", { class: "hint" }, on ? "Click the bulb to remove from your ideas" : "Click the bulb to save it"));
    } else {
      kids.push(
        h("div", { class: "th" }, h("span", { class: `pill ${r.dot}` }, h("i"), LABEL[r.dot] || ""),
          r.method ? h("span", { class: "via" }, (r.method === "Not checked" ? "" : "via ") + r.method + (r.reused ? " · seen before" : "")) : null),
        r.claim ? h("div", { class: "claim" }, `“${r.claim}”`) : null,
        h("div", { class: "reason" }, r.reason || ""),
        r.sources?.length ? h("div", { class: "srcs" }, r.sources.map(sourceChip)) : null,
        h("div", { class: "hint" },
          r.dot === "red" && S.blur ? "Text is blurred — click it to reveal · " : "",
          pin ? "Pinned · click the dot again or press Esc" : "Click the dot to pin"));
    }
    ui.tip.replaceChildren(...kids.filter(Boolean));
    tipS.anchor = anchor;
    tipS.id = id;
    tipS.kind = kind;
    tipS.pinned = pin;
    ui.tip.classList.toggle("pinned", pin);
    ui.tip.classList.add("show");
    positionTip();
  }

  function positionTip() {
    const a = tipS.anchor?.getBoundingClientRect();
    if (!a) return;
    const w = ui.tip.offsetWidth, hgt = ui.tip.offsetHeight;
    let top = a.bottom + 10;
    let origin = "top";
    if (top + hgt > innerHeight - 8) { top = a.top - hgt - 10; origin = "bottom"; }
    const left = Math.min(Math.max(8, a.left - 14), innerWidth - w - 8);
    ui.tip.style.top = `${Math.max(8, top)}px`;
    ui.tip.style.left = `${left}px`;
    ui.tip.style.transformOrigin = `${origin} left`;
  }

  // ------------------------------------------------------------------ ideas
  function toggleIdea(id, btn) {
    const r = S.results.get(id);
    const m = S.meta.get(id) || {};
    const save = !S.saved.has(id);
    if (save) { S.saved.add(id); celebrate(btn); } else S.saved.delete(id);
    btn.classList.toggle("on", save);
    send({
      type: "xtl-idea",
      save,
      tweet: { id, author: m.author || "", text: m.text || "", url: m.url || `https://x.com/i/status/${id}`, tag: r?.ideaTag, note: r?.ideaNote }
    });
    if (tipS.id === id && ui.tip.classList.contains("show")) showTip(btn, id, "bulb", tipS.pinned);
  }

  function celebrate(btn) {
    const r = btn.getBoundingClientRect();
    if (!r.width) return;
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    for (let i = 0; i < 12; i++) {
      const p = h("span", { class: "spark", style: `left:${cx}px;top:${cy}px` });
      ui.layer.append(p);
      const ang = (Math.PI * 2 * i) / 12 + Math.random() * 0.5;
      const dist = 16 + Math.random() * 22;
      p.animate([
        { transform: "translate(-50%,-50%) scale(1)", opacity: 1 },
        { transform: `translate(calc(-50% + ${Math.cos(ang) * dist}px), calc(-50% + ${Math.sin(ang) * dist}px)) scale(0)`, opacity: 0 }
      ], { duration: 600 + Math.random() * 300, easing: "cubic-bezier(.2,.7,.3,1)" }).onfinish = () => p.remove();
    }
    const target = ui.counts.ideas.getBoundingClientRect();
    if (!target.width) return;
    const g = h("span", { class: "ghost", html: ICON.bulb, style: `left:${cx}px;top:${cy}px` });
    ui.layer.append(g);
    const dx = target.left + target.width / 2 - cx, dy = target.top + target.height / 2 - cy;
    g.animate([
      { transform: "translate(-50%,-50%) scale(.6)", opacity: 0 },
      { transform: "translate(-50%,-50%) scale(1.5)", opacity: 1, offset: 0.15 },
      { transform: `translate(calc(-50% + ${dx * 0.3}px), calc(-50% + ${dy * 0.3 - 70}px)) scale(1.3)`, opacity: 1, offset: 0.45 },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(.35)`, opacity: 0.3 }
    ], { duration: 1050, delay: 150, easing: "cubic-bezier(.55,0,.35,1)", fill: "backwards" }).onfinish = () => {
      g.remove();
      bumpCounter("ideas");
    };
  }

  // ------------------------------------------------------------------ results from the background worker
  function onResult(id, result, cached) {
    if (result.status === "error") {
      S.sent.delete(id);
      S.retryAt.set(id, Date.now() + CFG.errorBackoff);
      if (result.reason && /key|limit|reload|built-in AI|AI model/i.test(result.reason)) setWarn(result.reason);
      updateHud();
      return;
    }
    const prev = S.results.get(id);
    const r = { ...result, _v: ++S.ver, _fresh: !cached, _celebrated: prev?._celebrated };
    S.results.set(id, r);
    if (S.warn && !/reload/i.test(S.warn)) setWarn("");

    // look-ahead tweets only count once they're actually on screen (see markSeen)
    if (!S.pre.has(id) || S.seen.has(id)) countResult(id, r);
    for (const article of document.querySelectorAll(ARTICLE)) {
      if (effId(article) === id) ensureBadge(article, id, r);
    }
    updateHud();
  }

  function countResult(id, r) {
    if (r.dot && r.dot !== "grey" && S.counted.get(id) !== r.dot) {
      const old = S.counted.get(id);
      if (old) S.session[old]--;
      S.session[r.dot]++;
      S.counted.set(id, r.dot);
      bumpCounter(r.dot);
      pushLog(id, r);
      if (ui.panel.classList.contains("open") && S.tab === "live") renderPanel();
    }
  }

  function pushLog(id, r) {
    const m = S.meta.get(id) || {};
    S.log = S.log.filter((e) => e.id !== id);
    S.log.unshift({ id, dot: r.dot, reason: r.reason, claim: r.claim, author: m.author || "", text: m.text || "", url: m.url || `https://x.com/i/status/${id}`, t: Date.now() });
    if (S.log.length > CFG.logMax) S.log.length = CFG.logMax;
  }

  // ------------------------------------------------------------------ HUD
  function busyCount() {
    let n = 0;
    for (const id of S.sent.keys()) {
      if (S.pre.has(id) && !S.seen.has(id)) continue; // working ahead quietly
      const r = S.results.get(id);
      if (!r || r.dot === "grey") n++;
    }
    return n;
  }

  function updateHud() {
    if (!ui.hud) return;
    const vals = { ...S.session, ideas: S.saved.size };
    for (const [k, el] of Object.entries(ui.counts)) {
      const b = el.querySelector("b");
      if (b.textContent !== String(vals[k])) b.textContent = vals[k];
    }
    const busy = busyCount();
    let ready = 0;
    for (const id of S.pre.keys()) {
      const r = S.results.get(id);
      if (!S.seen.has(id) && r && r.dot !== "grey") ready++;
    }
    ui.hud.classList.toggle("busy", busy > 0);
    ui.hud.classList.toggle("ahead", !busy && ready > 0);
    ui.check.textContent = busy ? `checking ${busy}` : ready ? `⚡ ${ready} ready ahead` : "";
    ui.hud.classList.toggle("warned", !!S.warn);
    ui.warnEl.textContent = S.warn;
  }

  function bumpCounter(k) {
    const el = ui.counts[k];
    if (!el) return;
    el.classList.remove("bump");
    void el.offsetWidth;
    el.classList.add("bump");
  }

  function setWarn(msg) {
    S.warn = msg;
    updateHud();
  }

  function wireHud() {
    let drag = null;
    ui.hud.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const r = ui.hud.getBoundingClientRect();
      drag = { sx: e.clientX, sy: e.clientY, ox: r.left, oy: r.top, moved: false };
      try { ui.hud.setPointerCapture(e.pointerId); } catch {}
    });
    ui.hud.addEventListener("pointermove", (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
      if (!drag.moved && Math.hypot(dx, dy) < 5) return;
      drag.moved = true;
      ui.hud.classList.add("dragging");
      moveHud(drag.ox + dx, drag.oy + dy);
      if (ui.panel.classList.contains("open")) positionPanel();
    });
    ui.hud.addEventListener("pointerup", () => {
      if (!drag) return;
      const moved = drag.moved;
      drag = null;
      ui.hud.classList.remove("dragging");
      if (moved) {
        const r = ui.hud.getBoundingClientRect();
        try { chrome.storage.local.set({ hudPos: { x: r.left / innerWidth, y: r.top / innerHeight } }); } catch {}
      } else togglePanel();
    });
    window.addEventListener("resize", () => {
      const r = ui.hud.getBoundingClientRect();
      moveHud(r.left, r.top);
      if (tipS.anchor) positionTip();
      if (ui.panel.classList.contains("open")) positionPanel();
    });
  }

  function moveHud(x, y) {
    const r = ui.hud.getBoundingClientRect();
    const left = Math.min(Math.max(8, x), innerWidth - r.width - 8);
    const top = Math.min(Math.max(8, y), innerHeight - r.height - 8);
    Object.assign(ui.hud.style, { left: `${left}px`, top: `${top}px`, bottom: "auto" });
  }

  // ------------------------------------------------------------------ panel
  function togglePanel(force) {
    const open = force ?? !ui.panel.classList.contains("open");
    ui.panel.classList.toggle("open", open);
    if (open) {
      hideTip();
      send({ type: "xtl-status" }).then((st) => { if (st) { S.stats = st.stats; S.cooldowns = st.cooldowns || {}; if (S.tab === "usage") renderPanel(); } });
      renderPanel();
      positionPanel();
    }
  }

  function positionPanel() {
    const r = ui.hud.getBoundingClientRect();
    const w = Math.min(370, innerWidth - 16);
    ui.panel.style.width = `${w}px`;
    ui.panel.style.left = `${Math.min(Math.max(8, r.left), innerWidth - w - 8)}px`;
    if (r.top > innerHeight / 2) {
      ui.panel.style.top = "auto";
      ui.panel.style.bottom = `${innerHeight - r.top + 10}px`;
      ui.panel.style.transformOrigin = "bottom left";
    } else {
      ui.panel.style.bottom = "auto";
      ui.panel.style.top = `${r.bottom + 10}px`;
      ui.panel.style.transformOrigin = "top left";
    }
  }

  function renderPanel() {
    const tab = (key, label, n) =>
      h("button", { class: `tab${S.tab === key ? " on" : ""}`, onclick: () => { S.tab = key; renderPanel(); } },
        label, n != null ? h("span", { class: "n" }, String(n)) : null);
    ui.tabs.replaceChildren(
      tab("live", "Live", S.log.length),
      tab("ideas", "Ideas", S.ideas.length),
      tab("usage", "Usage & settings"));
    const body = S.tab === "ideas" ? renderIdeas() : S.tab === "usage" ? renderUsage() : renderLive();
    ui.panelBody.replaceChildren(...[S.warn ? h("div", { class: "bannerwarn" }, S.warn) : null, ...body].flat().filter(Boolean));
  }

  function renderLive() {
    const chip = (key, label, dot) => h("button", { class: `chip${S.filter === key ? " on" : ""}`, onclick: () => { S.filter = key; renderPanel(); } }, dot ? h("i", { class: dot }) : null, label);
    const list = S.log.filter((e) => S.filter === "all" || e.dot === S.filter);
    return [
      h("div", { class: "chips" }, chip("all", "All"), chip("red", "False", "r"), chip("amber", "Unverified", "a"), chip("green", "Verified", "g")),
      list.length
        ? list.map((e, i) =>
          h("div", { class: "item", style: `animation-delay:${Math.min(i, 10) * 25}ms`, title: "Jump to tweet", onclick: () => jumpTo(e.id, e.url) },
            h("div", { class: `bar ${e.dot}` }),
            h("div", { class: "main" },
              h("div", { class: "top" }, h("b", {}, e.author.split(" @")[0] || "Tweet"), h("span", {}, LABEL[e.dot]), h("span", { class: "t" }, ago(e.t))),
              h("div", { class: "txt" }, e.claim || e.text),
              h("div", { class: "sub" }, e.reason || ""))))
        : h("div", { class: "empty" }, h("div", { class: "big" }, "🔍"), "Nothing here yet — keep scrolling.")
    ];
  }

  function renderIdeas() {
    const q = S.ideaQuery.toLowerCase();
    const list = S.ideas.filter((i) => !q || `${i.tag} ${i.note} ${i.text} ${i.author}`.toLowerCase().includes(q));
    const search = h("input", { class: "search", placeholder: "Search ideas…", value: S.ideaQuery });
    search.addEventListener("input", () => {
      S.ideaQuery = search.value;
      const pos = search.selectionStart;
      renderPanel();
      const s2 = ui.panelBody.querySelector(".search");
      s2.focus();
      s2.setSelectionRange(pos, pos);
    });
    search.addEventListener("keydown", (e) => e.stopPropagation()); // don't trigger X shortcuts
    const copyAll = h("button", { class: "chip", onclick: async (e) => {
      const md = list.map((i) => `- **[${i.tag}]** ${i.note}\n  ${i.text.replace(/\n/g, " ")} — ${i.author}\n  ${i.url}`).join("\n");
      try { await navigator.clipboard.writeText(md); e.target.textContent = "Copied ✓"; } catch { e.target.textContent = "Copy failed"; }
    } }, "Copy as Markdown");
    return [
      search,
      list.length ? h("div", { class: "chips" }, copyAll) : null,
      list.length
        ? list.slice(0, 150).map((i, n) =>
          h("div", { class: "item idea-item" },
            h("div", { class: "bar idea" }),
            h("div", { class: "main" },
              h("div", { class: "tagchip" }, i.tag),
              h("div", { class: "txt" }, i.note || "Idea"),
              h("div", { class: "sub" }, `${i.author.split(" @")[0]} — ${i.text}`),
              h("div", { class: "acts" },
                h("button", { onclick: () => jumpTo(i.id, i.url) }, "Open"),
                h("button", { class: "dd", onclick: (e) => { e.stopPropagation(); runDeep(i.id); } },
                  S.deepBusy.has(i.id) ? "Analysing…" : i.deep && S.expanded.has(i.id) ? "Hide deep dive" : "Deep dive"),
                h("button", { class: "del", onclick: (e) => { e.stopPropagation(); S.saved.delete(i.id); send({ type: "xtl-idea", save: false, tweet: { id: i.id } }); } }, "Remove")),
              S.expanded.has(i.id) ? deepView(i) : null)))
        : h("div", { class: "empty" }, h("div", { class: "big" }, "💡"), q ? "No ideas match that search." : "No ideas yet. Bulbs you see on X land here.")
    ];
  }

  // ------------------------------------------------------------------ deep dive
  function runDeep(id) {
    const idea = S.ideas.find((x) => x.id === id);
    if (idea?.deep) {
      S.expanded.has(id) ? S.expanded.delete(id) : S.expanded.add(id);
      return renderPanel();
    }
    if (S.deepBusy.has(id)) return;
    S.deepBusy.add(id);
    S.deepErr.delete(id);
    S.expanded.add(id);
    renderPanel();
    send({ type: "xtl-deepdive", id }).then((res) => {
      S.deepBusy.delete(id);
      if (res?.ok) {
        const cur = S.ideas.find((x) => x.id === id);
        if (cur) cur.deep = res.deep;
      } else S.deepErr.set(id, res?.error || "Couldn't reach the background worker — reload X");
      if (ui.panel.classList.contains("open") && S.tab === "ideas") renderPanel();
    });
  }

  function deepView(i) {
    if (S.deepErr.has(i.id)) return h("div", { class: "derr" }, S.deepErr.get(i.id));
    if (!i.deep) return h("div", { class: "deep" }, h("div", { class: "shim" }), h("div", { class: "shim w2" }), h("div", { class: "shim w3" }));
    const d = i.deep;
    const enc = encodeURIComponent(d.prompt);
    const open = (label, url) => h("a", { class: "chip link", href: url, target: "_blank", rel: "noopener noreferrer" }, label);
    return h("div", { class: "deep", onclick: (e) => e.stopPropagation() },
      h("div", { class: "dsec" }, "Summary"),
      h("p", {}, d.summary),
      d.why ? h("p", { class: "why" }, `→ ${d.why}`) : null,
      d.questions?.length ? [h("div", { class: "dsec" }, "Questions that decide it"), h("ol", {}, d.questions.map((qq) => h("li", {}, qq)))] : null,
      h("div", { class: "dsec" }, "Research prompt"),
      h("pre", { class: "prompt" }, d.prompt),
      h("div", { class: "chips" },
        h("button", { class: "chip on", onclick: async (e) => {
          try { await navigator.clipboard.writeText(d.prompt); e.target.textContent = "Copied ✓"; } catch { e.target.textContent = "Copy failed"; }
        } }, "Copy prompt"),
        open("Claude ↗", `https://claude.ai/new?q=${enc}`),
        open("ChatGPT ↗", `https://chatgpt.com/?q=${enc}`),
        open("Perplexity ↗", `https://www.perplexity.ai/search?q=${enc}`)));
  }

  function renderUsage() {
    const st = S.stats && S.stats.day ? S.stats : {};
    const row = (k, v) => h("div", { class: "row" }, h("span", { class: "k" }, k), h("span", { class: "v" }, v));
    const state = (key) => {
      const entries = Object.entries(S.cooldowns).filter(([p, c]) => p.startsWith(key) && c.until > Date.now());
      if (!entries.length) return h("span", { class: "state ok" }, h("i"), "Ready");
      const until = Math.max(...entries.map(([, c]) => c.until));
      const t = new Date(until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      return h("span", { class: "state cool", title: entries[0][1].why || "" }, h("i"), `Paused until ${t}`);
    };
    const sw = (on, fn) => h("button", { class: `switch${on ? " on" : ""}`, role: "switch", "aria-checked": String(on), onclick: fn });
    return [
      h("div", { class: "sec" }, "This session"),
      row("🟢 Verified", S.session.green),
      row("🔴 Likely false", S.session.red),
      row("🟠 Unverified", S.session.amber),
      h("div", { class: "sec" }, "Free quota used today"),
      row(h("span", {}, "Tweet sorting (Groq) ", state("groq:")), st.classify || 0),
      row(h("span", {}, "Google Search checks ", state("gemini")), st.gemini || 0),
      row(h("span", {}, "Web search checks ", state("groqSearch")), st.groqSearch || 0),
      h("div", { class: "sec" }, "Settings"),
      h("div", { class: "row" }, h("span", { class: "k" }, "Check ahead of scroll"),
        sw(S.lookahead, () => chrome.storage.local.set({ lookahead: !S.lookahead }))),
      h("div", { class: "row" }, h("span", { class: "k" }, "Blur likely-false tweets"),
        sw(S.blur, () => chrome.storage.local.set({ blurFalse: !S.blur }))),
      h("div", { class: "row" }, h("span", { class: "k" }, "Enabled on X"),
        sw(S.enabled, () => chrome.storage.local.set({ enabled: !S.enabled }))),
      h("div", { class: "row" }, h("span", { class: "k" }, "API keys & models"), h("span", { class: "v" }, "Extension icon → Settings"))
    ];
  }

  function jumpTo(id, url) {
    for (const a of document.querySelectorAll(ARTICLE)) {
      if (effId(a) === id) {
        a.scrollIntoView({ behavior: "smooth", block: "center" });
        a.animate([{ backgroundColor: "rgba(29,155,240,.18)" }, { backgroundColor: "transparent" }], { duration: 1800, easing: "ease-out" });
        return;
      }
    }
    const safe = safeHref(url);
    if (safe !== "#") window.open(safe, "_blank", "noopener");
  }

  // ------------------------------------------------------------------ settings & storage sync
  function applyEnabled() {
    document.documentElement.toggleAttribute("data-xtl-off", !S.enabled);
    if (ui.hud) ui.hud.style.display = S.enabled ? "" : "none";
    if (!S.enabled) { hideTip(); togglePanel(false); }
    else scan();
  }
  function applyBlur() {
    document.documentElement.toggleAttribute("data-xtl-blur", S.blur);
  }
  function setIdeas(ideas) {
    S.ideas = Array.isArray(ideas) ? ideas : [];
    S.saved = new Set(S.ideas.map((i) => i.id));
    updateHud();
    scan();
    if (ui.panel?.classList.contains("open") && S.tab === "ideas") renderPanel();
  }

  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== "local" || !S.alive) return;
    if (ch.enabled) { S.enabled = ch.enabled.newValue !== false; applyEnabled(); }
    if (ch.blurFalse) { S.blur = !!ch.blurFalse.newValue; applyBlur(); }
    if (ch.lookahead) S.lookahead = ch.lookahead.newValue !== false;
    if (ch.ideas) setIdeas(ch.ideas.newValue);
    if (ch.stats) S.stats = ch.stats.newValue;
    if (ch.cooldowns) S.cooldowns = ch.cooldowns.newValue || {};
    if ((ch.stats || ch.cooldowns || ch.enabled || ch.blurFalse || ch.lookahead) && ui.panel?.classList.contains("open") && S.tab === "usage") renderPanel();
    if ((ch.hasGroqKey && ch.hasGroqKey.newValue) || (ch.hasGeminiKey && ch.hasGeminiKey.newValue) || (ch.mode && ch.mode.newValue === "local")) { S.retryAt.clear(); setWarn(""); scan(); }
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === "xtl-result" && S.alive) onResult(msg.id, msg.result, msg.cached);
  });

  // reveal a blurred false tweet on click
  document.addEventListener("click", (e) => {
    if (!S.blur) return;
    const art = e.target.closest?.('article[data-xtl="red"]:not([data-xtl-reveal])');
    if (art && e.target.closest('[data-testid="tweetText"], [data-testid="tweetPhoto"], [data-xtl-text], img[src*="/media/"]')) {
      e.preventDefault();
      e.stopPropagation();
      art.setAttribute("data-xtl-reveal", "");
    }
  }, true);

  document.addEventListener("click", (e) => {
    if (tipS.pinned && !e.composedPath().includes(ui.tip)) hideTip();
  });
  document.addEventListener("keydown", (e) => {
    if (e.altKey && e.code === "KeyL") { e.preventDefault(); togglePanel(); }
    else if (e.key === "Escape") { hideTip(); togglePanel(false); }
  });

  // ------------------------------------------------------------------ boot
  let scanQueued = false;
  const observer = new MutationObserver(() => {
    if (scanQueued) return;
    scanQueued = true;
    requestAnimationFrame(() => { scanQueued = false; scan(); });
  });

  function loadFont() {
    try {
      if (typeof VERIDOT_FONTS === "undefined") return;
      for (const [weight, b64] of Object.entries(VERIDOT_FONTS)) {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const ext = weight.endsWith("-ext");
        const face = new FontFace("Veridot Sans", bytes, { weight: weight.replace("-ext", ""), ...(ext ? { unicodeRange: "U+0100-024F" } : {}) });
        document.fonts.add(face);
        face.load().catch(() => {});
      }
    } catch {}
  }

  function boot() {
    loadFont();
    buildUI();
    applyTheme();
    setInterval(applyTheme, 3000);
    chrome.storage.local.get(["enabled", "blurFalse", "lookahead", "ideas", "stats", "cooldowns", "hudPos", "hasGroqKey", "mode"]).then((s) => {
      S.enabled = s.enabled !== false;
      S.blur = !!s.blurFalse;
      S.lookahead = s.lookahead !== false;
      S.stats = s.stats || null;
      S.cooldowns = s.cooldowns || {};
      if (!s.hasGroqKey && s.mode !== "local") setWarn("Add your free Groq key — click the extension icon");
      if (s.hudPos) requestAnimationFrame(() => moveHud(s.hudPos.x * innerWidth, s.hudPos.y * innerHeight));
      applyBlur();
      setIdeas(s.ideas);
      applyEnabled();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    // keep badges glued to avatars when images/layout shift
    setInterval(() => { if (S.enabled && S.alive) scan(); }, 2000);
  }

  if (document.body) boot();
  else document.addEventListener("DOMContentLoaded", boot, { once: true });

})();
