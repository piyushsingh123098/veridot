// Veridot — welcome page: live phone demo, view switching, key setup

(() => {
  "use strict";
  const $ = (s, el = document) => el.querySelector(s);
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ---------------------------------------------------------------- views
  function go(view, push = true) {
    const toSetup = view === "setup";
    $("#home").hidden = toSetup;
    $("#setup").hidden = !toSetup;
    if (push) history.pushState({ view }, "", toSetup ? "#setup" : location.pathname);
    window.scrollTo({ top: 0, behavior: "instant" });
    if (toSetup) { startField(); setTimeout(() => $("#groqKey").focus({ preventScroll: true }), 50); }
  }
  document.addEventListener("click", (e) => {
    const g = e.target.closest("[data-go]");
    if (!g) return;
    e.preventDefault();
    go(g.dataset.go);
  });
  addEventListener("popstate", () => {
    if (location.hash === "#setup") go("setup", false);
    else if (!location.hash) go("home", false);
  });

  // ---------------------------------------------------------------- phone demo
  const BULB = '<svg viewBox="0 0 24 24"><path d="M9 18h6M10 21h4M12 2.8a6.2 6.2 0 0 0-3.6 11.3c.6.5 1 1.2 1 2V16h5.2v-.1c0-.8.4-1.5 1-2A6.2 6.2 0 0 0 12 2.8z"/></svg>';
  const MARK = {
    green: '<svg viewBox="0 0 16 16"><path d="M4 8.4l2.6 2.6L12 5.6" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    red: '<svg viewBox="0 0 16 16"><path d="M8 3.8v5.4" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/><circle cx="8" cy="12.2" r="1.4" fill="#fff"/></svg>',
    amber: '<svg viewBox="0 0 16 16"><path d="M5.9 6.1a2.2 2.2 0 1 1 3.1 2c-.7.3-1 .8-1 1.5" fill="none" stroke="#fff" stroke-width="2.1" stroke-linecap="round"/><circle cx="8" cy="12.4" r="1.3" fill="#fff"/></svg>'
  };
  const ACTS =
    '<span><svg viewBox="0 0 24 24"><path d="M4 5h16v11H9l-5 4z"/></svg>{c}</span>' +
    '<span><svg viewBox="0 0 24 24"><path d="M7 7h11l-3-3M17 17H6l3 3"/></svg>{r}</span>' +
    '<span><svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>{l}</span>' +
    '<span><svg viewBox="0 0 24 24"><path d="M5 20V10M12 20V4M19 20v-7"/></svg>{v}</span>';

  // Fictional accounts. Each post shows one thing the extension does.
  const POSTS = [
    { n: "Daily Bulletin", h: "dailybulletin_in", c: "#7a2e2e", t: "BREAKING: Internet to be shut down across India for 42 hours from tonight. Forward this before it gets deleted!", v: "red", why: "No official notice exists. A recurring hoax.", s: ["2.1K", "9.8K", "14K", "1.2M"] },
    { n: "Field Notes", h: "fieldnotes", c: "#1f5f4a", t: "Water boils at about 70°C on top of Everest, because the air pressure up there is roughly a third of sea level.", v: "green", s: ["84", "1.1K", "6.2K", "210K"] },
    { n: "Arjun Builds", h: "arjunbuilds", c: "#4b3f8f", t: "Startup idea: an AI receptionist for dental clinics that answers every call and books the slot. Clinics miss about 1 in 3 calls.", v: "idea", s: ["312", "540", "3.9K", "88K"] },
    { n: "Chip Wire", h: "chipwire", c: "#6b5a1f", t: "Sources say a new chip export rule lands next month. No official notice has been published yet.", v: "amber", why: "Only unnamed sources so far.", s: ["57", "230", "1.4K", "61K"] },
    { n: "Rohan", h: "rohan_k", c: "#2d5577", t: "Mess served poha again. Third day in a row. I'm starting to respect the commitment.", v: null, s: ["12", "4", "96", "2.3K"] },
    { n: "Market Pulse", h: "mktpulse", c: "#6e2f52", t: "Messaging apps will start charging ₹499 a month from Monday, says a forward going around. Share with family!", v: "red", why: "Old chain message. No app has announced this.", s: ["640", "3.3K", "5.1K", "402K"] },
    { n: "Growth Notes", h: "growthnotes", c: "#7a4a1d", t: "Reply to 20 niche posts a day with one genuinely useful insight before you post your own. My followers tripled in 6 weeks.", v: "idea", s: ["188", "702", "4.4K", "120K"] },
    { n: "Science Desk", h: "sciencedesk", c: "#235a63", t: "The Great Wall of China is not visible to the naked eye from the Moon. Astronauts have confirmed it for decades.", v: "green", s: ["95", "1.8K", "9.0K", "330K"] }
  ];

  const feed = $("#feed");
  const rig = $("#rig");
  const counts = { green: 0, red: 0, amber: 0, idea: 0 };

  function fit() {
    const s = Math.min((innerHeight * 0.97) / 844, (innerWidth * 0.5) / 390, 1.25);
    rig.style.setProperty("--s", Math.max(s, 0.55).toFixed(3));
  }
  addEventListener("resize", fit);
  fit();

  function makeCard(p) {
    const el = document.createElement("article");
    el.className = "tw";
    const initials = p.n.split(" ").map((w) => w[0]).join("").slice(0, 2);
    el.innerHTML =
      `<div class="av" style="--c:${p.c}">${initials}<span class="badge">${MARK[p.v] || ""}</span><span class="bulb">${BULB}</span></div>` +
      `<div class="body"><div class="who"><b>${p.n}</b> <span>@${p.h} · ${2 + POSTS.indexOf(p)}h</span></div>` +
      `<p>${p.t}</p>${p.why ? `<div class="whyw"><span class="why">${p.why}</span></div>` : ""}` +
      `<div class="acts">${ACTS.replace("{c}", p.s[0]).replace("{r}", p.s[1]).replace("{l}", p.s[2]).replace("{v}", p.s[3])}</div></div>`;
    feed.append(el);
    return { el, p, y: 0, h: 0, state: 0 };
  }

  const cards = POSTS.map(makeCard);
  let top = 0; // y of the first card; the rest stack under it using their live heights
  function layout() {
    let y = top;
    for (const c of cards) { c.h = c.el.offsetHeight; c.y = y; c.el.style.transform = `translateY(${y.toFixed(1)}px)`; y += c.h; }
  }
  layout();

  function bump(k) {
    counts[k]++;
    const b = $(`.phud b[data-k="${k}"]`);
    b.textContent = counts[k];
    b.classList.remove("bump");
    void b.offsetWidth;
    b.classList.add("bump");
  }

  function verdict(c) {
    c.el.classList.remove("checking");
    if (!c.p.v) return;
    c.el.classList.add(`v-${c.p.v}`);
    bump(c.p.v);
  }

  function reset(c) {
    c.state = 0;
    c.el.classList.remove("checking", "v-green", "v-red", "v-amber", "v-idea");
  }

  if (reduce) {
    // still image: everything already checked
    for (const c of cards) if (c.p.v) c.el.classList.add(`v-${c.p.v}`);
    setTimeout(layout, 600);
  } else {
    const SPEED = 36; // px per second in phone pixels
    const SCAN = 0.48; // posts get checked as they cross this line of the screen
    let last = performance.now();
    const started = last;
    const frame = (now) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      const screenH = feed.clientHeight || 740;
      top -= SPEED * dt;
      const first = cards[0];
      if (top + first.h < -10) { top += first.h; cards.push(cards.shift()); reset(first); }
      layout();
      for (const c of cards) {
        if (c.state === 0 && now - started > 700 && c.y + 30 < screenH * SCAN) {
          c.state = 1;
          if (c.p.v === "idea" || !c.p.v) {
            setTimeout(() => verdict(c), c.p.v ? 400 : 0);
          } else {
            c.el.classList.add("checking");
            setTimeout(() => verdict(c), 650 + Math.random() * 650);
          }
        }
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  // ---------------------------------------------------------------- setup: dot field
  let fieldOn = false;
  function startField() {
    if (fieldOn) return;
    fieldOn = true;
    const cv = $("#field");
    const ctx = cv.getContext("2d");
    const GAP = 15;
    const COLORS = ["0,186,124", "0,186,124", "255,173,31", "244,33,46"];
    let w, h, cols, rows, lit = [];
    const size = () => {
      const r = cv.getBoundingClientRect();
      const dpr = devicePixelRatio || 1;
      w = r.width; h = r.height;
      cv.width = w * dpr; cv.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cols = Math.ceil(w / GAP); rows = Math.ceil(h / GAP);
    };
    size();
    addEventListener("resize", size);
    const draw = (now) => {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = "rgba(237,235,230,0.13)";
      for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) ctx.fillRect(i * GAP + 6, j * GAP + 6, 1.6, 1.6);
      if (!reduce && Math.random() < 0.35) lit.push({ i: (Math.random() * cols) | 0, j: (Math.random() * rows) | 0, c: COLORS[(Math.random() * COLORS.length) | 0], t: now });
      lit = lit.filter((d) => now - d.t < 2200);
      for (const d of lit) {
        const k = (now - d.t) / 2200;
        const a = k < 0.15 ? k / 0.15 : 1 - (k - 0.15) / 0.85;
        ctx.fillStyle = `rgba(${d.c},${(a * 0.95).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(d.i * GAP + 6.8, d.j * GAP + 6.8, 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
      if (!reduce) requestAnimationFrame(draw);
    };
    if (reduce) {
      for (let n = 0; n < 40; n++) lit.push({ i: (Math.random() * 60) | 0, j: (Math.random() * 60) | 0, c: COLORS[n % 4], t: performance.now() - 300 });
    }
    requestAnimationFrame(draw);
  }

  // ---------------------------------------------------------------- setup: keys
  const hasChrome = typeof chrome !== "undefined" && chrome.storage?.local;
  const groq = $("#groqKey"), gemini = $("#geminiKey"), consent = $("#consent"), btn = $("#connect");
  let connected = false;

  function msg(id, text, cls = "") { const el = $(`#msg-${id}`); el.textContent = text; el.className = `msg ${cls}`; }
  function st(id, text, cls = "") { const el = $(`#st-${id}`); el.className = `st ${cls}`; el.replaceChildren(document.createElement("i"), text); }
  function highlight(k) { for (const c of document.querySelectorAll(".chk")) c.classList.toggle("focus", c.dataset.k === k); }

  groq.addEventListener("focus", () => highlight("groq"));
  gemini.addEventListener("focus", () => highlight("gemini"));
  for (const i of [groq, gemini]) i.addEventListener("blur", () => highlight(""));
  for (const b of document.querySelectorAll(".howto")) {
    b.addEventListener("click", () => {
      const steps = $(`#${b.getAttribute("aria-controls")}`);
      const open = steps.hidden;
      steps.hidden = !open;
      b.setAttribute("aria-expanded", String(open));
      b.textContent = open ? "Hide steps" : "Get a free key";
    });
  }
  for (const eye of document.querySelectorAll(".eye")) {
    eye.addEventListener("click", () => { const i = $(`#${eye.dataset.for}`); i.type = i.type === "password" ? "text" : "password"; });
  }

  if (hasChrome) {
    VeridotSecrets.get().then((s) => {
      if (s.groqKey) { groq.value = s.groqKey; st("sort", "Saved"); st("backup", "Saved"); }
      if (s.geminiKey) { gemini.value = s.geminiKey; st("google", "Saved"); }
      if (s.groqKey) consent.checked = true;
    });
  }

  $("#form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (connected) { location.href = "https://x.com/home"; return; }

    const g = groq.value.trim(), m = gemini.value.trim();
    let ok = true;
    $(".inp:has(#groqKey)").classList.toggle("bad", !g);
    if (!g) { msg("groq", "Paste your Groq key to continue. It starts with gsk_.", "bad"); ok = false; } else msg("groq", "");
    if (!consent.checked) { msg("consent", "Tick this box. Posts have to be sent out to be checked.", "bad"); ok = false; } else msg("consent", "");
    if (!ok) return;

    btn.disabled = true;
    btn.textContent = "Checking keys…";
    try {
      if (!hasChrome) throw new Error("Open this page from the installed extension to save keys.");
      await VeridotSecrets.set({ groqKey: g, geminiKey: m });
      await chrome.runtime.sendMessage({ type: "xtl-secrets-changed" });
      const res = await chrome.runtime.sendMessage({ type: "xtl-test-keys", keys: { groqKey: g, geminiKey: m } });
      if (!res) throw new Error("The extension didn't answer. Reload it on chrome://extensions and try again.");

      const gWarn = res.groq.ok && /not found/i.test(res.groq.msg);
      msg("groq", res.groq.ok ? (gWarn ? res.groq.msg : "Key works.") : `${res.groq.msg}. Check it and try again.`, res.groq.ok ? (gWarn ? "warn" : "ok") : "bad");
      $(".inp:has(#groqKey)").classList.toggle("bad", !res.groq.ok);
      st("sort", res.groq.ok ? "Connected" : "Key rejected", res.groq.ok ? "ok" : "bad");
      st("backup", res.groq.ok ? "Connected" : "Key rejected", res.groq.ok ? "ok" : "bad");

      if (m) {
        msg("gemini", res.gemini.ok ? "Key works." : `${res.gemini.msg}. You can leave it empty for now.`, res.gemini.ok ? "ok" : "bad");
        st("google", res.gemini.ok ? "Connected" : "Key rejected", res.gemini.ok ? "ok" : "bad");
      } else {
        msg("gemini", "Skipped. News gets checked with Groq web search only.", "");
        st("google", "Skipped");
      }

      if (res.groq.ok) {
        await chrome.runtime.sendMessage({ type: "xtl-reset-cooldowns" });
        connected = true;
        btn.textContent = "Open X";
        $("#done").hidden = false;
      } else btn.textContent = "Connect keys";
    } catch (err) {
      msg("groq", err.message, "bad");
      btn.textContent = "Connect keys";
    }
    btn.disabled = false;
  });

  // ---------------------------------------------------------------- setup: skip keys, use Chrome's built-in AI
  const skip = $("#skip");
  const LM_OPTS = { expectedInputs: [{ type: "text", languages: ["en"] }], expectedOutputs: [{ type: "text", languages: ["en"] }] };

  function skipMsg(text, cls = "") { msg("skip", text, cls); }

  skip.addEventListener("click", async () => {
    if (connected) { location.href = "https://x.com/home"; return; }
    if (typeof LanguageModel === "undefined") {
      skipMsg("This Chrome doesn't include built-in AI. Update Chrome to the latest version, or add a free Groq key above.", "bad");
      return;
    }
    skip.disabled = true;
    skip.textContent = "Checking your device…";
    try {
      const avail = await LanguageModel.availability(LM_OPTS);
      if (avail === "unavailable") {
        skipMsg("This device can't run Chrome's built-in AI. It needs about 22 GB free disk space and a 4 GB graphics card or 16 GB RAM. Add a free Groq key above instead.", "bad");
        skip.textContent = "Skip for now";
        skip.disabled = false;
        return;
      }
      if (avail !== "available") {
        // first run: Chrome downloads its model (a few GB), only allowed right after a click like this one
        skip.textContent = "Downloading Chrome's AI model…";
        const bar = document.createElement("div");
        bar.className = "progress";
        bar.append(document.createElement("i"));
        skip.after(bar);
        skip.textContent = "Downloading Chrome's AI model… 0%";
        skipMsg("A few GB, one time. This can take several minutes; keep this tab open.");
        // If Chrome never starts, say so instead of waiting silently.
        let moved = false;
        const stall = setTimeout(() => {
          if (!moved) skipMsg("Chrome hasn't started the download. Open chrome://on-device-internals in a new tab and check Model Status: it usually means low disk space or an unsupported graphics card. You can add a free key meanwhile.", "warn");
        }, 30000);
        try {
          const session = await LanguageModel.create({
            ...LM_OPTS,
            monitor(m) {
              m.addEventListener("downloadprogress", (e) => {
                const pct = Math.round((e.loaded || 0) * 100);
                if (pct > 0 && !moved) { moved = true; skipMsg("A few GB, one time. Keep this tab open."); }
                bar.firstChild.style.width = `${pct}%`;
                skip.textContent = pct >= 100 ? "Getting the model ready…" : `Downloading Chrome's AI model… ${pct}%`;
              });
            }
          });
          session.destroy?.();
        } finally {
          clearTimeout(stall);
          bar.remove();
        }
      }
      await chrome.storage.local.set({ mode: "local" });
      st("sort", "On device", "ok");
      st("google", "Off");
      st("backup", "Off");
      connected = true;
      skip.textContent = "Open X";
      btn.textContent = "Open X";
      skipMsg("Ready. Veridot will sort posts and save ideas on this device. Add keys later to fact-check news.", "ok");
    } catch (err) {
      skipMsg(`Couldn't set up on-device AI: ${err.message}. Add a free Groq key above instead.`, "bad");
      skip.textContent = "Skip for now";
    }
    skip.disabled = false;
  });

  if (location.hash === "#setup") go("setup", false);
})();
