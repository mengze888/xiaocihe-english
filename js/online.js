/* 在线增强功能：默认关闭，用户在设置里手动打开才联网。
   - 在线翻译：MyMemory（国内可直连，免费免密钥）→ Google gtx 兜底 → 失败退回本地规则引擎
   - 在线发音：百度翻译 TTS 音频（国内可直连）→ 播放失败自动退回系统引擎
   接口均不采集个人数据，仅发送要翻译/朗读的英文文本本身。 */
(function () {
  function online() { return typeof navigator === 'undefined' ? false : navigator.onLine; }
  function transEnabled() {
    return !!(window.Store && window.Store.getSettings().onlineTranslate) && online();
  }
  function speakEnabled() {
    return !!(window.Store && window.Store.getSettings().onlineSpeak) && online();
  }

  /* ---------- 在线翻译 ---------- */
  const transCache = new Map(); /* text → 中文，避免重复请求 */
  async function fetchWithTimeout(url, ms) {
    if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) return fetch(url, { signal: AbortSignal.timeout(ms) });
    return fetch(url);
  }
  async function translateOne(text) {
    const t = String(text || '').trim();
    if (!t) return '';
    const key = t.toLowerCase();
    if (transCache.has(key)) return transCache.get(key);
    /* 1) MyMemory */
    try {
      const u = 'https://api.mymemory.translated.net/get?de=xiaocihe@app.com&q=' + encodeURIComponent(t) + '&langpair=en|zh-CN';
      const r = await fetchWithTimeout(u, 7000);
      if (r.ok) {
        const d = await r.json();
        const tr = d && d.responseData && d.responseData.translatedText;
        if (tr && !/MYMEMORY WARNING|INVALID/i.test(tr)) { transCache.set(key, tr); return tr; }
      }
    } catch (e) {}
    /* 2) Google gtx（有外网环境时兜底） */
    try {
      const u = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&q=' + encodeURIComponent(t);
      const r = await fetchWithTimeout(u, 7000);
      if (r.ok) {
        const d = await r.json();
        const tr = ((d && d[0]) || []).map(x => (x && x[0]) || '').join('');
        if (tr) { transCache.set(key, tr); return tr; }
      }
    } catch (e) {}
    throw new Error('translate failed');
  }
  /* 逐句并发翻译（并发上限 4），就地更新 sentences[i].cn */
  async function translateSentences(sentences) {
    const list = (sentences || []).filter(s => s && s.en);
    let ok = 0, fail = 0;
    const queue = list.slice();
    const worker = async () => {
      while (queue.length) {
        const s = queue.shift();
        try { s.cn = await translateOne(s.en); ok++; } catch (e) { fail++; }
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, queue.length || 1) }, worker));
    return { ok, fail };
  }

  /* ---------- 在线发音 ---------- */
  let audio = null;
  function isPlaying() { return !!(audio && !audio.paused && !audio.ended); }
  function stop() {
    if (audio) { try { audio.pause(); } catch (e) {} audio = null; }
  }
  /* 朗读：返回 true 表示已开始播放（失败时内部自动调 Speech.fallbackSpeak 退回本地） */
  function speak(text, opts) {
    opts = opts || {};
    stop();
    const txt = String(text).slice(0, 900);
    const a = new Audio('https://fanyi.baidu.com/gettts?lan=en&text=' + encodeURIComponent(txt) + '&spd=4&source=web');
    const rate = Math.max(0.5, Math.min(1.5, opts.rate || (window.Store ? window.Store.getSettings().rate : 1) || 1));
    a.playbackRate = rate;
    audio = a;
    const finish = () => { if (audio === a) audio = null; if (opts.onend) opts.onend(); };
    const fallback = () => { if (audio === a) { audio = null; if (window.Speech && window.Speech.fallbackSpeak) window.Speech.fallbackSpeak(txt, opts); } };
    a.onerror = fallback;
    a.onended = finish;
    /* 用音频时长 + 单词长度权重估算逐词高亮（云端音频没有词边界事件） */
    if (opts.onboundary) {
      const ranges = wordRangesLocal(txt);
      if (ranges.length) {
        const weights = ranges.map(r => 190 + 55 * r.len);
        const total = weights.reduce((s, w) => s + w, 0);
        a.onloadedmetadata = () => {
          const dur = Math.max(0.5, (a.duration || 1) * 0.92);
          let cum = 0;
          ranges.forEach((r, i) => {
            cum += weights[i];
            const delay = (cum / total) * dur / rate * 1000;
            setTimeout(() => { if (audio === a) opts.onboundary(r.start); }, delay);
          });
        };
      }
    }
    const p = a.play();
    if (p && p.catch) p.catch(fallback);
    return true;
  }
  function wordRangesLocal(text) {
    const ranges = [];
    const re = /[A-Za-z0-9']+/g;
    let m;
    while ((m = re.exec(text))) ranges.push({ start: m.index });
    return ranges;
  }

  window.Online = { transEnabled, speakEnabled, translateOne, translateSentences, speak, stop, isPlaying };
})();
