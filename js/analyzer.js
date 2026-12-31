/* 粘贴自识别与本地解析引擎（小学英语版） */
(function () {
  const DICT = window.DICT;
  const IRREG = window.IRREGULAR_VERBS;
  const IRREG_PL = window.IRREGULAR_PLURALS;
  const PHRASES = window.PHRASES.slice().sort((a, b) => b[0].split(' ').length - a[0].split(' ').length);
  const PATTERNS = window.SENTENCE_PATTERNS;
  const FUNC = window.FUNCTION_WORDS;

  const CONTRACTIONS = {
    "i'm": 'i am', "you're": 'you are', "he's": 'he is', "she's": 'she is',
    "it's": 'it is', "we're": 'we are', "they're": 'they are', "that's": 'that is',
    "there's": 'there is', "what's": 'what is', "where's": 'where is',
    "who's": 'who is', "how's": 'how is', "let's": 'let us', "i've": 'i have',
    "i'll": 'i will', "i'd": 'i would', "don't": 'do not', "doesn't": 'does not',
    "didn't": 'did not', "can't": 'cannot', "won't": 'will not',
    "isn't": 'is not', "aren't": 'are not', "wasn't": 'was not', "weren't": 'were not',
    "haven't": 'have not', "hasn't": 'has not', "couldn't": 'could not',
    "shouldn't": 'should not', "wouldn't": 'would not', "mustn't": 'must not'
  };

  const WH = {
    what: '什么', where: '哪里', when: '什么时候', who: '谁',
    why: '为什么', which: '哪一个', how: '怎么样',
    'how many': '多少个', 'how much': '多少；多少钱', 'how old': '几岁',
    'what time': '几点', 'what color': '什么颜色', 'what day': '星期几'
  };

  const MODALS = { can: '能；会', could: '能；会（过去）', may: '可以', might: '可能', must: '必须', should: '应该', will: '将要；会', would: '愿意；会', shall: '将' };
  const PLACE_PREPS = new Set(['in', 'on', 'at', 'under', 'behind', 'near', 'beside', 'between', 'above', 'below', 'next', 'over', 'inside', 'outside', 'in front of']);
  const AUX = new Set(['do', 'does', 'did', 'am', 'is', 'are', 'was', 'were', 'will', 'would', 'can', 'could', 'should', 'must', 'may', 'shall', 'have', 'has', 'had']);
  const ARTICLES = new Set(['a', 'an', 'the']);
  const PRONOUNS = new Set(['i', 'you', 'he', 'she', 'it', 'we', 'they', 'me', 'him', 'her', 'them', 'us', 'my', 'your', 'his', 'its', 'our', 'their', 'this', 'that', 'these', 'those']);

  function normalize(text) {
    let t = String(text || '')
      .replace(/[\u2019\u2018`]/g, "'")
      .replace(/[\u201c\u201d]/g, '"')
      .replace(/\r\n?/g, '\n')
      /* 带圈序号 ①-⑳ 转成 换行+普通数字，走题号分句 */
      .replace(/[\u2460-\u2473]/g, m => '\n' + (m.charCodeAt(0) - 0x2460 + 1) + ' ')
      .replace(/\u24EA/g, '\n0 ')
      /* 行首乱码符号清洗（OCR 误读残留）：@ Ⓡ ® 等，不动字母数字 */
      .replace(/^[ \t]*(?:[@®Ⓡ○●◦*#§$%^&×✓✗.,;:~"'`_\-–—=(\[{]+(?:[ \t]+)?)+/gm, '')
      .replace(/[ \t]+/g, ' ')
      .trim();
    /* 单独出现的 | ! 还原为大写 I（OCR 误读） */
    t = t.replace(/(^|[^\w'])\|(?=[\s.,!?]|$)/g, '$1I');
    t = t.replace(/(^|[^\w'])!(?=[\s.,!?]|$)/g, '$1I');
    t = t.replace(/^\|(?=[a-z])/gm, 'I ');
    return t.trim();
  }

  function chineseCount(s) {
    return (s.match(/[\u4e00-\u9fa5]/g) || []).length;
  }
  function latinCount(s) {
    return (s.match(/[A-Za-z]/g) || []).length;
  }

  /* 切词，保留原文位置 */
  function tokenize(sentence) {
    const tokens = [];
    const re = /[A-Za-z]+(?:'[A-Za-z]+)?|[0-9]+(?:[:.][0-9]+)?|[.,!?;:"'()\[\]{}\-–—/]+|\s+/g;
    let m;
    while ((m = re.exec(sentence)) !== null) {
      const raw = m[0];
      const lower = raw.toLowerCase();
      const isWord = /^[A-Za-z]/.test(raw);
      const isNum = /^[0-9]/.test(raw);
      const isSpace = /^\s+$/.test(raw);
      tokens.push({ raw, lower, isWord, isNum, isSpace, start: m.index, end: m.index + raw.length });
    }
    return tokens;
  }

  /* 词形还原与词典查询 */
  function lookup(rawWord) {
    const w = String(rawWord || '').toLowerCase().replace(/^[^a-z']+|[^a-z']+$/g, '');
    if (!w) return null;
    if (CONTRACTIONS[w]) {
      const full = CONTRACTIONS[w];
      const first = full.split(' ')[0];
      const entry = DICT[first] || { cn: FUNC[first] || '', pos: '缩写', ph: '' };
      return { key: w, base: first, found: true, entry, derived: true, note: '缩写：' + full, full };
    }
    if (DICT[w]) return { key: w, base: w, found: true, entry: DICT[w], derived: false };
    if (FUNC[w] && !DICT[w]) return { key: w, base: w, found: true, entry: { w, ph: '', pos: '常用词', cn: FUNC[w], ex: '', exCn: '', grade: 3 }, derived: false };

    /* 不规则动词反向查找 */
    for (const base in IRREG) {
      const forms = IRREG[base];
      if (forms[0] === w || forms[1] === w) {
        const baseEntry = DICT[base];
        const entry = Object.assign({}, baseEntry || { w: base, ph: '', pos: 'v', ex: '', exCn: '', grade: 4 }, { cn: baseEntry ? baseEntry.cn : forms[2] });
        return { key: w, base, found: true, entry, derived: true, note: '不规则动词：' + base + ' 的' + (forms[0] === w ? '过去式' : '过去分词') };
      }
    }
    /* 不规则复数反向查找 */
    for (const sing in IRREG_PL) {
      if (IRREG_PL[sing] === w) {
        const entry = DICT[sing] || { w: sing, ph: '', pos: 'n', cn: '', ex: '', exCn: '', grade: 4 };
        return { key: w, base: sing, found: true, entry, derived: true, note: '复数：' + sing };
      }
    }

    const candidates = [];
    const push = (base, note) => { if (base && DICT[base]) candidates.push({ base, note }); };

    /* 名词复数 */
    if (w.endsWith('ies') && w.length > 4) push(w.slice(0, -3) + 'y', '复数：' + w.slice(0, -3) + 'y');
    if (w.endsWith('ves') && w.length > 4) {
      push(w.slice(0, -3) + 'f', '复数'); push(w.slice(0, -3) + 'fe', '复数');
    }
    if (w.endsWith('es') && w.length > 3) push(w.slice(0, -2), '复数（+es）');
    if (w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us') && !w.endsWith('is')) push(w.slice(0, -1), '复数（+s）');

    /* 动词过去式 / 分词 */
    if (w.endsWith('ied') && w.length > 4) push(w.slice(0, -3) + 'y', '过去式');
    if (w.endsWith('ed') && w.length > 3) {
      push(w.slice(0, -2), '过去式');
      push(w.slice(0, -1), '过去式（+d）');
      if (w.length > 4 && w[w.length - 3] === w[w.length - 4]) push(w.slice(0, -3), '过去式（双写末字母）');
    }
    /* 现在分词 / 动名词 */
    if (w.endsWith('ing') && w.length > 4) {
      push(w.slice(0, -3), '动词-ing');
      push(w.slice(0, -3) + 'e', '动词-ing（去 e）');
      if (w.length > 5 && w[w.length - 4] === w[w.length - 5]) push(w.slice(0, -4), '动词-ing（双写末字母）');
    }
    /* 第三人称单数 */
    if (w.endsWith('ies') && w.length > 4) push(w.slice(0, -3) + 'y', '第三人称单数');
    if (w.endsWith('es') && w.length > 3) push(w.slice(0, -2), '第三人称单数');
    if (w.endsWith('s') && !w.endsWith('ss')) push(w.slice(0, -1), '第三人称单数');

    /* 比较级 / 最高级 / 副词 */
    if (w.endsWith('er') && w.length > 3) {
      push(w.slice(0, -2), '比较级');
      push(w.slice(0, -1), '比较级（+r）');
      if (w.length > 4 && w[w.length - 3] === w[w.length - 4]) push(w.slice(0, -2), '比较级（双写）');
    }
    if (w.endsWith('est') && w.length > 4) {
      push(w.slice(0, -3), '最高级');
      push(w.slice(0, -2), '最高级（+st）');
    }
    if (w.endsWith('ly') && w.length > 4) {
      push(w.slice(0, -2), '副词（-ly）');
      push(w.slice(0, -3) + 'y', '副词（-ly）');
    }
    /* 前缀 */
    ['un', 're', 'dis', 'in', 'im', 'pre'].forEach((p) => {
      if (w.startsWith(p) && w.length > p.length + 2) push(w.slice(p.length), '前缀 ' + p + '-');
    });
    /* 名词后缀 */
    ['tion', 'ment', 'ness', 'er', 'or', 'ist'].forEach((suf) => {
      if (w.endsWith(suf) && w.length > suf.length + 2) {
        const stem = w.slice(0, -suf.length);
        push(stem, '词缀 -' + suf);
        push(stem + 'e', '词缀 -' + suf);
      }
    });

    for (const c of candidates) {
      return { key: w, base: c.base, found: true, entry: DICT[c.base], derived: true, note: c.note };
    }
    return { key: w, base: w, found: false, entry: null, derived: false };
  }

  function shortCn(cn) {
    return String(cn || '')
      .replace(/[（(][^）)]*[）)]/g, '')
      .split(/[；;,，]/)[0]
      .replace(/^\s*(vt|vi|v|n|adj|adv|prep|pron|art|conj|aux|modal|int|num)\.\s*/i, '')
      .trim();
  }

  /* 中文量词（用于「有一本书」等） */
  const CLASSIFIERS = {
    book: '本', notebook: '本', dictionary: '本', magazine: '本',
    pen: '支', pencil: '支', ruler: '把',
    dog: '只', cat: '只', bird: '只', duck: '只', rabbit: '只', sheep: '只', pig: '只', horse: '匹', cow: '头',
    bus: '辆', car: '辆', bike: '辆', train: '列', plane: '架',
    desk: '张', table: '张', chair: '把', bed: '张',
    apple: '个', orange: '个', egg: '个', cake: '块', banana: '根',
    person: '个', student: '个', teacher: '位', boy: '个', girl: '个', child: '个',
    tree: '棵', flower: '朵', box: '个', bag: '个', ball: '个'
  };
  function withClassifier(cn, base) {
    return (CLASSIFIERS[base] || '个') + cn;
  }

  /* 短语匹配：返回 [{start,end,text,cn}] */
  function matchPhrases(tokens) {
    const words = tokens.filter(t => t.isWord || t.isNum);
    const byStart = new Map();
    words.forEach(t => byStart.set(t.start, t));
    const found = [];
    const used = new Set();
    for (const [phrase, cn] of PHRASES) {
      const pTokens = phrase.split(' ');
      for (let i = 0; i < words.length; i++) {
        if (used.has(i)) continue;
        let ok = true;
        for (let j = 0; j < pTokens.length; j++) {
          const wt = words[i + j];
          if (!wt) { ok = false; break; }
          const lu = wt.lower === pTokens[j] ? null : lookup(wt.lower);
          if (wt.lower !== pTokens[j] && !(lu && lu.found && lu.base === pTokens[j])) { ok = false; break; }
        }
        if (!ok) continue;
        for (let j = 0; j < pTokens.length; j++) used.add(i + j);
        found.push({ start: words[i].start, end: words[i + pTokens.length - 1].end, text: phrase, cn });
        break;
      }
    }
    return found.sort((a, b) => a.start - b.start);
  }

  /* 语法点识别（小学范围，儿童友好说明） */
  function analyzeGrammar(sentence, tokens, phrases) {
    const words = tokens.filter(t => t.isWord).map(t => t.lower);
    const txt = sentence.toLowerCase();
    const res = [];
    const add = (id, name, explain, evidence) => res.push({ id, name, explain, evidence: evidence || '' });

    /* 时态 */
    const ingIdx = words.findIndex((w, i) => /^[a-z]+ing$/.test(w) && i > 0 && ['am', 'is', 'are', 'was', 'were'].includes(words[i - 1]));
    if (ingIdx >= 0) {
      add('prog', '现在进行时', '「be 动词 + 动词-ing」，表示现在正在做某事', words.slice(ingIdx - 1, ingIdx + 1).join(' '));
    }
    if (/\b(will|be going to|going to|shall)\b/.test(txt) || /\b(tomorrow|next (week|month|year|monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b/.test(txt)) {
      const ev = (txt.match(/\b(will\s+\w+|am going to\s+\w+|is going to\s+\w+|are going to\s+\w+|tomorrow|next \w+)\b/) || [''])[0];
      add('future', '一般将来时', '「will + 动词」或「be going to + 动词」，表示将要发生的事', ev);
    }
    const PAST_AMBIG = new Set(['do', 'have', 'has', 'can', 'will', 'may', 'must', 'should', 'would', 'could', 'shall', 'read', 'put', 'cut', 'let', 'hit', 'hurt', 'cost', 'set', 'shut', 'spread', 'am', 'is', 'are', 'be']);
    const hasPastTime = /\b(yesterday|last (night|week|month|year|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|\d+ days? ago|ago)\b/.test(txt);
    const hasIrregPast = words.some(w => {
      if (PAST_AMBIG.has(w)) return false;
      for (const base in IRREG) {
        if (base !== w && IRREG[base][0] === w) return true;
      }
      return false;
    });
    const hasEdPast = words.some(w => (w.endsWith('ed') || w.endsWith('ied')) && w.length > 4 && lookup(w).derived && /过去式/.test(lookup(w).note || ''));
    if (hasPastTime || hasIrregPast || hasEdPast || /\b(was|were)\b/.test(txt)) {
      const ev = (txt.match(/\b(yesterday|last \w+|\w+ ago|was|were|[a-z]+ed|went|saw|ate|came|got|took|made|did|had)\b/) || [''])[0];
      add('past', '一般过去时', '动词用过去式，表示过去已经发生的事', ev);
    }
    if (!res.length || (!res.some(r => ['prog', 'future', 'past'].includes(r.id)) && (/\b(every day|usually|often|always|sometimes|on mondays)\b/.test(txt) || words.length > 2))) {
      if (/\b(every day|every \w+|usually|often|always|sometimes|seldom)\b/.test(txt) ||
          words.some(w => DICT[w] && DICT[w].pos === 'v' && /(s|es|ies)$/.test(w) && !/(ss|us|is)$/.test(w))) {
        const ev = (txt.match(/\b(every \w+|usually|often|always|sometimes|[a-z]+s)\b/) || [''])[0];
        add('present', '一般现在时', '表示经常做的事或事实；主语是 he/she/it 时动词加 -s/-es', ev);
      }
    }

    /* 句型 */
    if (/^there\s+(is|are|was|were)\b/i.test(txt)) {
      const ev = (txt.match(/^there\s+(is|are|was|were)/i) || [''])[0];
      add('therebe', 'There be 句型', '表示「某地有某物」，is 跟单数，are 跟复数', ev);
    }
    const modal = words.find(w => MODALS[w] && !(w === 'will' && res.some(r => r.id === 'future')));
    if (modal) add('modal', '情态动词', '「' + modal + '」表示' + MODALS[modal] + '，后面跟动词原形', modal);

    if (/^(what|where|when|who|why|which|how)\b/i.test(txt)) {
      const ev = words[0];
      add('whq', '特殊疑问句', '用 ' + ev + ' 提问，回答要说出具体信息，不能只答 yes/no', ev);
    } else if (/\?$/.test(sentence.trim()) || /^(do|does|did|is|are|was|were|can|will|could|would|have|has)\b/i.test(txt)) {
      const ev = words[0];
      add('yesno', '一般疑问句', '用 ' + ev + ' 开头，一般用 Yes / No 回答', ev);
    }
    if (/\b(than)\b/.test(txt) || words.some(w => /(er|ier)$/.test(w) && DICT[w.slice(0, -2)])) {
      const ev = (txt.match(/\b[a-z]+(?:er|ier)\s+than\b/) || ['than'])[0];
      add('compare', '比较级', '「形容词 -er + than」表示「比……更……」', ev);
    }
    if (/^(what a|what an|how)\b/i.test(txt) && /!$/.test(sentence.trim())) {
      add('exclaim', '感叹句', '用 What / How 开头，表达惊喜、赞叹等强烈感情', words.slice(0, 3).join(' '));
    }
    if (/^(open|close|sit|stand|look|listen|read|write|put|give|don't|please)\b/i.test(txt) && !/\bi\b/i.test(txt) && words.length <= 8) {
      add('imperative', '祈使句', '省略主语 you，直接用动词原形开头，用来命令或请求', words[0]);
    }
    if (/\b(and|but|because|so)\b/.test(txt)) {
      const ev = (txt.match(/\b(and|but|because|so)\b/) || [''])[0];
      const why = { and: '连接并列的词或句子（和）', but: '表示转折（但是）', because: '说明原因（因为）', so: '说明结果（所以）' }[ev];
      add('conj', '连词', ev + '：' + why, ev);
    }
    const prep = phrases.find(p => PLACE_PREPS.has(p.text.split(' ')[0])) || words.find(w => PLACE_PREPS.has(w));
    if (prep) {
      const ev = typeof prep === 'string' ? prep : prep.text;
      add('prep', '介词短语', '「' + ev + '」说明位置或时间，常放在句子后面', ev);
    }
    if (/\b(am|is|are)\b/.test(txt) && !res.some(r => ['prog', 'therebe'].includes(r.id))) {
      const ev = (txt.match(/\b(am|is|are)\b/) || [''])[0];
      add('svc', '主系表结构', '「主语 + be 动词 + 形容词/名词」，说明「是谁」或「怎么样」', ev);
    }
    return res.slice(0, 5);
  }

  /* 常用句型优先匹配 */
  function patternTranslate(sentence) {
    const clean = sentence.toLowerCase().replace(/[.!?！？]+$/, '').replace(/\s+/g, ' ').trim();
    for (const [pat, cn] of PATTERNS) {
      const parts = pat.split('*');
      if (parts.length === 1) {
        if (clean === pat) return cn.replace(/\*/g, '');
      } else {
        const re = new RegExp('^' + parts.map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(.+?)') + '$');
        const m = clean.match(re);
        if (m && m[1] && m[1].length < 60) {
          return cn.replace('*', translatePhrase(m[1].trim()));
        }
      }
    }
    return null;
  }

  function translatePhrase(text) {
    const toks = tokenize(text).filter(t => !t.isSpace);
    const phs = matchPhrases(toks);
    const used = new Array(toks.length).fill(false);
    phs.forEach(p => {
      toks.forEach((t, i) => { if (t.start >= p.start && t.end <= p.end) used[i] = true; });
    });
    const pieces = [];
    toks.forEach((t, i) => {
      if (used[i]) return;
      let cn = '';
      if (!ARTICLES.has(t.lower)) {
        if (t.isNum) cn = t.raw;
        else {
          const lu = lookup(t.lower);
          cn = lu && lu.found ? shortCn(lu.entry.cn) : (FUNC[t.lower] ? shortCn(FUNC[t.lower]) : t.raw);
        }
      }
      pieces.push({ pos: t.start, cn });
    });
    phs.forEach(p => pieces.push({ pos: p.start, cn: p.cn }));
    return pieces.sort((a, b) => a.pos - b.pos).map(x => x.cn).join('');
  }

  const TIME_WORDS = new Set(['now', 'today', 'tomorrow', 'yesterday', 'tonight', 'soon', 'later', 'always', 'usually', 'often', 'sometimes', 'already']);
  const VERB_PHRASES = new Set(['go to school', 'go home', 'go to bed', 'go shopping', 'go swimming', 'go fishing', 'go hiking', 'play football', 'play basketball', 'play the piano', 'fly a kite', 'read a book', 'ride a bike', 'have breakfast', 'have lunch', 'have dinner', 'do homework', 'do housework', 'take a bus', 'take a walk', 'get up', 'sit down', 'stand up', 'look at', 'listen to', 'wait for', 'put on', 'take off', 'turn on', 'turn off']);

  /* 规则化整句翻译（小学常见句型） */
  function ruleTranslate(sentence, tokens, phrases, grammar) {
    const words = tokens.filter(t => t.isWord);
    const unknown = [];
    const cnWord = (w) => {
      const lu = lookup(w);
      if (lu && lu.found) return shortCn(lu.entry.cn);
      if (FUNC[w]) return shortCn(FUNC[w]);
      if (w !== 'tom') unknown.push(w);
      return w;
    };
    const isVerbLower = (w) => {
      const lu = lookup(w);
      if (lu && lu.found && /^v/.test(lu.entry.pos || '')) return true;
      if (['is', 'am', 'are', 'was', 'were', 'be', 'been', 'do', 'does', 'did', 'will', 'would', 'can', 'could', 'should', 'must', 'may', 'shall'].includes(w)) return true;
      return false;
    };

    /* 构造「词/短语」单元 */
    const units = [];
    for (let i = 0; i < words.length;) {
      const ph = phrases.find(p => p.start === words[i].start);
      if (ph) {
        let end = words.length;
        for (let j = i + 1; j < words.length; j++) { if (words[j].start >= ph.end) { end = j; break; } }
        const firstWord = ph.text.split(' ')[0];
        units.push({ type: 'phrase', text: ph.text, lower: ph.text, cn: ph.cn, from: i, to: end, verb: isVerbLower(firstWord) || VERB_PHRASES.has(ph.text) });
        i = end;
      } else {
        const w = words[i].lower;
        units.push({ type: 'word', text: words[i].raw, lower: w, cn: cnWord(w), from: i, to: i + 1, verb: isVerbLower(w) });
        i++;
      }
    }

    const isQ = /\?\s*$/.test(sentence.trim());
    const has = (id) => grammar.some(g => g.id === id);

    /* 比较级：A + adj-er + than + B */
    const thanIdx = units.findIndex(u => u.lower === 'than');
    if (thanIdx > 1 && !isQ) {
      const adjIdx = thanIdx - 1;
      const adj = units[adjIdx];
      const lu = lookup(adj.lower);
      if (lu && lu.found && /comparative|比较级/.test(lu.note || '')) {
        const subj = units.slice(0, adjIdx).filter(u => !ARTICLES.has(u.lower) && !['am', 'is', 'are', 'was', 'were'].includes(u.lower)).map(u => u.cn).join('');
        const target = units.slice(thanIdx + 1).filter(u => !ARTICLES.has(u.lower)).map(u => u.cn).join('');
        return { cn: subj + '比' + target + '更' + shortCn(lu.entry.cn) + '。', unknown };
      }
    }

    /* There be：地点 + 有（+量词）+ 名词 */
    const tbIdx = units.findIndex(u => u.lower === 'there');
    if (tbIdx === 0 && units[1] && ['is', 'are', 'was', 'were'].includes(units[1].lower)) {
      let place = '';
      let rest = units.slice(2);
      const PREP_SHORT = { in: '在', on: '在', at: '在', under: '在…下面', behind: '在…后面', near: '在…附近', beside: '在…旁边', above: '在…上方', below: '在…下方', over: '在…上方', inside: '在…里面', outside: '在…外面' };
      const prepIdx = rest.findIndex(u => u.type === 'phrase' ? PLACE_PREPS.has(u.lower.split(' ')[0]) : PLACE_PREPS.has(u.lower));
      if (prepIdx >= 0) {
        place = rest.slice(prepIdx).filter(u => !ARTICLES.has(u.lower)).map(u => {
          if (u.type === 'word' && PREP_SHORT[u.lower]) return PREP_SHORT[u.lower];
          return u.cn;
        }).join('');
        rest = rest.slice(0, prepIdx);
      }
      let thing = rest.filter(u => !ARTICLES.has(u.lower)).map(u => u.cn).join('');
      const hasA = rest.some(u => ['a', 'an'].includes(u.lower));
      const nounUnit = rest.find(u => !ARTICLES.has(u.lower) && !u.isNum && u.type === 'word');
      if (hasA && nounUnit) {
        const lu = lookup(nounUnit.lower);
        const base = lu ? lu.base : nounUnit.lower;
        thing = withClassifier(thing, base);
      }
      const numIdx = rest.findIndex(u => /^[0-9]+$/.test(u.text) || /^[a-z]+$/.test(u.lower) && ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'].includes(u.lower));
      if (numIdx >= 0 && nounUnit) {
        const numCn = rest[numIdx].cn;
        const lu = lookup(nounUnit.lower);
        const base = lu ? lu.base : nounUnit.lower;
        thing = numCn + withClassifier(thing.replace(numCn, ''), base);
      }
      const past = units[1].lower === 'was' || units[1].lower === 'were';
      return { cn: (place || '这里') + (past ? '以前有' : '有') + thing + '。', unknown };
    }

    /* 提取句尾状语：时间 / 地点 / 方式 / please */
    const PREP_SHORT = { in: '在', on: '在', at: '在', under: '在…下面', behind: '在…后面', near: '在…附近', beside: '在…旁边', above: '在…上方', below: '在…下方', over: '在…上方', inside: '在…里面', outside: '在…外面' };
    let timeLead = '', placeLead = '', mannerLead = '', polite = false;
    let core = units.slice();
    for (let pass = 0; pass < 4; pass++) {
      const last = core[core.length - 1];
      if (!last) break;
      if (last.lower === 'please') { polite = true; core.pop(); continue; }
      if (TIME_WORDS.has(last.lower) || /^(last|every|next)\s/.test(last.lower) || /ago$/.test(last.lower)) {
        timeLead = last.cn + timeLead; core.pop(); continue;
      }
      if (last.type === 'phrase' && /^(by |on foot)/.test(last.lower)) {
        mannerLead = last.cn; core.pop(); continue;
      }
      if (last.type === 'phrase' && PLACE_PREPS.has(last.lower.split(' ')[0])) {
        placeLead = last.cn + placeLead; core.pop(); continue;
      }
      /* 连续介词 + 名词短语（如 in the tree / at six） */
      let prepIdx = -1;
      for (let k = core.length - 1; k >= Math.max(0, core.length - 4); k--) {
        if (core[k].type === 'word' && PLACE_PREPS.has(core[k].lower)) { prepIdx = k; break; }
      }
      if (prepIdx >= 0) {
        const seg = core.slice(prepIdx);
        const isTimeSeg = seg.slice(1).some(u => /^[0-9]+/.test(u.text) || TIME_WORDS.has(u.lower) || /^(o'clock|morning|afternoon|evening|night|monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/.test(u.lower));
        const lead = seg.filter(u => !ARTICLES.has(u.lower)).map(u => (u.type === 'word' && PREP_SHORT[u.lower]) ? PREP_SHORT[u.lower] : u.cn).join('') + (isTimeSeg && seg.slice(1).some(u => /^[0-9]+$/.test(u.text)) && !/点|o'clock|分/.test(timeLead) ? '点' : '');
        if (isTimeSeg) timeLead = lead + timeLead;
        else placeLead = lead + placeLead;
        core = core.slice(0, prepIdx);
        continue;
      }
      break;
    }

    /* Wh 特殊疑问句 */
    const whUnit = core[0];
    if (isQ && whUnit && WH[whUnit.lower]) {
      const tail = core.slice(1);
      const qWord = WH[whUnit.lower];
      if (/^(where|when)$/.test(whUnit.lower)) {
        const subjStart = tail.findIndex(u => PRONOUNS.has(u.lower) || (lookup(u.lower).found && /^n/.test(lookup(u.lower).entry.pos || '')));
        if (subjStart >= 0) {
          const subj = tail.slice(subjStart).filter(u => !ARTICLES.has(u.lower)).map(u => u.cn).join('');
          return { cn: subj + (whUnit.lower === 'where' ? '在哪里' : '在什么时候') + '？', unknown };
        }
      }
      if (whUnit.lower === 'who' && tail[0] && ['is', 'are', 'was', 'were'].includes(tail[0].lower)) {
        return { cn: tail.slice(1).filter(u => !ARTICLES.has(u.lower)).map(u => u.cn).join('') + '是谁？', unknown };
      }
      if (['what', 'how', 'how many', 'how much', 'what color', 'what time'].includes(whUnit.lower)) {
        const auxIdx = tail.findIndex(u => ['do', 'does', 'did', 'is', 'are', 'was', 'were', 'can', 'will'].includes(u.lower));
        if (auxIdx >= 0) {
          const subjEnd = tail.findIndex((u, i) => i > auxIdx && u.verb);
          const subj = tail.slice(auxIdx + 1, subjEnd > auxIdx ? subjEnd : auxIdx + 2).filter(u => !ARTICLES.has(u.lower)).map(u => u.cn).join('');
          const act = tail.slice(subjEnd > auxIdx ? subjEnd : auxIdx + 2).filter(u => !ARTICLES.has(u.lower)).map(u => u.cn).join('');
          if (whUnit.lower === 'what color' || whUnit.lower === 'what time') {
            const obj = tail.slice(auxIdx + 1).filter(u => !ARTICLES.has(u.lower)).map(u => u.cn).join('');
            return { cn: obj + (whUnit.lower === 'what color' ? '是什么颜色' : '是几点') + '？', unknown };
          }
          if (qWord === '多少个' || qWord === '多少；多少钱') {
            const np = tail.slice(0, auxIdx).filter(u => !ARTICLES.has(u.lower)).map(u => u.cn).join('');
            return { cn: subj + '有' + qWord.split('；')[0] + np + '？', unknown };
          }
          return { cn: subj + act + qWord + '？', unknown };
        }
      }
      return { cn: core.filter(u => !ARTICLES.has(u.lower)).map(u => u.cn).join('') + qWord + '？', unknown };
    }

    /* 一般疑问句开头助动词 */
    let qStart = 0;
    let qModal = '';
    if (isQ && core[0] && AUX.has(core[0].lower)) {
      if (MODALS[core[0].lower]) qModal = MODALS[core[0].lower].split('；')[0];
      qStart = 1;
    }

    /* 找主语（到第一个动词单元为止） */
    let subjEnd = qStart;
    while (subjEnd < core.length && !core[subjEnd].verb) subjEnd++;
    if (subjEnd === qStart) subjEnd = Math.min(qStart + 1, core.length);
    const subject = core.slice(qStart, subjEnd).filter(u => !ARTICLES.has(u.lower)).map(u => u.cn).join('');
    let rest = core.slice(subjEnd);

    /* 祈使句（无主语、动词原形开头） */
    if (!subject && rest.length && rest[0].verb && !isQ) {
      const action = rest.filter(u => !ARTICLES.has(u.lower)).map(u => u.cn).join('');
      return { cn: (polite ? '请' : '') + action + '！', unknown };
    }

    /* 谓语：去掉 be / do / does / did，保留情态、否定、实义动词 */
    let neg = false;
    let tensePrefix = qModal;
    const filtered = [];
    let beCn = '';
    for (const u of rest) {
      if (['not', "don't", "doesn't", "didn't", "isn't", "aren't", "can't", "won't"].includes(u.lower)) { neg = true; continue; }
      if (ARTICLES.has(u.lower)) continue;
      if (['am', 'is', 'are', 'was', 'were', 'be', 'been'].includes(u.lower)) { beCn = u.lower === 'was' || u.lower === 'were' ? '以前是' : '是'; continue; }
      if (['do', 'does', 'did'].includes(u.lower)) continue;
      if (MODALS[u.lower] && !tensePrefix) { tensePrefix = MODALS[u.lower].split('；')[0]; continue; }
      if (u.lower === 'not') { neg = true; continue; }
      filtered.push(u);
    }
    if (has('prog')) tensePrefix = (neg ? '不' : '') + '正在';
    else if (!tensePrefix && has('future')) tensePrefix = '将要';
    else if (neg && !tensePrefix) tensePrefix = '不';

    const hasRealVerb = filtered.some(u => u.verb && !AUX.has(u.lower));
    let predicate = (beCn && !hasRealVerb ? beCn : '') + filtered.map(u => u.cn).join('');
    if (has('past') && !has('prog') && !has('future') && !qModal && !beCn) predicate += '了';
    if (!predicate) predicate = rest.filter(u => !ARTICLES.has(u.lower)).map(u => u.cn).join('');

    const lead = (timeLead || '') + subject + (placeLead ? (/^在/.test(placeLead) ? placeLead : '在' + placeLead) : '') + (mannerLead || '');
    const endPunct = isQ ? '吗？' : (/!$/.test(sentence) ? '！' : '。');
    return { cn: (polite && !isQ ? '请' : '') + lead + (tensePrefix || '') + predicate + endPunct, unknown };
  }

  function analyzeSentence(sentence) {
    const tokens = tokenize(sentence);
    const wordTokens = tokens.filter(t => t.isWord);
    const phrases = matchPhrases(tokens);
    const grammar = analyzeGrammar(sentence, tokens, phrases);
    let trans;
    const pat = patternTranslate(sentence);
    if (pat) trans = { cn: pat, method: '常用句型', unknown: [] };
    else trans = ruleTranslate(sentence, tokens, phrases, grammar);

    const items = wordTokens.map(t => {
      const lu = lookup(t.lower);
      return {
        raw: t.raw, key: lu ? lu.key : t.lower, found: !!(lu && lu.found),
        base: lu ? lu.base : t.lower, entry: lu ? lu.entry : null,
        derived: !!(lu && lu.derived), note: lu ? lu.note : '', start: t.start
      };
    });
    return { en: sentence.trim(), tokens, items, phrases, grammar, cn: trans.cn, method: trans.method || '本地规则翻译', unknown: trans.unknown || [] };
  }

  function classify(text, sentences) {
    const cn = chineseCount(text);
    const en = latinCount(text);
    if (cn > en && cn > 3) return 'chinese';
    const words = sentences.flatMap(s => tokenize(s).filter(t => t.isWord));
    if (sentences.length > 1 || text.split('\n').filter(Boolean).length > 2 || words.length > 28) return 'paragraph';
    if (words.length <= 1) return 'word';
    const hasEnd = /[.!?。！？]\s*$/.test(text.trim());
    if (!hasEnd && words.length <= 6 && !sentences[0].match(/\b(am|is|are|was|were|do|does|did|can|will|like|want|have|go)\b/i)) return 'phrase';
    return 'sentence';
  }

  function analyze(text) {
    const clean = normalize(text);
    if (!clean) return null;
    /* 教材题号分句：「1 xxx 2 xxx 3 xxx…」每个编号算一句，题号不进朗读文本 */
    const numbered = splitByNumberMarks(clean);
    let sentenceTexts, sentenceNums;
    if (numbered) {
      sentenceTexts = numbered.map(p => p.body);
      sentenceNums = numbered.map(p => p.num);
    } else {
      sentenceTexts = clean.split(/(?<=[.!?。！？])\s+|\n+/).map(s => s.trim()).filter(Boolean);
      sentenceNums = null;
    }
    const type = classify(clean, sentenceTexts);
    const parts = sentenceTexts.map(analyzeSentence);
    const allItems = parts.flatMap(p => p.items);
    const unique = [];
    const seen = new Set();
    allItems.forEach(it => {
      const k = it.base;
      if (!seen.has(k) && /^[a-z]/.test(k)) { seen.add(k); unique.push(it); }
    });
    const grades = unique.filter(u => u.entry).map(u => u.entry.grade || 3);
    const grade = grades.length ? Math.round(grades.reduce((a, b) => a + b, 0) / grades.length) : 3;
    return {
      raw: clean, type, sentences: parts, items: allItems, unique,
      grade, chineseRatio: chineseCount(clean) / Math.max(1, chineseCount(clean) + latinCount(clean)),
      wordCount: allItems.length,
      sentenceNums,
      unknownWords: [...new Set(unique.filter(u => !u.found).map(u => u.raw.toLowerCase()))]
    };
  }

  /* 识别教材式连续题号（如「1 I can fly a kite 2 I can't play basketball …」）：
     题号需 ≥3 个、从 1 开始且连续递增，避免把句中普通数字误判成题号 */
  function splitByNumberMarks(text) {
    const re = /(^|\s)(\d{1,2})(?=\s)/g;
    const marks = [];
    let m;
    while ((m = re.exec(text))) marks.push({ num: Number(m[2]), idx: m.index + m[1].length });
    if (marks.length < 3 || marks[0].num !== 1) return null;
    for (let i = 1; i < marks.length; i++) {
      if (marks[i].num !== marks[i - 1].num + 1) return null;
    }
    const parts = [];
    for (let i = 0; i < marks.length; i++) {
      const end = i + 1 < marks.length ? marks[i + 1].idx : text.length;
      const body = text.slice(marks[i].idx + String(marks[i].num).length, end).trim();
      if (body) parts.push({ num: marks[i].num, body });
    }
    return parts.length >= 3 ? parts : null;
  }

  window.Analyzer = { analyze, analyzeSentence, lookup, tokenize, matchPhrases, shortCn, translatePhrase, normalize };
})();
