/* 语音朗读：优先系统语音（PWA/浏览器），APK 内 WebView 不支持时走 Capacitor 原生 TTS 插件 */
(function () {
  const synth = window.speechSynthesis;
  let voices = [];
  let activeCleanup = null; /* 当前朗读的兜底定时器清理 */
  let epoch = 0;            /* 朗读批次：stop 时作废旧批次的所有回调 */
  let lastSpeechError = ''; /* 最近一次发音失败原因（诊断用） */
  function loadVoices() {
    if (!synth) return;
    voices = synth.getVoices() || [];
  }
  const voiceHooks = [];
  if (synth) {
    loadVoices();
    if (typeof synth.onvoiceschanged !== 'undefined') {
      synth.onvoiceschanged = () => { loadVoices(); voiceHooks.forEach(cb => { try { cb(); } catch (e) {} }); };
    }
  }
  function onVoicesChanged(cb) { voiceHooks.push(cb); }
  const NATURAL_HINTS = [
    /natural/i,                                          /* Windows 11 / Edge: xxx Online (Natural) */
    /\b(aria|jenny|guy|ana|emma|brian|ashley|alexa|ava)\b/i, /* 知名的自然英文音色 */
    /google (us|uk) english/i,                           /* Chrome 内置高质量语音 */
    /en-us-x-ief-network|en-us-x-sfg-network|-network$/i /* Android Google 高质量网络音 */
  ];
  function voiceScore(v) {
    let s = 0;
    const n = v.name || '';
    NATURAL_HINTS.forEach((re, i) => { if (re.test(n)) s += 10 - i; });
    if (/^en[-_]US/i.test(v.lang || '')) s += 5;
    else if (/^en/i.test(v.lang || '')) s += 3;
    else if (/english/i.test(n)) s += 2;
    if (/female|woman/i.test(n)) s += 1;
    return s;
  }
  function pickVoice(preferred) {
    if (!voices.length) loadVoices();
    if (preferred) {
      const exact = voices.find(v => v.name === preferred);
      if (exact) return exact;
    }
    return voices.slice().sort((a, b) => voiceScore(b) - voiceScore(a))[0] || null;
  }
  /* 设置页用：列出本机可用英文发音人（按音质排） */
  function listEnglishVoices() {
    if (!voices.length) loadVoices();
    return voices
      .filter(v => /^en/i.test(v.lang || '') || /english/i.test(v.name || ''))
      .map(v => ({ name: v.name, lang: v.lang, score: voiceScore(v) }))
      .sort((a, b) => b.score - a.score);
  }
  /* APK 原生环境：走 Capacitor TTS 的发音人列表 */
  async function listAllVoices() {
    const cap = getCapTTS();
    if (cap && typeof cap.getVoices === 'function') {
      try {
        const r = await cap.getVoices();
        const arr = (r && (r.voices || r)) || [];
        const mapped = arr
          .map(v => {
            const n = v.name || v.voiceURI || String(v.id || '');
            return { name: n, lang: v.lang || '', score: voiceScore({ name: n, lang: v.lang }) };
          })
          .filter(v => v.name);
        /* 先只留英文发音人（lang 以 en 开头，或名字含独立 eng/english 词根；不误伤 engine-default 这类名字） */
        const en = mapped
          .filter(v => /^en[-_]/i.test(v.lang || '') || /(^|[^a-z])eng([^a-z]|$)|english/i.test(v.name || ''))
          .sort((a, b) => b.score - a.score);
        if (en.length) return en;
        /* 手机引擎没有英文标记时，把全部发音人列出来，让用户自己试听挑选 */
        return mapped.sort((a, b) => b.score - a.score);
      } catch (e) {}
    }
    return listEnglishVoices();
  }
  function supported() { return !!synth || !!getCapTTS(); }
  /* 诊断信息：问题自检面板用 */
  function diag() {
    return { native: !!getCapTTS(), synth: !!synth, voices: voices.length, lastError: lastSpeechError || '' };
  }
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
    /* 语速连续可调 0.5~1.5，用户设置直通原生引擎 */
    const rate = Math.max(0.5, Math.min(1.5, opts.rate || window.Store.getSettings().rate || 0.9));
    const speakOpts = { text: txt, lang: 'en-US', rate, pitch: 1, volume: 1.0 };
    if (opts.voiceName) speakOpts.voice = opts.voiceName;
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
    cap.speak(speakOpts)
      .catch(e => {
        lastSpeechError = '原生TTS: ' + ((e && e.message) || e || '调用失败');
        /* 指定发音人失败时退回默认发音人再试一次 */
        if (speakOpts.voice) {
          delete speakOpts.voice;
          return cap.speak(speakOpts);
        }
        throw e;
      })
      .then(finish)
      .catch(() => finish());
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
    u.onerror = e => { lastSpeechError = '浏览器TTS: ' + ((e && e.error) || (e && e.type) || '失败'); finish(); };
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
    /* 未显式指定发音人时，用设置里保存的选择 */
    if (!opts.voiceName && window.Store) opts.voiceName = window.Store.getSettings().voiceName || '';
    /* 在线发音开关打开且网络可用时，优先云端音频（失败自动退回本地） */
    if (window.Online && window.Online.speakEnabled()) {
      try { if (window.Online.speak(text, opts)) return true; } catch (e) {}
    }
    return speakLocal(text, opts);
  }
  function speakLocal(text, opts) {
    const cap = getCapTTS();
    if (cap) return speakNative(cap, text, opts);
    return speakWeb(text, opts);
  }
  function stop() {
    epoch++;
    if (activeCleanup) { try { activeCleanup(); } catch (e) {} activeCleanup = null; }
    if (window.Online) { try { window.Online.stop(); } catch (e) {} }
    const cap = getCapTTS();
    if (cap) { try { cap.stop(); } catch (e) {} }
    if (synth) { try { synth.cancel(); } catch (e) {} }
  }
  function isSpeaking() {
    if (window.Online && window.Online.isPlaying()) return true;
    return !!synth && synth.speaking;
  }
  /* 发音探针：直接逐项探测原生 TTS，问题自检面板用，把真实失败原因显示出来 */
  async function probe() {
    const res = { plugin: !!getCapTTS(), synth: !!synth, webVoices: voices.length, nativeVoices: [], engineError: '', speakTest: '' };
    const cap = getCapTTS();
    if (cap) {
      try {
        const r = await cap.getVoices();
        const arr = (r && (r.voices || r)) || [];
        res.nativeVoices = arr.map(v => (v.name || v.voiceURI || String(v.id || '')) + '(' + (v.lang || '?') + ')');
        if (!res.nativeVoices.length) res.engineError = '语音引擎返回 0 个发音人：手机可能没装语音引擎，或缺英文语音包';
      } catch (e) {
        res.engineError = '读取发音人失败: ' + ((e && e.message) || e);
      }
      try {
        await cap.speak({ text: 'Hello, this is a test.', lang: 'en-US', rate: 0.9, pitch: 1, volume: 1.0 });
        res.speakTest = '原生发音调用成功（听到英语=正常）';
      } catch (e) {
        res.speakTest = '原生发音失败: ' + ((e && e.message) || e);
        lastSpeechError = res.speakTest;
      }
    }
    return res;
  }
  /* 跳转到系统安装/启用语音引擎界面（无引擎时用） */
  function openInstall() {
    const cap = getCapTTS();
    if (cap && typeof cap.openInstall === 'function') { try { cap.openInstall(); return true; } catch (e) {} }
    return false;
  }
  window.Speech = { supported, speak, stop, speakLocal, isSpeaking, getVoices: () => voices, listEnglishVoices, listAllVoices, onVoicesChanged, diag, probe, openInstall };
})();
