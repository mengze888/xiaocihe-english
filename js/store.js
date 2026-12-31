/* 本地数据存储：生词本、历史、复习进度、设置 */
(function () {
  const K = { words: 'xci_words_v1', history: 'xci_history_v1', stats: 'xci_stats_v1', settings: 'xci_settings_v1' };
  const DEFAULT_SETTINGS = { rate: 0.9, autoDetect: true, voiceName: '' };

  function read(key, fallback) {
    try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; }
    catch (e) { return fallback; }
  }
  function write(key, val) {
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

  window.Store = { getWords, hasWord, addWord, removeWord, markReview, getHistory, addHistory, clearHistory, getStats, getSettings, setSettings, exportData, importData, clearAll };
})();
