/* 冒烟测试：OCR乱码清洗 + 带圈序号分句 + 人教版词库回归 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const root = __dirname;
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'http://localhost/' });
const { window } = dom;

window.localStorage.clear();
window.Store = {
  getSettings: () => ({ rate: 0.9, autoDetect: true }),
  setSettings: () => {}, getWords: () => [], hasWord: () => false, addWord: () => {}, removeWord: () => {},
  addHistory: () => {}, getHistory: () => [], clearHistory: () => {},
  addStats: () => {}, getStats: () => ({ lookups: 0, reviews: 0, correct: 0 })
};
window.SpeechSynthesisUtterance = function () {};
window.speechSynthesis = { speak: () => {}, cancel: () => {}, getVoices: () => [] };

function load(f) { window.eval(fs.readFileSync(path.join(root, f), 'utf8')); }

let pass = 0, fail = 0;
function t(name, cond) { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name); } }

['js/data-words-a.js', 'js/data-words-b.js', 'js/data-words-c.js', 'js/data-pep.js', 'js/data-words.js',
 'js/data-extra.js', 'js/analyzer.js', 'js/store.js', 'js/speech.js', 'js/app.js'].forEach(load);

const A = window.Analyzer;

/* 测试 1：OCR 乱码清洗（用户实际遇到的文本） */
const mangled = "@! can fly a kite.\n@|can't play basketball.\nⓇCan you make a snowman?\n@Yes, | can.\nⓇCan Coco see a film?\nⓇNo, she can't.\n@He can't swim.";
const cleaned = window.__cleanOcrText(mangled);
console.log('--- 清洗结果 ---\n' + cleaned + '\n----------------');
t('去掉句首 @', !cleaned.split('\n').some(l => l.trim().startsWith('@')));
t('去掉句首 Ⓡ', !cleaned.split('\n').some(l => l.trim().startsWith('Ⓡ')));
t('竖线还原为 I', cleaned.includes('Yes, I can.'));
t('行首 |can 还原 I can', cleaned.includes("I can't play basketball"));

const res1 = A.analyze(cleaned);
t('清洗后逐句可翻译', res1.sentences.length >= 6 && res1.sentences.every(s => s.cn));
t("can't 句主语识别", res1.sentences.some(s => /I/i.test(s.en) && /can/i.test(s.en)));

/* 测试 2：带圈序号直接粘贴 */
const circled = '① I can fly a kite.\n② I can\u2019t play basketball.\n③ Can you make a snowman?\n④ Yes, I can.\n⑤ Can Coco see a film?\n⑥ No, she can\u2019t.\n⑦ He can\u2019t swim.';
const res2 = A.analyze(circled);
t('带圈序号分句 7 句', res2.sentenceNums && res2.sentenceNums.length === 7);
t('序号正确 1..7', res2.sentenceNums && res2.sentenceNums.join(',') === '1,2,3,4,5,6,7');
t('题号不进朗读文本', res2.sentences.every(s => !/^[①-⑳0-9]\s/.test(s.en)));
t('每句有中文翻译', res2.sentences.every(s => s.cn));

/* 测试 2.5：直接粘贴乱码文本，分析器也应自动清洗 */
const res15 = A.analyze(mangled);
t('分析器直接清洗乱码', res15.sentences.length >= 6 && res15.sentences.every(s => !/^[@Ⓡ®|!\s]/.test(s.en)));
t('分析器还原 I（Yes, I can）', res15.sentences.some(s => s.en.startsWith('Yes, I can')));

/* 测试 3：普通数字题号（回归） */
const res3 = A.analyze('1 I can fly a kite. 2 She goes to school by bus. 3 We read books. 4 They play games.');
t('普通数字分句 4 句', res3.sentenceNums && res3.sentenceNums.length === 4);

/* 测试 4：人教版词库回归 */
t('词库总数 1303', window.DICT_SIZE === 1303);
t('人教版新增 312', window.PEP_SIZE === 312);
t('兜底词 eggplant grade=8', window.DICT.eggplant && window.DICT.eggplant.grade === 8);

console.log('\n结果:', pass, '通过 /', fail, '失败');
process.exit(fail ? 1 : 0);
