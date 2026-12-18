// Veridot — where API keys live.
// Keys are kept in the extension's own IndexedDB (chrome-extension:// origin), NOT chrome.storage.local.
// chrome.storage.local is readable by content scripts, which run inside x.com's process; the extension's
// IndexedDB is not. chrome.storage.local only holds two booleans (hasGroqKey / hasGeminiKey) for the UI.

/* exported VeridotSecrets */
const VeridotSecrets = (() => {
  const open = () => new Promise((resolve, reject) => {
    const req = indexedDB.open("veridot", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("kv");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  async function run(mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("kv", mode);
      const req = fn(tx.objectStore("kv"));
      tx.oncomplete = () => { db.close(); resolve(req?.result); };
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
    });
  }

  const clean = (v) => String(v || "").trim().slice(0, 300);

  return {
    async get() {
      const v = (await run("readonly", (s) => s.get("keys"))) || {};
      return { groqKey: clean(v.groqKey), geminiKey: clean(v.geminiKey) };
    },
    async set(keys) {
      const next = { ...(await this.get()) };
      if ("groqKey" in keys) next.groqKey = clean(keys.groqKey);
      if ("geminiKey" in keys) next.geminiKey = clean(keys.geminiKey);
      await run("readwrite", (s) => s.put(next, "keys"));
      await chrome.storage.local.set({ hasGroqKey: !!next.groqKey, hasGeminiKey: !!next.geminiKey });
      return next;
    }
  };
})();
