/* 语音朗读：优先系统语音（PWA/浏览器），APK 内 WebView 不支持时走 Capacitor 原生 TTS 插件 */
(function () {
  const synth = window.speechSynthesis;
  let voices = [];
  let activeCleanup = null; /* 当前朗读的兜底定时器清理 */
  let epoch = 0;            /* 朗读批次：stop 时作废旧批次的所有回调 */
  function loadVoices() {
    if (!synth) return;
    voices = synth.getVoices() || [];
  }
  if (synth) {
    loadVoices();
    if (typeof synth.onvoiceschanged !== 'undefined') synth.onvoiceschanged = loadVoices;
  }
  function pickVoice(preferred) {
    if (!voices.length) loadVoices();
    if (preferred) {
      const exact = voices.find(v => v.name === preferred);
      if (exact) return exact;
    }
    return voices.find(v => /^en[-_]US/i.test(v.lang))
      || voices.find(v => /^en/i.test(v.lang))
      || voices.find(v => /english/i.test(v.name))
      || null;
  }
  function supported() { return !!synth || !!getCapTTS(); }
  /* APK 内的原生 TTS 插件 */
  function getCapTTS() {
    try {
      const C = window.Capacitor;
      if (C && C.isNativePlatform && C.isNativePlatform() && C.Plugins && C.Plugins.TextToSpeech) return C.Plugins.TextToSpeech;
    } catch (e) {}
    return null;
  }
  /* 计算每个单词在文本中的字符区间，用于「无边界事件」时的估算高亮 */
  function wordRanges(text) {
    const ranges = [];
    const re = /[A-Za-z0-9']+/g;
    let m;
    while ((m = re.exec(text))) ranges.push({ start: m.index, end: m.index + m[0].length, len: m[0].length });
    return ranges;
  }

  /* ---------- 原生插件路径（APK） ---------- */
  function speakNative(cap, text, opts) {
    const txt = String(text);
    const my = ++epoch;
    let boundaryFired = false;
    const ranges = wordRanges(txt);
    /* web rate 0.62~1.2 → 原生 0.7~1.0 */
    const rate = (opts.rate || window.Store.getSettings().rate || 0.9) >= 0.8 ? 1.0 : 0.7;
    const finish = () => { if (my === epoch && opts.onend) opts.onend(); };
    /* 原生插件的词起点事件（若引擎支持） */
    try {
      cap.addListener('onRangeStart', e => {
        if (my !== epoch) return;
        const ci = e && (typeof e.start === 'number' ? e.start : (typeof e.charIndex === 'number' ? e.charIndex : null));
        if (ci == null) return;
        boundaryFired = true;
        if (opts.onboundary) opts.onboundary(ci);
      });
    } catch (e) {}
    cap.speak({ text: txt, lang: 'en-US', rate, pitch: 1, volume: 1.0 })
      .then(finish)
      .catch(finish);
    /* 兜底估算高亮（原生引擎通常不发事件也照常点亮） */
    if (opts.onboundary && ranges.length) {
      const timers = [];
      activeCleanup = () => { timers.forEach(t => clearTimeout(t)); };
      let cum = 0, started = false;
      const STEP = 800;
      ranges.forEach(r => {
        cum += (190 + 55 * r.len) / rate;
        if (!started) {
          if (cum >= STEP) { opts.onboundary(r.start); started = true; }
          return;
        }
        const at = cum - STEP;
        timers.push(setTimeout(() => { if (my === epoch && !boundaryFired) opts.onboundary(r.start); }, at));
      });
    }
    return true;
  }

  /* ---------- 浏览器路径（PWA / 电脑） ---------- */
  function speakWeb(text, opts) {
    if (!synth || !text) return false;
    const txt = String(text);
    const u = new SpeechSynthesisUtterance(txt);
    const v = pickVoice(opts.voiceName);
    if (v) u.voice = v;
    u.lang = (v && v.lang) || 'en-US';
    const rate = opts.rate || window.Store.getSettings().rate || 0.9;
    u.rate = rate;
    u.pitch = 1;

    /* 逐词高亮：优先用引擎的词边界事件（Chrome / 安卓支持），事件没来就用时间估算兜底 */
    let boundaryFired = false;
    let fallbackTimers = [];
    const clearFallback = () => { fallbackTimers.forEach(t => clearTimeout(t)); fallbackTimers = []; };
    activeCleanup = clearFallback;
    if (opts.onboundary) {
      u.onboundary = e => {
        boundaryFired = true;
        clearFallback();
        const ci = typeof e.charIndex === 'number' ? e.charIndex : 0;
        opts.onboundary(ci);
      };
    }
    const finish = () => { clearFallback(); activeCleanup = null; if (opts.onend) opts.onend(); };
    u.onend = finish;
    u.onerror = finish;
    synth.speak(u);

    if (opts.onboundary) {
      const ranges = wordRanges(txt);
      if (ranges.length) {
        /* 若 900ms 后仍没有真实边界事件（部分手机引擎不支持），按语速估算逐词推进 */
        const STEP = 900;
        setTimeout(() => {
          if (boundaryFired) return;
          if (!synth.speaking && !synth.pending) return;
          let cum = 0, started = false;
          ranges.forEach(r => {
            cum += (190 + 55 * r.len) / (u.rate || 1);
            if (!started) {
              if (cum >= STEP) { opts.onboundary(r.start); started = true; }
              return;
            }
            const at = cum - STEP;
            fallbackTimers.push(setTimeout(() => { if (!boundaryFired) opts.onboundary(r.start); }, at));
          });
        }, STEP);
      }
    }
    return true;
  }

  function speak(text, opts) {
    opts = opts || {};
    if (!text) return false;
    const cap = getCapTTS();
    if (cap) return speakNative(cap, text, opts);
    return speakWeb(text, opts);
  }
  function stop() {
    epoch++;
    if (activeCleanup) { try { activeCleanup(); } catch (e) {} activeCleanup = null; }
    const cap = getCapTTS();
    if (cap) { try { cap.stop(); } catch (e) {} }
    if (synth) { try { synth.cancel(); } catch (e) {} }
  }
  window.Speech = { supported, speak, stop, getVoices: () => voices };
})();
