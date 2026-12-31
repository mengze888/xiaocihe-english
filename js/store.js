/* 本地数据存储：生词本、历史、复习进度、设置 */
(function () {
  const K = { words: 'xci_words_v1', history: 'xci_history_v1', stats: 'xci_stats_v1', settings: 'xci_settings_v1', records: 'xci_records_v1' };
  const DEFAULT_SETTINGS = { rate: 0.9, autoDetect: true, voiceName: '' };
  /* file:// 或沙箱环境下 localStorage 被禁：退回内存存储（本页会话内有效） */
  const MEM = Object.create(null);

  function read(key, fallback) {
    try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : (key in MEM ? MEM[key] : fallback); }
    catch (e) { return key in MEM ? MEM[key] : fallback; }
  }
  function write(key, val) {
    MEM[key] = val;
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
  }

  function getWords() { return read(K.words, []); }
  function hasWord(key) { return getWords().some(w => w.key === key); }
  function addWord(entry) {
    const words = getWords();
    if (words.some(w => w.key === entry.key)) return false;
    words.unshift({
      key: entry.key, w: entry.w || entry.key, ph: entry.ph || '',
      pos: entry.pos || '', cn: entry.cn || '', grade: entry.grade || 3,
      ex: entry.ex || '', exCn: entry.exCn || '',
      mastery: 0, addedAt: Date.now(), lastReview: 0
    });
    write(K.words, words);
    return true;
  }
  function removeWord(key) { write(K.words, getWords().filter(w => w.key !== key)); }
  function markReview(key, correct) {
    const words = getWords().map(w => {
      if (w.key !== key) return w;
      return Object.assign({}, w, {
        mastery: correct ? Math.min(5, (w.mastery || 0) + 1) : 0,
        lastReview: Date.now()
      });
    });
    write(K.words, words);
    const s = getStats();
    s.reviews = (s.reviews || 0) + 1;
    s.correct = (s.correct || 0) + (correct ? 1 : 0);
    write(K.stats, s);
  }

  function getHistory() { return read(K.history, []); }
  function addHistory(text, type) {
    const h = getHistory().filter(x => x.text !== text);
    h.unshift({ text, type, at: Date.now() });
    write(K.history, h.slice(0, 40));
    const s = getStats();
    s.lookups = (s.lookups || 0) + 1;
    write(K.stats, s);
  }
  function clearHistory() { write(K.history, []); }

  function getStats() { return read(K.stats, { lookups: 0, reviews: 0, correct: 0 }); }
  function getSettings() { return Object.assign({}, DEFAULT_SETTINGS, read(K.settings, {})); }
  function setSettings(patch) { write(K.settings, Object.assign(getSettings(), patch)); }

  /* ---------- 识别记录存档：粘贴的文字 / 拍照识别的图片+文字，自动保存，手动删除 ---------- */
  const MAX_RECORDS = 60;
  function safeWrite(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); return true; } catch (e) { return false; }
  }
  function getRecords() { return read(K.records, []); }
  function addRecord(rec) {
    const list = getRecords();
    /* 与最新一条完全相同（同类型同文字）：只刷新时间，不重复存 */
    if (list.length && list[0].type === rec.type && list[0].text === (rec.text || '')) {
      list[0].at = Date.now();
      if (rec.img) list[0].img = rec.img;
      safeWrite(K.records, list);
      return list[0].id;
    }
    const item = { id: 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), type: rec.type, text: rec.text || '', img: rec.img || '', at: Date.now() };
    list.unshift(item);
    let trimmed = list.slice(0, MAX_RECORDS);
    /* 存储空间不足时：从最旧的照片记录开始淘汰，直到能存下 */
    for (;;) {
      if (safeWrite(K.records, trimmed)) break;
      let lastImg = -1;
      trimmed.forEach((r, i) => { if (r.img) lastImg = i; });
      if (lastImg < 0) break;
      trimmed.splice(lastImg, 1);
    }
    return item.id;
  }
  function removeRecord(id) { safeWrite(K.records, getRecords().filter(r => r.id !== id)); }
  function clearRecords() { safeWrite(K.records, []); }

  function exportData() {
    return JSON.stringify({ words: getWords(), history: getHistory(), stats: getStats(), settings: getSettings() }, null, 2);
  }
  function importData(json) {
    const d = JSON.parse(json);
    if (Array.isArray(d.words)) write(K.words, d.words);
    if (Array.isArray(d.history)) write(K.history, d.history);
    if (d.stats) write(K.stats, d.stats);
    if (d.settings) write(K.settings, Object.assign(getSettings(), d.settings));
    return true;
  }
  function clearAll() {
    Object.keys(K).forEach(k => { try { localStorage.removeItem(K[k]); } catch (e) {} });
  }

  window.Store = { getWords, hasWord, addWord, removeWord, markReview, getHistory, addHistory, clearHistory, getStats, getSettings, setSettings, getRecords, addRecord, removeRecord, clearRecords, exportData, importData, clearAll };
})();
