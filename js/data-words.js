/* 词库加载与索引（主词库 991 词 + 人教版 PEP 兜底词库） */
(function () {
  const raw = [window.WORD_RAW_A || '', window.WORD_RAW_B || '', window.WORD_RAW_C || ''].join('\n');
  const dict = Object.create(null);
  raw.trim().split('\n').forEach((line) => {
    const p = line.trim().split('|');
    if (p.length < 7) return;
    const w = p[0].trim().toLowerCase();
    if (!w) return;
    dict[w] = {
      w: p[0].trim(),
      ph: p[1] || '',
      pos: p[2] || '',
      cn: p[3] || '',
      ex: p[4] || '',
      exCn: p[5] || '',
      grade: Number(p[6]) || 3
    };
  });
  /* 人教版兜底：只补充主词库没有的词，grade=8 标记为人教版 */
  let pepCount = 0;
  (window.WORD_RAW_PEP || '').trim().split('\n').forEach((line) => {
    const p = line.trim().split('|');
    if (p.length < 7) return;
    const w = p[0].trim().toLowerCase();
    if (!w || dict[w]) return;
    dict[w] = {
      w: p[0].trim(),
      ph: p[1] || '',
      pos: p[2] || '',
      cn: p[3] || '',
      ex: p[4] || '',
      exCn: p[5] || '',
      grade: 8
    };
    pepCount++;
  });
  window.PEP_SIZE = pepCount;
  window.DICT = dict;
  window.DICT_SIZE = Object.keys(dict).length;
})();
