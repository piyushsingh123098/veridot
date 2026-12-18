// X Truth Lens — look-ahead reader (runs in the page's own context).
// X downloads the next ~20 tweets as JSON before it draws them. This script reads those
// responses as they arrive and hands the tweets to the content script, so they can be
// checked before you scroll to them. It only reads; it never changes X's requests.

(() => {
  if (window.__xtlPrefetch) return;
  window.__xtlPrefetch = true;

  const TIMELINE_RX = /\/i\/api\/graphql\/[^/]+\/(HomeTimeline|HomeLatestTimeline|SearchTimeline|TweetDetail|UserTweets|UserTweetsAndReplies|ListLatestTweetsTimeline|CommunityTweetsTimeline|Bookmarks|Likes)/;
  const MAX_PER_RESPONSE = 40;

  const decode = (s) => s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

  function collect(json) {
    const out = [];
    const seen = new Set();
    const walk = (o, key) => {
      if (!o || typeof o !== "object" || out.length >= MAX_PER_RESPONSE) return;
      if (key === "quoted_status_result") return; // quoted tweets are context, not feed items
      if (Array.isArray(o)) { for (const v of o) walk(v); return; }
      if (o.promotedMetadata) return; // ads
      const legacy = o.legacy;
      if (o.rest_id && legacy && typeof legacy.full_text === "string" && !seen.has(o.rest_id)) {
        const text = decode(o.note_tweet?.note_tweet_results?.result?.text || legacy.full_text);
        if (!/^RT @/.test(text)) {
          const u = o.core?.user_results?.result || {};
          const name = u.core?.name || u.legacy?.name || "";
          const handle = u.core?.screen_name || u.legacy?.screen_name || "";
          seen.add(o.rest_id);
          out.push({ id: String(o.rest_id), text, author: handle ? `${name} @${handle}` : name });
        }
      }
      for (const [k, v] of Object.entries(o)) if (v && typeof v === "object") walk(v, k);
    };
    walk(json);
    return out;
  }

  function hand(json) {
    try {
      const tweets = collect(json);
      if (tweets.length) window.postMessage({ source: "xtl-prefetch", tweets }, location.origin);
    } catch {}
  }

  const origFetch = window.fetch;
  window.fetch = function (...args) {
    const p = origFetch.apply(this, args);
    try {
      const url = typeof args[0] === "string" ? args[0] : args[0]?.url || "";
      if (TIMELINE_RX.test(url)) p.then((r) => r.clone().json().then(hand)).catch(() => {});
    } catch {}
    return p;
  };

  const origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    try {
      if (TIMELINE_RX.test(String(url))) {
        this.addEventListener("load", () => {
          try {
            const body = this.responseType === "json" ? this.response : JSON.parse(this.responseText);
            hand(body);
          } catch {}
        });
      }
    } catch {}
    return origOpen.call(this, method, url, ...rest);
  };
})();
