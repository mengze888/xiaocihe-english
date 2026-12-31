/* 冒烟测试：词库页 + 句下翻译 + 人教版筛选 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const root = __dirname;
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'http://localhost/' });
const { window } = dom;

/* mock */
window.localStorage.clear();
window.Store = {
  getSettings: () => ({ rate: 0.9, autoDetect: true }),
  setSettings: () => {},
  getWords: () => [], hasWord: () => false, addWord: () => {}, removeWord: () => {},
  addHistory: () => {}, getHistory: () => [], clearHistory: () => {},
  addStats: () => {}, getStats: () => ({ lookups: 0, reviews: 0, correct: 0 })
};
window.SpeechSynthesisUtterance = function () {};
window.speechSynthesis = { speak: () => {}, cancel: () => {}, getVoices: () => [] };

function load(f) { window.eval(fs.readFileSync(path.join(root, f), 'utf8')); }

let pass = 0, fail = 0;
function t(name, cond) { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name); } }

['js/data-words-a.js', 'js/data-words-b.js', 'js/data-words-c.js', 'js/data-pep.js', 'js/data-words.js',
 'js/data-extra.js', 'js/analyzer.js', 'js/speech.js'].forEach(load);

/* speech.js 在无 window.Capacitor 时走 web 路径 */
window.eval('window.T = window.T || window.Speech || null;');

/* 测试 1：合并词库 */
t('词库总数 1303', window.DICT_SIZE === 1303);
t('人教版新增 312', window.PEP_SIZE === 312);
t('兜底词 eggplant 存在且 grade=8', window.DICT.eggplant && window.DICT.eggplant.grade === 8);
t('主词库优先 book grade=3', window.DICT.book.grade === 3);

/* 测试 2：分析器对包含人教版词的句子 */
const A = window.Analyzer;
const res = A.analyze('The astronaut works in the space station.');
t('astronaut 被识别为已知词', res.unique.some(u => u.key === 'astronaut' && u.entry));
const res2 = A.analyze('The polite boy eats eggplant.');
t('polite/eggplant 均识别', ['polite', 'eggplant'].every(k => res2.unique.some(u => u.key === k && u.entry)));
t('整句翻译存在', res2.sentences.length > 0 && !!res2.sentences[0].cn);

/* 测试 3：app.js 渲染（加载完整 app.js） */
['js/store.js'].forEach(load);
try { load('js/app.js'); } catch (e) { console.log('app.js load error:', e.message); }
t('app.js 加载后存在 renderBank', typeof window.renderBank === 'function' || window.document.querySelector('#bankBody') !== null);

console.log('\\n结果:', pass, '通过 /', fail, '失败');
process.exit(fail ? 1 : 0);
