# Veridot 1.0

Live fact-check badges on X, plus an auto-saving idea collector. Every service it uses is on a free tier.

| Badge on avatar | Meaning |
|---|---|
| 🟢 ✓ | Confirmed by live search, or well-established fact |
| 🔴 ! | Reliable sources contradict it, or it's a known hoax (only set after a live search) |
| 🟠 ? | News that couldn't be confirmed or denied |
| spinning ring | Checking now |
| 💡 | Actionable idea, auto-saved (click to unsave or save) |

Opinions, memes and personal posts get no badge.

## Setup

1. **Get a Groq key (required, free).** Go to https://console.groq.com/keys, sign in with Google, click **Create API Key**, and copy it (starts with `gsk_`).
2. **Get a Gemini key (recommended, free).** Go to https://aistudio.google.com/apikey, sign in, click **Create API key**, and copy it (starts with `AIza`).
3. **Unzip** `x-truth-lens.zip` into a folder you won't delete, for example `Documents/x-truth-lens`.
4. **Load it in Chrome.** Open `chrome://extensions`, switch on **Developer mode** (top right), click **Load unpacked**, and select the `x-truth-lens` folder (the one containing `manifest.json`).
5. **Paste your keys.** A setup tab opens automatically (or click the puzzle icon → X Truth Lens → **Settings**). Paste both keys and click **Test & save**. Both should show ✓.
6. **Pin it.** Click the puzzle icon in the toolbar and pin X Truth Lens.
7. **Open x.com** (reload if it was already open) and scroll. The HUD pill appears bottom-left.

## Using it

- **Hover a badge** to see the verdict, reason and sources. **Click it** to pin the card; Esc closes it.
- **Click the HUD** (or press **Alt+L**) for the panel: Live verdicts, saved Ideas, and Usage & settings. **Drag the HUD** anywhere.
- **Blur likely-false tweets** (panel → Usage & settings) hides hoaxes until you click them.
- **Export ideas** from the extension popup → Ideas → Export CSV or Copy Markdown.

## How it stays free

```
X feed ─▶ Groq Llama 3.3 70B sorts tweets in batches of 8 (falls back to Llama 3.1 8B at its limit)
           ├─ opinion / meme         → no badge
           ├─ stable fact, true      → 🟢
           ├─ news or doubtful claim → live search:
           │     1. Gemini 2.5 Flash-Lite + Google Search
           │     2. Groq gpt-oss-20b + web search (when Gemini's daily quota runs out)
           └─ idea                   → 💡 saved locally
```

- **Look-ahead:** X downloads the next ~20 tweets before drawing them. The extension reads that data (`prefetch.js`, read-only) and checks those tweets early, so badges appear instantly when you reach them. It stays at most 30 tweets ahead, only while the tab is visible, and on-screen tweets always go first. Toggle it in the HUD panel → Usage & settings.
- Results are cached per tweet and per claim, so a hoax copied by 50 accounts costs one check.
- The most alarming, most recent claims are checked first.
- When a service hits its free limit, it pauses automatically and resumes later instead of erroring.
- Free quotas reset daily around **1:30 PM IST**. When both checkers are paused, news shows 🟠 instead of guessing.

## Troubleshooting

- **No HUD or badges:** reload x.com. If still nothing, X changed its page structure; the selectors are at the top of `content.js` (`article[data-testid="tweet"]`, `tweetText`, `Tweet-User-Avatar`).
- **HUD says "Add your free Groq key":** paste it in the popup → Settings → Test & save.
- **"Model not found" on test:** Groq retired a model. Open Settings → Advanced and enter a current one from https://console.groq.com/docs/models.
- **Everything amber:** both free search quotas are used up for the day. Popup → Today shows when they resume.
- **"Extension was updated — reload this page":** you reloaded the extension; reload the X tab.

**No keys?** Click **Skip for now** on the setup page. Veridot then runs on Chrome's built-in AI (desktop only, about 22 GB free disk needed): ideas, deep dives and well-known facts work, but news can't be fact-checked and stays amber.

Keys are stored in the extension's private storage, never where X's page can reach them. Tweets are sent to Groq and Google for analysis. See `SECURITY.md` for the full security notes.
