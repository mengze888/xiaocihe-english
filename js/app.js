/* 小词盒 · 主控制器 */
(function () {
  const $ = (s, root) => (root || document).querySelector(s);
  const $$ = (s, root) => Array.from((root || document).querySelectorAll(s));
  const A = window.Analyzer, S = window.Store, T = window.Speech;

  /* ---------- 全局错误记录（诊断面板展示，手机上出问题截图发回来即可定位） ---------- */
  const ERRLOG = 'xci_errors_v1';
  const APP_VER = 'v1.0.25';
  function logErr(where, e) {
    try {
      const msg = (e && (e.message || (e.reason && e.reason.message))) || String(e);
      const arr = JSON.parse(localStorage.getItem(ERRLOG) || '[]');
      arr.unshift({ at: Date.now(), where: String(where), msg: String(msg).slice(0, 180) });
      localStorage.setItem(ERRLOG, JSON.stringify(arr.slice(0, 10)));
    } catch (err) {}
  }
  window.addEventListener('error', e => logErr('JS运行', e.error || e.message));
  window.addEventListener('unhandledrejection', e => logErr('异步', e.reason));
  /* 发音统一入口：失败给提示并记录，不让按钮"点了没反应" */
  function safeSpeak(text, opts) {
    try {
      if (!T || !T.supported()) { toast('本机语音引擎不可用，可在手机系统设置里检查"文字转语音"'); return; }
      T.speak(text, opts);
    } catch (e) { logErr('发音', e); toast('发音失败：' + ((e && e.message) || e)); }
  }
  let currentResult = null;
  let debounceTimer = null;
  let currentPage = 'scan';
  let wordFilter = 'all';
  let reviewMode = 'mix';
  let quiz = null;

  /* ---------- 朗读逐词高亮 ---------- */
  let speakSeq = 0;        /* 朗读批次号：新朗读会中断旧的逐句队列 */
  let activeHL = [];       /* 当前被点亮的词元素 */
  let hlBubble = null;     /* 朗读时浮在当前词上方的中文气泡 */
  function hideBubble() { if (hlBubble) hlBubble.classList.remove('show'); }
  function clearHL() {
    activeHL.forEach(el => el.classList.remove('speaking'));
    activeHL = [];
    hideBubble();
  }
  /* 在单词上方浮出中文释义气泡（优先短语释义，其次单词释义） */
  function showBubbleFor(el) {
    let cn = '';
    const ph = el.closest ? el.closest('.phrase-hit') : null;
    if (ph && ph.title) cn = ph.title;
    else {
      const lu = A.lookup((el.dataset.word || '').toLowerCase());
      if (lu && lu.found) cn = A.shortCn(lu.entry.cn);
    }
    if (!cn) { hideBubble(); return; }
    if (!hlBubble) {
      hlBubble = document.createElement('div');
      hlBubble.id = 'hlCnBubble';
      document.body.appendChild(hlBubble);
    }
    const b = hlBubble;
    b.textContent = cn;
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth || 360;
    b.style.left = Math.min(Math.max(r.left + r.width / 2, 70), vw - 70) + 'px';
    /* 词太靠上时气泡放到词下方 */
    if (r.top < 56) b.style.top = (r.bottom + 6) + 'px';
    else b.style.top = (r.top - 34) + 'px';
    b.classList.add('show');
  }
  /* 生成某句的边界回调：charIndex → 点亮对应单词 */
  function makeBoundaryFn(sentIdx, sentText) {
    const container = document.querySelector(`.sent-flow[data-si="${sentIdx}"]`);
    if (!container) return null;
    const els = Array.from(container.querySelectorAll('[data-start]'))
      .map(el => ({ el, s: Number(el.dataset.start), e: Number(el.dataset.end) }))
      .sort((a, b) => a.s - b.s);
    if (!els.length) return null;
    return charIndex => {
      clearHL();
      let hit = els.find(x => charIndex >= x.s && charIndex < x.e);
      if (!hit) { els.forEach(x => { if (x.s <= charIndex) hit = x; }); }
      if (!hit) hit = els[0];
      hit.el.classList.add('speaking');
      activeHL.push(hit.el);
      showBubbleFor(hit.el);
    };
  }
  /* 朗读 + 高亮：单词/短语/单句直接读；整段按句逐句读，每句内部逐词点亮 */
  function speakWithHighlight(text, opts) {
    opts = opts || {};
    const seq = ++speakSeq;
    clearHL();
    T.stop();
    const res = currentResult;
    const hasFlow = !!document.querySelector('.sent-flow');
    if (!res || !res.sentences || !hasFlow) { T.speak(text, opts); return; }
    const sentIdx = res.sentences.findIndex(s => s.en === text);
    if (sentIdx >= 0) {
      T.speak(text, Object.assign({}, opts, {
        onboundary: makeBoundaryFn(sentIdx, text),
        onend: () => { if (seq === speakSeq) clearHL(); }
      }));
      return;
    }
    /* 整段：逐句排队朗读 */
    let i = 0;
    const next = () => {
      if (seq !== speakSeq) return;
      if (i >= res.sentences.length) { clearHL(); return; }
      const idx = i;
      const sent = res.sentences[idx];
      T.speak(sent.en, Object.assign({}, opts, {
        onboundary: makeBoundaryFn(idx, sent.en),
        onend: () => { if (seq !== speakSeq) return; i = idx + 1; setTimeout(next, 150); }
      }));
    };
    next();
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  }
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg; el.classList.add('show');
    clearTimeout(el._timer); el._timer = setTimeout(() => el.classList.remove('show'), 2000);
  }
  function gradeName(g) { return ['', '', '', '三年级', '四年级', '五年级', '六年级', '', '人教版'][g] || '小学超纲'; }

  /* ---------- 导航 ---------- */
  function switchPage(name) {
    currentPage = name;
    $$('.page').forEach(p => p.classList.toggle('active', p.id === 'page-' + name));
    $$('.tab').forEach(b => b.classList.toggle('active', b.dataset.page === name));
    if (name === 'words') renderWords();
    if (name === 'bank') renderBank();
    if (name === 'records') renderRecords();
    if (name === 'review') renderReviewHome();
    if (name === 'me') renderMe();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  /* ---------- 识别页 ---------- */
  function runRecognize(text, fromHistory) {
    const val = String(text || '').trim();
    if (!val) { $('#resultArea').innerHTML = ''; $('#statusText').textContent = '等待粘贴'; return; }
    const res = A.analyze(val);
    currentResult = res;
    $('#statusText').textContent = '已自动识别';
    if (res.chineseRatio > 0.6) {
      $('#resultArea').innerHTML = `<div class="card"><div class="empty-state">
        <h3>检测到中文啦</h3><p>请复制英文单词或句子，粘贴进来就会自动识别哦～</p></div></div>`;
      return;
    }
    $('#inputText').value = val;
    if (!fromHistory) S.addHistory(val, res.type);
    S.addRecord({ type: 'text', text: val });
    updateBadges();
    renderResult(res);
    /* 在线翻译（手动开启时）：逐句请求更准的译文，完成后重渲染；失败保持本地翻译 */
    if (window.Online && window.Online.transEnabled() && res.sentences && res.sentences.length) {
      window.Online.translateSentences(res.sentences).then(r => {
        if (!r.ok) { toast('在线翻译不可用，已用本地翻译'); return; }
        if (window.Speech && window.Speech.isSpeaking && window.Speech.isSpeaking()) return; /* 朗读中不重绘 */
        if (currentResult === res) renderResult(res);
        toast('已用在线翻译优化结果');
      }).catch(() => {});
    }
  }

  function renderResult(res) {
    const typeName = { word: '单词', phrase: '短语', sentence: '句子', paragraph: '短文', chinese: '中文' }[res.type] || '文本';
    const grade = res.grade === 8 ? '人教版词汇' : (res.grade <= 6 ? gradeName(res.grade) + '词汇' : '拓展词汇');
    const saved = S.getWords().map(w => w.key);
    const unknownSet = new Set(res.unknownWords);

    let chipsHtml = '';
    res.sentences.forEach((sent, si) => {
      const numLabel = (res.sentenceNums && res.sentenceNums[si]) || si + 1;
      if (res.sentences.length > 1) chipsHtml += `<div class="section-label">第 ${numLabel} 句</div>`;
      chipsHtml += `<div class="sent-flow" data-si="${si}">`;
      const phraseByStart = new Map();
      sent.phrases.forEach(p => phraseByStart.set(p.start, p));
      const wordTokens = sent.tokens.filter(t => t.isWord || t.isNum);
      let activeEnd = -1;
      wordTokens.forEach(t => {
        if (activeEnd >= 0 && t.start >= activeEnd) { chipsHtml += '</span>'; activeEnd = -1; }
        const pStart = phraseByStart.get(t.start);
        if (pStart) { chipsHtml += `<span class="phrase-hit" title="${esc(pStart.cn)}">`; activeEnd = pStart.end; }
        const posAttr = `data-start="${t.start}" data-end="${t.end}"`;
        if (t.isWord) {
          const lu = A.lookup(t.lower);
          const cls = !lu || !lu.found ? 'unknown' : (lu.derived ? 'derived' : 'known');
          const tip = !lu || !lu.found ? '点我记单词' : (lu.derived ? lu.note : A.shortCn(lu.entry.cn));
          chipsHtml += `<button type="button" class="w-chip ${cls}" ${posAttr} data-word="${esc(t.raw)}" data-key="${esc(lu ? lu.key : t.lower)}" title="${esc(tip)}">${esc(t.raw)}</button>`;
        } else {
          chipsHtml += `<span class="w-chip" ${posAttr}>${esc(t.raw)}</span>`;
        }
      });
      if (activeEnd >= 0) chipsHtml += '</span>';
      chipsHtml += '</div>';
      if (sent.cn) chipsHtml += `<div class="sent-cn-inline">${esc(sent.cn)}</div>`;
    });

    const grammarHtml = res.sentences.flatMap(s => s.grammar).filter((g, i, arr) => arr.findIndex(x => x.id === g.id) === i);
    const grammarBlock = grammarHtml.length
      ? `<div class="section-label">语法小课堂</div><div class="grammar-list">${grammarHtml.map(g => `
          <div class="grammar-item"><div class="grammar-name">${esc(g.name)}${g.evidence ? `<span class="grammar-ev">${esc(g.evidence)}</span>` : ''}</div>
          <div class="grammar-explain">${esc(g.explain)}</div></div>`).join('')}</div>`
      : '';

    const transHtml = res.sentences.map((s, i) => `
      <div class="sentence-block">
        <div class="sentence-en">${esc(s.en)}</div>
        <div class="sentence-cn">${esc(s.cn)}</div>
        <div class="sentence-meta"><span class="badge badge-gray">${esc(s.method)}</span>
          <button type="button" data-speak="${esc(s.en)}">朗读这句</button></div>
      </div>`).join('');

    const unknownHtml = res.unknownWords.length
      ? `<div class="section-label">生词提示（点词看释义 / 收藏）</div><div class="unknown-list">${res.unknownWords.map(w =>
          `<button type="button" class="unknown-chip" data-word="${esc(w)}" data-key="${esc(w)}">${esc(w)}</button>`).join('')}</div>`
      : '';

    const allSaved = res.unique.filter(u => !saved.includes(u.key)).length === 0;
    $('#resultArea').innerHTML = `
      <div class="card">
        <div class="result-head">
          <span class="badge badge-green">${typeName}</span>
          <span class="badge badge-blue">${grade}</span>
          <span class="badge badge-gray">${res.wordCount} 个词</span>
          <div class="result-tools">
            <button class="icon-btn" type="button" data-speak="${esc(res.raw)}">
              <svg viewBox="0 0 24 24" class="ic"><path d="M4 9v6h4l5 4V5L8 9H4zm12.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4z"/></svg>朗读
            </button>
            <button class="icon-btn" type="button" data-speak="${esc(res.raw)}" data-slow="1">慢速</button>
          </div>
        </div>
        <div class="section-label">逐词点读</div>
        <div class="word-flow">${chipsHtml}</div>
        <div class="legend"><span><i style="background:#fff;border:1px solid #cfe3d8"></i>课内词</span><span><i style="background:#e7f7ef"></i>短语</span><span><i style="background:#fff2e4;border:1px solid #f08a2e"></i>需重点记</span></div>
        <div class="tap-hint">点任意单词，可看音标、例句、加入生词本</div>
        ${unknownHtml}
      </div>
      <div class="card">
        <div class="card-head"><div class="card-title">整句翻译</div><div class="mini-tag">本地规则</div></div>
        <div class="translation">${transHtml}</div>
      </div>
      ${grammarBlock ? `<div class="card"><div class="card-title">语法小课堂</div>${grammarBlock.replace(/<div class="section-label">语法小课堂<\/div>/, '')}</div>` : ''}
      <div class="card" style="background:#fbfefc">
        <button class="btn btn-primary" style="width:100%" type="button" id="btnSaveNewWords" ${allSaved ? 'disabled' : ''}>
          ${allSaved ? '本句单词都已收藏' : '把本句新词加入生词本'}
        </button>
      </div>`;
  }

  /* ---------- 单词详情弹层 ---------- */
  function openWordSheet(word, key, derivedNote) {
    const lu = A.lookup(word);
    const isSaved = S.hasWord(key || word);
    const entry = lu && lu.found ? lu.entry : null;
    const phrase = (currentResult && currentResult.sentences || []).flatMap(s => s.phrases).find(p => p.text.toLowerCase().includes((word || '').toLowerCase()));
    let cn = entry ? entry.cn : '';
    const note = derivedNote || (lu && lu.note) || '';

    $('#sheetBody').innerHTML = `
      <div class="sheet-word">${esc(entry ? entry.w : word)}</div>
      ${entry && entry.ph ? `<div class="sheet-ph">/${esc(entry.ph)}/</div>` : ''}
      <div class="sheet-cn">
        ${entry && entry.pos ? `<span class="sheet-pos">${esc(entry.pos)}</span>` : ''}
        ${entry ? esc(entry.cn) : '<span style="color:var(--muted);font-size:15px">小学核心词库暂未收录，可以自己记一个意思</span>'}
      </div>
      ${phrase ? `<div class="sheet-note" style="background:var(--green-soft);color:var(--green-dark)">短语：${esc(phrase.text)} → ${esc(phrase.cn)}</div>` : ''}
      ${note ? `<div class="sheet-note">${esc(note)}</div>` : ''}
      ${!entry ? `<div style="margin-top:12px"><input id="customCn" type="text" placeholder="输入中文意思（可选）" style="width:100%;border:1px solid var(--line);border-radius:10px;padding:9px 11px;outline:none"></div>` : ''}
      ${entry && entry.ex ? `<div class="sheet-ex"><div class="en">${esc(entry.ex)}</div><div class="cn">${esc(entry.exCn)}</div></div>` : ''}
      <div class="sheet-actions">
        <button class="btn btn-ghost" type="button" id="sheetSpeak">朗读</button>
        <button class="btn btn-primary" type="button" id="sheetSave">${isSaved ? '已收藏 · 移除' : '加入生词本'}</button>
      </div>
      ${isSaved ? `<button class="btn btn-warn" style="width:100%;margin-top:8px" type="button" id="sheetDelete">从生词本删除</button>` : ''}`;
    $('#sheetBackdrop').classList.add('show');
    $('#wordSheet').classList.add('show');
    $('#wordSheet').setAttribute('aria-hidden', 'false');

    $('#sheetSpeak').onclick = () => T.speak(entry ? entry.w : word);
    $('#sheetSave').onclick = () => {
      const k = entry ? entry.w.toLowerCase() : (key || word).toLowerCase();
      if (S.hasWord(k)) { S.removeWord(k); toast('已移出生词本'); closeSheet(); updateBadges(); if (currentPage === 'words') renderWords(); if (currentResult) renderResult(currentResult); return; }
      const custom = $('#customCn') ? $('#customCn').value.trim() : '';
      S.addWord({ key: k, w: entry ? entry.w : word, ph: entry ? entry.ph : '', pos: entry ? entry.pos : '',
        cn: entry ? entry.cn : custom, grade: entry ? entry.grade : 7, ex: entry ? entry.ex : '', exCn: entry ? entry.exCn : '' });
      toast('已加入生词本'); closeSheet(); updateBadges();
      if (currentPage === 'words') renderWords();
      if (currentResult) renderResult(currentResult);
    };
    if ($('#sheetDelete')) $('#sheetDelete').onclick = () => {
      S.removeWord((entry ? entry.w : word).toLowerCase()); toast('已删除'); closeSheet(); updateBadges();
      if (currentPage === 'words') renderWords();
      if (currentResult) renderResult(currentResult);
    };
  }
  function closeSheet() {
    $('#sheetBackdrop').classList.remove('show');
    $('#wordSheet').classList.remove('show');
    $('#wordSheet').setAttribute('aria-hidden', 'true');
  }

  /* ---------- 生词本 ---------- */
  function renderWords() {
    const all = S.getWords();
    $('#wordsSummary').textContent = all.length ? `共 ${all.length} 个词 · 已掌握 ${all.filter(w => (w.mastery || 0) >= 3).length} 个` : '还没有收藏的单词';
    const q = ($('#wordSearch').value || '').trim().toLowerCase();
    const list = all.filter(w => {
      if (wordFilter !== 'all' && String(w.grade) !== wordFilter) return false;
      if (q && !(`${w.w} ${w.cn}`.toLowerCase().includes(q))) return false;
      return true;
    });
    if (!list.length) {
      $('#wordsList').innerHTML = `<div class="card"><div class="empty-state">
        <h3>${all.length ? '没有找到符合条件的词' : '生词本还是空的'}</h3>
        <p>${all.length ? '换个词或筛选条件试试' : '在「识别」页点单词，就能加入生词本啦'}</p></div></div>`;
      return;
    }
    $('#wordsList').innerHTML = list.map(w => `
      <div class="word-row">
        <div class="word-row-main" data-open-word="${esc(w.key)}" data-word="${esc(w.w)}">
          <div class="word-row-top"><span class="word-row-w">${esc(w.w)}</span>${w.ph ? `<span class="word-row-ph">/${esc(w.ph)}/</span>` : ''}
            <span class="badge badge-gray">${gradeName(Number(w.grade))}</span></div>
          <div class="word-row-cn">${esc(w.cn || '（未填中文意思）')}</div>
          <div class="stars">${'★'.repeat(Math.min(5, w.mastery || 0))}${'☆'.repeat(5 - Math.min(5, w.mastery || 0))}</div>
        </div>
        <div class="word-row-actions">
          <button class="mini-btn" type="button" data-speak="${esc(w.w)}" title="朗读"><svg viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9H4zm12.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4z"/></svg></button>
          <button class="mini-btn del" type="button" data-del-word="${esc(w.key)}" title="删除"><svg viewBox="0 0 24 24"><path d="M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg></button>
        </div>
      </div>`).join('');
  }

  /* ---------- 复习 ---------- */
  function renderReviewHome() {
    const words = S.getWords();
    $('#reviewHint').textContent = words.length
      ? `生词本里有 ${words.length} 个词，每次练最多 10 题`
      : '先去「识别」页点单词收藏，就能来复习啦';
    $('#btnStartReview').disabled = !words.length;
    $('#btnStartReview').textContent = words.length ? '开始复习' : '先去收藏几个生词';
    $('#reviewQuiz').classList.add('hidden');
    $('#reviewHome').classList.remove('hidden');
  }
  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  function startQuiz() {
    const pool = shuffle(S.getWords()).slice(0, 10);
    if (!pool.length) return;
    quiz = { items: pool, idx: 0, correct: 0, answered: false, mode: reviewMode };
    $('#reviewHome').classList.add('hidden');
    $('#reviewQuiz').classList.remove('hidden');
    showQuestion();
  }
  function showQuestion() {
    if (!quiz) return;
    if (quiz.idx >= quiz.items.length) {
      const pct = Math.round(quiz.correct / quiz.items.length * 100);
      const cheer = pct >= 90 ? '太棒了，全都记得牢牢的！' : pct >= 60 ? '不错哦，再多练几次就记住啦！' : '别灰心，生词多见几次就熟啦！';
      $('#reviewQuiz').innerHTML = `<div class="card quiz-result">
        <div class="quiz-score">${pct}%</div>
        <h3>答对 ${quiz.correct} / ${quiz.items.length} 题</h3><p>${cheer}</p>
        <button class="btn btn-primary btn-lg" type="button" id="btnAgain">再来一轮</button>
        <button class="btn btn-ghost btn-lg" type="button" id="btnBackWords">回到生词本</button>
      </div>`;
      $('#btnAgain').onclick = startQuiz;
      $('#btnBackWords').onclick = () => switchPage('words');
      return;
    }
    const cur = quiz.items[quiz.idx];
    quiz.answered = false;
    let mode = quiz.mode;
    if (mode === 'mix') mode = Math.random() < 0.5 ? 'en2cn' : 'cn2en';
    quiz.currentMode = mode;
    const prompt = mode === 'en2cn' ? cur.w : (cur.cn || cur.w);
    const promptSub = mode === 'en2cn' ? (cur.ph ? '/' + cur.ph + '/' : '') : '选出对应的英文单词';
    const others = shuffle(S.getWords().filter(w => w.key !== cur.key && (mode === 'en2cn' ? w.cn : w.w))).slice(0, 3);
    const correctVal = mode === 'en2cn' ? (cur.cn || '（未填意思）') : cur.w;
    const opts = shuffle([{ text: correctVal, ok: true }, ...others.map(w => ({ text: mode === 'en2cn' ? w.cn : w.w, ok: false }))]);

    $('#reviewQuiz').innerHTML = `
      <div class="card">
        <div class="quiz-progress"><i style="width:${(quiz.idx / quiz.items.length * 100)}%"></i></div>
        <div class="quiz-top"><span>第 ${quiz.idx + 1} / ${quiz.items.length} 题</span><span>已答对 ${quiz.correct}</span></div>
        <div class="quiz-q">${esc(prompt)}</div>
        <div class="quiz-ph">${esc(promptSub)} ${mode === 'en2cn' ? '<button type="button" id="quizSpeak" class="icon-btn" style="margin-left:6px">听发音</button>' : ''}</div>
        <div class="quiz-options">${opts.map(o => `<button type="button" class="quiz-opt" data-ok="${o.ok ? '1' : ''}">${esc(o.text)}</button>`).join('')}</div>
        <div class="quiz-feedback" id="quizFeedback"></div>
        <button class="btn btn-primary btn-lg hidden" type="button" id="btnNext">下一题</button>
      </div>`;
    if ($('#quizSpeak')) $('#quizSpeak').onclick = () => T.speak(cur.w);
    $$('.quiz-opt').forEach(btn => btn.onclick = () => {
      if (quiz.answered) return;
      quiz.answered = true;
      const ok = btn.dataset.ok === '1';
      $$('.quiz-opt').forEach(b => {
        if (b.dataset.ok === '1') b.classList.add('correct');
        else if (b === btn) b.classList.add('wrong');
      });
      if (ok) quiz.correct++;
      S.markReview(cur.key, ok);
      const fb = $('#quizFeedback');
      fb.className = 'quiz-feedback ' + (ok ? 'ok' : 'no');
      fb.textContent = ok ? '答对啦！真厉害' : '再记一下：' + cur.w + ' → ' + (cur.cn || '（未填意思）');
      $('#btnNext').classList.remove('hidden');
      $('#btnNext').textContent = quiz.idx === quiz.items.length - 1 ? '看结果' : '下一题';
      updateBadges();
    });
    $('#btnNext').onclick = () => { quiz.idx++; showQuestion(); };
  }

  /* ---------- 我的 ---------- */
  function renderMe() {
    const st = S.getStats(), words = S.getWords();
    $('#statLookups').textContent = st.lookups || 0;
    $('#statWords').textContent = words.length;
    $('#statReviews').textContent = st.reviews || 0;
    $('#statAcc').textContent = (st.reviews ? Math.round(st.correct / st.reviews * 100) : 0) + '%';
    const h = S.getHistory();
    $('#historyList').innerHTML = h.length
      ? h.map(x => `<div class="history-item" data-history="${esc(x.text)}"><span>${esc(x.text)}</span><time>${timeAgo(x.at)}</time></div>`).join('')
      : '<p class="muted">还没有识别记录</p>';
    const set = S.getSettings();
    $('#rateSlider').value = set.rate || 0.9;
    $('#rateVal').textContent = (set.rate || 0.9).toFixed(2);
    $('#autoDetectSwitch').checked = set.autoDetect !== false;
    $('#onlineTransSwitch').checked = !!set.onlineTranslate;
    $('#onlineSpeakSwitch').checked = !!set.onlineSpeak;
    populateVoiceSel();
    $('#dictSize').textContent = window.DICT_SIZE || 0;
  }
  /* 填充发音人下拉（本机英文发音人，按音质排序）；列表为空时显示引擎提示 */
  function populateVoiceSel(retry) {
    if (!window.Speech) return;
    const sel = $('#voiceSel');
    const hint = $('#voiceHint');
    const cur = S.getSettings().voiceName || '';
    const fill = vs => {
      sel.innerHTML = '<option value="">自动（最自然）</option>' +
        vs.map(v => `<option value="${esc(v.name)}"${v.name === cur ? ' selected' : ''}>${esc(v.name)}${v.lang ? ' · ' + esc(v.lang) : ''}</option>`).join('');
      if (cur && !vs.some(v => v.name === cur)) sel.value = '';
      /* 只有一个发音人时提示用户可安装更高质量的语音引擎 */
      if (hint) hint.style.display = (vs.length && vs.length <= 1) ? '' : 'none';
    };
    const emptyOrRetry = () => {
      /* 部分安卓 TTS 引擎初始化慢，首次返回空列表时 800ms 后重试一次 */
      if (retry !== false) setTimeout(() => populateVoiceSel(false), 800);
    };
    if (window.Speech.listAllVoices) {
      window.Speech.listAllVoices().then(vs => { fill(vs); if (!vs.length) emptyOrRetry(); }).catch(() => {});
    } else {
      const vs = window.Speech.listEnglishVoices ? window.Speech.listEnglishVoices() : [];
      fill(vs);
      if (!vs.length) emptyOrRetry();
    }
  }
  /* ---------- 我的记录：粘贴/拍照识别自动存档，可回看/重新识别/删除 ---------- */
  function blobToThumbUrl(blob, maxW, q) {
    maxW = maxW || 640; q = q || 0.55;
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        try {
          const scale = Math.min(1, maxW / img.naturalWidth);
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(img.naturalWidth * scale));
          c.height = Math.max(1, Math.round(img.naturalHeight * scale));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/jpeg', q));
        } catch (e) { reject(e); }
      };
      img.onerror = () => { reject(new Error('thumb failed')); };
      img.src = url;
    });
  }
  function dataUrlToBlob(u) { return fetch(u).then(r => r.blob()); }
  function renderRecords() {
    const el = $('#recordsList');
    const list = S.getRecords();
    $('#recordsCount').textContent = list.length ? '共 ' + list.length + ' 条' : '';
    if (!list.length) {
      el.innerHTML = '<p class="muted">还没有记录：粘贴英文或拍照识别后会自动保存到这里，关掉软件也不会丢</p>';
      return;
    }
    el.innerHTML = list.map(r => `
      <div class="record-item" data-rid="${esc(r.id)}">
        ${r.img ? `<img class="record-thumb" src="${r.img}" alt="">` : '<div class="record-thumb record-thumb-text">📝</div>'}
        <div class="record-body">
          <div class="record-text">${esc(r.text || '（未识别出文字）')}</div>
          <div class="record-meta"><time>${timeAgo(r.at)}</time>
            ${r.text ? `<button class="btn btn-ghost btn-sm" data-rcopy="${esc(r.id)}" type="button">复制</button>` : ''}
            <button class="btn btn-ghost btn-sm" data-ruse="${esc(r.id)}" type="button">${r.img ? '重新识别' : '解析'}</button>
            <button class="btn btn-ghost btn-sm" data-rdel="${esc(r.id)}" type="button">删除</button>
          </div>
        </div>
      </div>`).join('');
  }
  function bindRecords(usePhoto) {
    $('#recordsList').addEventListener('click', e => {
      const copy = e.target.closest('[data-rcopy]');
      const use = e.target.closest('[data-ruse]');
      const del = e.target.closest('[data-rdel]');
      if (copy) {
        const r = S.getRecords().find(x => x.id === copy.dataset.rcopy);
        if (r && r.text) {
          (navigator.clipboard ? navigator.clipboard.writeText(r.text) : Promise.reject())
            .then(() => toast('已复制')).catch(() => toast('复制失败，请长按文字手动复制'));
        }
        return;
      }
      if (use) {
        const r = S.getRecords().find(x => x.id === use.dataset.ruse);
        if (!r) return;
        switchPage('scan');
        if (r.img && usePhoto) { dataUrlToBlob(r.img).then(b => usePhoto(b)).catch(() => toast('图片读取失败')); }
        else { $('#inputText').value = r.text; runRecognize(r.text); }
        return;
      }
      if (del) {
        S.removeRecord(del.dataset.rdel);
        renderRecords();
        toast('已删除这条记录');
      }
    });
    $('#btnClearRecords').onclick = () => {
      if (confirm('确定清空全部记录吗？生词本不受影响')) { S.clearRecords(); renderRecords(); toast('已清空'); }
    };
    $('#btnRecords').onclick = () => switchPage('records');
    $('#btnRecordsBack').onclick = () => switchPage('scan');
  }

  function timeAgo(ts) {
    const d = Date.now() - ts;
    if (d < 60000) return '刚刚';
    if (d < 3600000) return Math.floor(d / 60000) + '分钟前';
    if (d < 86400000) return Math.floor(d / 3600000) + '小时前';
    return Math.floor(d / 86400000) + '天前';
  }
  function updateBadges() {
    const n = S.getWords().length;
    $('#tabWordCount').textContent = n > 99 ? '99+' : n;
  }

  /* ---------- 词库背诵页（易背单词风格） ---------- */
  let bankList = [], bankIdx = 0, bankFilter = 'all', bankQuery = '', bankRefocus = false;
  function buildBankList() {
    const q = bankQuery.trim().toLowerCase();
    let arr = Object.values(window.DICT || {});
    if (bankFilter === '8') arr = arr.filter(w => w.grade === 8);
    else if (bankFilter !== 'all') arr = arr.filter(w => w.grade === Number(bankFilter));
    if (q) arr = arr.filter(w => w.w.toLowerCase().includes(q) || (w.cn || '').includes(bankQuery.trim()));
    arr.sort((a, b) => a.grade - b.grade || a.w.localeCompare(b.w));
    bankList = arr;
    if (bankIdx >= arr.length) bankIdx = Math.max(0, arr.length - 1);
  }
  function renderBank() {
    buildBankList();
    const count = bankList.length;
    const cur = bankList[bankIdx];
    const chips = [['all', '全部'], ['3', '三年级'], ['4', '四年级'], ['5', '五年级'], ['6', '六年级'], ['8', '人教版']];
    let html = `
      <div class="section-head">
        <div><h2>词库背诵</h2><p class="muted">共 ${count} 词${bankFilter === '8' ? ' · 人教版兜底词库' : ''}</p></div>
      </div>
      <div class="filter-row" id="bankFilters">${chips.map(c =>
        `<button class="filter ${bankFilter === c[0] ? 'active' : ''}" data-bank="${c[0]}">${c[1]}</button>`).join('')}</div>
      <div class="search-bar">
        <svg viewBox="0 0 24 24" class="ic"><path d="M10 4a6 6 0 1 0 3.8 10.7l4.7 4.7 1.4-1.4-4.7-4.7A6 6 0 0 0 10 4zm0 2a4 4 0 1 1 0 8 4 4 0 0 1 0-8z"/></svg>
        <input id="bankSearch" type="search" placeholder="搜索单词或中文意思" value="${esc(bankQuery)}">
      </div>`;
    if (!cur) {
      html += `<div class="card"><div class="empty-state"><h3>没有找到单词</h3><p>换个筛选或搜索词试试～</p></div></div>`;
    } else {
      const isSaved = S.hasWord(cur.w.toLowerCase());
      html += `
      <div class="card bank-card">
        <div class="bank-counter">${bankIdx + 1} / ${count}${cur.grade === 8 ? ' <span class="badge badge-green">人教版</span>' : ''}</div>
        <div class="bank-word">${esc(cur.w)}</div>
        ${cur.ph ? `<div class="bank-ph">/${esc(cur.ph)}/</div>` : ''}
        <div class="bank-speak-row">
          <button class="btn btn-primary" type="button" id="bankSpeak">🔊 发音</button>
          <button class="btn btn-ghost" type="button" id="bankSlow">🐢 慢速重读</button>
        </div>
        <div class="bank-cn">${cur.pos ? `<span class="sheet-pos">${esc(cur.pos)}</span>` : ''}${esc(cur.cn)}</div>
        ${cur.ex ? `<div class="bank-ex"><div class="en">${esc(cur.ex)}</div><div class="cn">${esc(cur.exCn)}</div></div>` : ''}
        <button class="btn ${isSaved ? 'btn-warn' : 'btn-primary'}" style="width:100%" type="button" id="bankSave">${isSaved ? '★ 已收藏 · 点击移除' : '☆ 加入生词本'}</button>
        <div class="bank-nav">
          <button class="btn btn-ghost" type="button" id="bankPrev">← 上一个</button>
          <button class="btn btn-ghost" type="button" id="bankNext">下一个 →</button>
        </div>
        <p class="muted small" style="text-align:center;margin-top:8px">看完一个词会自动读一遍发音</p>
      </div>`;
    }
    $('#bankBody').innerHTML = html;
    if (cur) {
      $('#bankSpeak').onclick = () => safeSpeak(cur.w);
      $('#bankSlow').onclick = () => safeSpeak(cur.w, { rate: 0.62 });
      $('#bankSave').onclick = () => {
        const k = cur.w.toLowerCase();
        if (S.hasWord(k)) { S.removeWord(k); toast('已移出生词本'); }
        else { S.addWord({ key: k, w: cur.w, ph: cur.ph, pos: cur.pos, cn: cur.cn, grade: cur.grade, ex: cur.ex, exCn: cur.exCn }); toast('已加入生词本'); }
        updateBadges(); renderBank();
      };
      $('#bankPrev').onclick = () => { bankIdx = bankIdx > 0 ? bankIdx - 1 : bankList.length - 1; renderBank(); safeSpeak(bankList[bankIdx].w); };
      $('#bankNext').onclick = () => { bankIdx = bankIdx < bankList.length - 1 ? bankIdx + 1 : 0; renderBank(); safeSpeak(bankList[bankIdx].w); };
    }
    $$('#bankFilters .filter').forEach(b => b.onclick = () => { bankFilter = b.dataset.bank; bankIdx = 0; bankRefocus = false; renderBank(); });
    const bs = $('#bankSearch');
    if (bs) {
      bs.oninput = () => { bankQuery = bs.value; bankIdx = 0; bankRefocus = true; renderBank(); };
      if (bankRefocus) { bs.focus(); bs.setSelectionRange(bs.value.length, bs.value.length); bankRefocus = false; }
    }
  }

  /* ---------- 事件绑定 ---------- */
  function bind() {
    $$('.tab').forEach(b => b.onclick = () => switchPage(b.dataset.page));
    $('#sheetBackdrop').onclick = closeSheet;

    const input = $('#inputText');
    function scheduleDetect(delay) {
      clearTimeout(debounceTimer);
      $('#statusText').textContent = '识别中…';
      debounceTimer = setTimeout(() => runRecognize(input.value), delay);
    }
    function syncAutoDetect() {
      const on = S.getSettings().autoDetect !== false;
      $('#btnRecognize').classList.toggle('hidden', on);
    }
    input.addEventListener('input', () => {
      if (S.getSettings().autoDetect !== false) scheduleDetect(380);
      else $('#statusText').textContent = '点「识别」按钮开始';
    });
    input.addEventListener('paste', () => {
      if (S.getSettings().autoDetect !== false) scheduleDetect(80);
    });
    $('#btnRecognize').onclick = () => runRecognize(input.value);
    syncAutoDetect();
    $('#btnPaste').onclick = async () => {
      try {
        if (navigator.clipboard && navigator.clipboard.readText) {
          const txt = await navigator.clipboard.readText();
          if (txt) { input.value = txt.trim(); runRecognize(input.value); return; }
        }
        throw new Error('no web clipboard');
      } catch (e) {
        /* APK 内走原生剪贴板插件 */
        try {
          const C = window.Capacitor;
          if (C && C.Plugins && C.Plugins.Clipboard) {
            const { value } = await C.Plugins.Clipboard.read();
            if (value) { input.value = String(value).trim(); runRecognize(input.value); return; }
          }
        } catch (e2) {}
        input.focus();
        toast(/Mobi|Android|iPhone/i.test(navigator.userAgent) ? '请长按输入框，点「粘贴」' : '已聚焦输入框，按 Ctrl+V 粘贴');
      }
    };
    /* 全局粘贴兜底：截图粘贴自动 OCR，文本粘贴自动识别（焦点任意位置均可） */
    document.addEventListener('paste', ev => {
      const items = ev.clipboardData && ev.clipboardData.items;
      if (items) {
        for (const it of items) {
          if (it.type && it.type.indexOf('image/') === 0) {
            const f = it.getAsFile();
            if (f) {
              ev.preventDefault();
              if (currentPage !== 'scan') switchPage('scan');
              input.value = '';
              toast('收到截图，正在识别文字…');
              runOcr(f);
              return;
            }
          }
        }
      }
      const ae = document.activeElement;
      const tag = ae ? ae.tagName : '';
      if (tag === 'TEXTAREA' || tag === 'INPUT') return; /* 输入框自身已有文本粘贴处理 */
      const txt = ev.clipboardData && ev.clipboardData.getData('text');
      if (!txt || !txt.trim()) return;
      ev.preventDefault();
      if (currentPage !== 'scan') switchPage('scan');
      input.value = txt.trim();
      if (S.getSettings().autoDetect !== false) runRecognize(txt.trim());
      else toast('已粘贴，点「识别」开始');
    });
    $('#btnClear').onclick = () => { input.value = ''; $('#resultArea').innerHTML = ''; $('#statusText').textContent = '等待粘贴'; currentResult = null; };
    $$('[data-demo]').forEach(b => b.onclick = () => { input.value = b.dataset.demo; runRecognize(input.value); });

    /* ---------- 拍照识别（本地 OCR，离线可用） ---------- */
    const photoInput = $('#photoInput');
    const albumInput = $('#albumInput');
    const imgPicker = $('#imgPicker');
    const showPicker = () => imgPicker.classList.remove('hidden');
    const hidePicker = () => imgPicker.classList.add('hidden');
    $('#pickCancel').onclick = hidePicker;
    imgPicker.addEventListener('click', e => { if (e.target === imgPicker) hidePicker(); });

    const isNative = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());

    async function nativeGetPhoto(source) {
      const Camera = window.Capacitor.Plugins && window.Capacitor.Plugins.Camera;
      if (!Camera) throw new Error('no-camera-plugin');
      const photo = await Camera.getPhoto({
        source: source,            /* CAMERA=拍照  PHOTOS=相册（不弹英文选择框） */
        resultType: 'DataUrl',
        quality: 72,
        width: 2000,
        saveToGallery: false
      });
      if (!photo || !photo.dataUrl) throw new Error('empty-photo');
      return await dataUrlToBlob(photo.dataUrl);
    }

    $('#pickCamera').onclick = async () => {
      hidePicker();
      if (isNative()) {
        try { runOcr(await nativeGetPhoto('CAMERA')); }
        catch (e) {
          toast('拍照失败：' + (e && e.message ? e.message : '未知错误'));
          try { const L = JSON.parse(localStorage.getItem('xci_errors_v1') || '[]'); L.push({ t: Date.now(), m: 'camera: ' + (e && e.message) }); localStorage.setItem('xci_errors_v1', JSON.stringify(L.slice(-30))); } catch (_) {}
        }
      } else {
        photoInput.click();
      }
    };
    $('#pickAlbum').onclick = async () => {
      hidePicker();
      if (isNative()) {
        try { runOcr(await nativeGetPhoto('PHOTOS')); }
        catch (e) {
          /* 原生相册失败时退回系统文件选择器 */
          try { albumInput.click(); } catch (_) {
            toast('相册打开失败：' + (e && e.message ? e.message : '未知错误'));
          }
        }
      } else {
        albumInput.click();
      }
    };
    $('#btnPhoto').onclick = () => showPicker();
    photoInput.onchange = () => {
      const f = photoInput.files && photoInput.files[0];
      photoInput.value = '';
      if (f) runOcr(f);
    };
    albumInput.onchange = () => {
      const f = albumInput.files && albumInput.files[0];
      albumInput.value = '';
      if (f) runOcr(f);
    };

    async function downscaleImage(file, maxSide) {
      const url = URL.createObjectURL(file);
      try {
        const img = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = url; });
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
        const blob = await new Promise(res => canvas.toBlob(res, 'image/png'));
        return blob || file;
      } catch (e) { return file; }
      finally { URL.revokeObjectURL(url); }
    }

    let ocrWorker = null;
    /* OCR 结果清洗：教材题号 ①②③ 常被引擎误读成 @ Ⓡ ! | 等乱码 */
    function cleanOcrText(raw) {
      let t = String(raw || '')
        .replace(/[ \t]+/g, ' ')
        .replace(/\r\n?/g, '\n')
        .replace(/\n{3,}/g, '\n\n');
      /* 带圈数字 ①-⑳ 转成 换行+普通数字，交给题号分句器 */
      t = t.replace(/[\u2460-\u2473]/g, m => '\n' + (m.charCodeAt(0) - 0x2460 + 1) + ' ');
      t = t.replace(/\u24EA/g, '\n0 ');
      /* 逐行去掉句首的乱码符号（不动字母和数字） */
      t = t.split('\n').map(line =>
        line.replace(/^\s*(?:[@®Ⓡ○●◦*#§$%^&×✓✗.,;:~"'`_\-–—=(\[{]+(?:\s+)?)+/, '').trim()
      ).join('\n');
      /* 引擎把大写 I 误读成 | ! l：竖线/叹号单独出现时代回 I */
      t = t.replace(/(^|[^\w'])\|(?=[\s.,!?]|$)/g, '$1I');
      t = t.replace(/(^|[^\w'])!(?=[\s.,!?]|$)/g, '$1I');
      /* 行首 "|can't" 这种紧贴写法 */
      t = t.replace(/^\|(?=[a-z])/gm, 'I ');
      t = t.trim();
      return t;
    }
    if (typeof window !== 'undefined') window.__cleanOcrText = cleanOcrText;

    async function runOcr(file) {
      if (currentPage !== 'scan') switchPage('scan');
      if (location.protocol === 'file:') {
        toast('本地文件方式打开无法用拍照识别，请用预览链接打开');
        return;
      }
      openCrop(file);
    }

    /* ---------- 拍照裁剪：先框选区域，再识别 ---------- */
    let cropFile = null;
    function openCrop(file) {
      cropFile = file;
      const img = $('#cropImg');
      $('#cropSel').classList.add('hidden');
      img.style.width = '';
      img.src = URL.createObjectURL(file);
      $('#cropOverlay').classList.remove('hidden');
    }
    function closeCrop() {
      const img = $('#cropImg');
      if (img.src && img.src.indexOf('blob:') === 0) { try { URL.revokeObjectURL(img.src); } catch (e) {} }
      img.removeAttribute('src');
      $('#cropOverlay').classList.add('hidden');
    }
    function bindCrop() {
      const wrap = $('#cropWrap'), img = $('#cropImg'), sel = $('#cropSel');
      let start = null, rectImg = null; /* 选框坐标：相对图片左上角（显示像素） */
      const measure = () => {
        const wr = wrap.getBoundingClientRect(), ir = img.getBoundingClientRect();
        return { ir, ox: ir.left - wr.left + wrap.scrollLeft, oy: ir.top - wr.top + wrap.scrollTop };
      };
      const clampPt = (e, m) => ({
        x: Math.min(Math.max(e.clientX - m.ir.left, 0), m.ir.width),
        y: Math.min(Math.max(e.clientY - m.ir.top, 0), m.ir.height)
      });
      const render = () => {
        const m = measure();
        sel.style.left = (rectImg.x + m.ox) + 'px';
        sel.style.top = (rectImg.y + m.oy) + 'px';
        sel.style.width = rectImg.w + 'px';
        sel.style.height = rectImg.h + 'px';
        sel.classList.remove('hidden');
      };
      wrap.addEventListener('pointerdown', e => {
        if (e.target.tagName === 'BUTTON') return;
        e.preventDefault();
        const p = clampPt(e, measure());
        start = p;
        rectImg = { x: p.x, y: p.y, w: 0, h: 0 };
        render();
        try { wrap.setPointerCapture(e.pointerId); } catch (err) {}
      });
      wrap.addEventListener('pointermove', e => {
        if (!start) return;
        const p = clampPt(e, measure());
        rectImg = { x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) };
        render();
      });
      const end = () => {
        if (!start) return;
        start = null;
        if (rectImg && (rectImg.w < 12 || rectImg.h < 12)) { sel.classList.add('hidden'); rectImg = null; }
      };
      wrap.addEventListener('pointerup', end);
      wrap.addEventListener('pointercancel', end);

      $('#cropCancel').onclick = () => { closeCrop(); $('#statusText').textContent = '等待粘贴'; };
      $('#cropAll').onclick = () => { const f = cropFile; closeCrop(); doOcr(f); };
      $('#cropOk').onclick = async () => {
        if (!rectImg || sel.classList.contains('hidden')) { toast('请先在图上拖出一个选框，或点「识别全图」'); return; }
        const ir = img.getBoundingClientRect();
        const scale = img.naturalWidth / ir.width;
        const sx = rectImg.x * scale, sy = rectImg.y * scale;
        const sw = Math.max(1, rectImg.w * scale), sh = Math.max(1, rectImg.h * scale);
        const c = document.createElement('canvas');
        c.width = Math.round(sw); c.height = Math.round(sh);
        c.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
        const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.92));
        closeCrop();
        doOcr(blob);
      };
    }
    bindCrop();

    async function doOcr(blob) {
      const st = $('#statusText');
      try {
        if (!window.Tesseract) { toast('识别引擎加载失败，请刷新页面重试'); return; }
        st.textContent = '首次加载引擎中…';
        if (!ocrWorker) {
          ocrWorker = await Tesseract.createWorker('eng', 1, {
            workerPath: 'ocr/worker.min.js',
            corePath: 'ocr',
            langPath: 'ocr-data',
            gzip: false,
            logger: m => {
              if (m.status === 'recognizing text') st.textContent = '识别中 ' + Math.round(m.progress * 100) + '%';
            }
          });
        }
        st.textContent = '处理图片…';
        const small = await downscaleImage(blob, 1600);
        const { data } = await ocrWorker.recognize(small);
        const text = cleanOcrText(data.text || '');
        if (!text) { toast('没认出文字，试试拍得更清楚一些'); st.textContent = '等待粘贴'; return; }
        input.value = text;
        runRecognize(text);
        /* 自动保存拍照记录（压缩图 + 识别文字） */
        blobToThumbUrl(small).then(img => S.addRecord({ type: 'photo', text, img })).catch(() => {});
        $('#ocrEditHint').classList.remove('hidden');
        st.textContent = '识别完成';
        toast('识别完成，有误可直接修改后重新解析');
      } catch (e) {
        console.error(e);
        toast('识别失败：' + ((e && e.message) || '未知错误'));
        st.textContent = '等待粘贴';
      }
    }

    /* 全局点击代理 */
    document.addEventListener('click', e => {
      const sp = e.target.closest('[data-speak]');
      if (sp) { speakWithHighlight(sp.dataset.speak, { rate: sp.dataset.slow ? 0.62 : undefined }); return; }
      const chip = e.target.closest('.w-chip[data-word], .unknown-chip[data-word]');
      if (chip) { openWordSheet(chip.dataset.word, chip.dataset.key); return; }
      const openW = e.target.closest('[data-open-word]');
      if (openW) { openWordSheet(openW.dataset.word, openW.dataset.openWord); return; }
      const delW = e.target.closest('[data-del-word]');
      if (delW) { S.removeWord(delW.dataset.delWord); updateBadges(); renderWords(); toast('已删除'); return; }
      const hist = e.target.closest('[data-history]');
      if (hist) { switchPage('scan'); runRecognize(hist.dataset.history, true); return; }
    });

    document.addEventListener('click', e => {
      if (!e.target.closest('#btnSaveNewWords')) return;
      if (!currentResult) return;
      const saved = S.getWords().map(w => w.key);
      let n = 0;
      currentResult.unique.forEach(u => {
        if (saved.includes(u.key)) return;
        const en = u.entry;
        if (S.addWord({ key: u.key, w: en ? en.w : u.raw, ph: en ? en.ph : '', pos: en ? en.pos : '', cn: en ? en.cn : '', grade: en ? en.grade : 7, ex: en ? en.ex : '', exCn: en ? en.exCn : '' })) n++;
      });
      toast(n ? `已收藏 ${n} 个新词` : '没有可收藏的新词');
      updateBadges(); renderResult(currentResult);
    });

    /* 生词本 */
    $('#wordSearch').addEventListener('input', renderWords);
    $$('#wordFilters .filter').forEach(b => b.onclick = () => {
      wordFilter = b.dataset.grade;
      $$('#wordFilters .filter').forEach(x => x.classList.toggle('active', x === b));
      renderWords();
    });
    $('#btnExport').onclick = () => {
      const blob = new Blob([S.exportData()], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = '小词盒-生词本.json'; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      toast('已导出备份文件');
    };
    $('#btnImport').onclick = () => $('#importFile').click();
    $('#importFile').onchange = e => {
      const f = e.target.files[0]; if (!f) return;
      const r = new FileReader();
      r.onload = () => { try { S.importData(r.result); updateBadges(); renderWords(); toast('导入成功'); } catch (err) { toast('文件格式不对'); } };
      r.readAsText(f);
      e.target.value = '';
    };

    /* 复习 */
    $$('#modeRow .filter').forEach(b => b.onclick = () => {
      reviewMode = b.dataset.mode;
      $$('#modeRow .filter').forEach(x => x.classList.toggle('active', x === b));
    });
    $('#btnStartReview').onclick = startQuiz;

    /* 我的 */
    /* 语速滑块：拖动即时保存，松手试听 */
    const rateSlider = $('#rateSlider');
    rateSlider.oninput = e => {
      const r = Number(e.target.value);
      $('#rateVal').textContent = r.toFixed(2);
      S.setSettings({ rate: r });
    };
    rateSlider.onchange = () => {
      Speech.stop();
      Speech.speak('Hello, I can speak slowly or fast.');
    };
    $('#btnRateTest').onclick = () => { Speech.stop(); Speech.speak('Hello, I can speak slowly or fast.'); };
    /* 发音人选择：换人即试听 */
    $('#voiceSel').onchange = e => {
      S.setSettings({ voiceName: e.target.value || '' });
      Speech.stop();
      setTimeout(() => Speech.speak('Hello, this is my voice. Nice to meet you.'), 60);
    };
    $('#btnVoiceTest').onclick = () => { Speech.stop(); Speech.speak('Hello, this is my voice. Nice to meet you.'); };
    $('#autoDetectSwitch').onchange = e => { S.setSettings({ autoDetect: e.target.checked }); syncAutoDetect(); toast(e.target.checked ? '已开启自动识别' : '已关闭自动识别'); };
    /* 在线功能开关（手动开启才联网） */
    $('#onlineTransSwitch').onchange = e => {
      S.setSettings({ onlineTranslate: e.target.checked });
      toast(e.target.checked ? '在线翻译已开启：下次识别起生效' : '在线翻译已关闭');
    };
    $('#onlineSpeakSwitch').onchange = e => {
      S.setSettings({ onlineSpeak: e.target.checked });
      toast(e.target.checked ? '在线发音已开启' : '在线发音已关闭');
      if (e.target.checked) { Speech.stop(); setTimeout(() => Speech.speak('Hello, this is my online voice.'), 80); }
    };
    $('#btnClearHistory').onclick = () => { if (confirm('确定清空识别历史吗？生词本不会被删除')) { S.clearHistory(); renderMe(); toast('已清空'); } };
    /* 问题自检：语音引擎/网络/最近报错一次看全，手机上点一下截图发回即可远程定位 */
    $('#btnDiag').onclick = async () => {
      const out = $('#diagOut');
      const lines = [];
      const add = (k, v) => lines.push('【' + k + '】' + (v == null || v === '' ? '无' : v));
      add('页面来源', location.origin || location.protocol);
      add('APP版本', APP_VER + '（设置页看到「版本 v1.0.25」字样 = 新代码已生效）');
      const ua = (navigator.userAgent.match(/Android [\d.]+|Chrome\/[\d.]+|AppleWebKit\/[\d.]+/) || []).join(' ');
      if (ua) add('系统内核', ua);
      const sp = window.Speech;
      if (sp && sp.diag) {
        const d = sp.diag();
        add('语音引擎', d.native ? 'APK原生插件' : (d.synth ? '浏览器' : '未检测到！'));
        add('本机发音人数', d.voices);
        add('语音最近错误', d.lastError);
        if (sp.supported()) { try { sp.speak('Test.'); add('试听', '已发出一句英语测试音，听到即正常'); } catch (e) { add('试听', '失败：' + ((e && e.message) || e)); } }
      } else add('语音引擎', 'Speech 模块未加载（脚本加载失败）');
      add('网络状态', navigator.onLine ? '在线' : '离线');
      if (navigator.onLine) {
        try {
          const t0 = Date.now();
          const r = await fetch('https://api.mymemory.translated.net/get?de=xiaocihe@app.com&q=hello&langpair=en|zh-CN');
          const j = await r.json();
          add('在线翻译接口', (r.ok && j.responseData && j.responseData.translatedText) ? '正常 (' + (Date.now() - t0) + 'ms)' : '异常 ' + r.status);
        } catch (e) { add('在线翻译接口', '连不上：' + ((e && e.message) || e)); }
      }
      let errs = [];
      try { errs = JSON.parse(localStorage.getItem(ERRLOG) || '[]'); } catch (e) {}
      if (errs.length) add('最近页面报错', '\n' + errs.slice(0, 5).map(x => '· [' + new Date(x.at).toLocaleTimeString() + '] ' + x.where + '：' + x.msg).join('\n'));
      else add('最近页面报错', '无');
      add('数据', (window.DICT_SIZE || 0) + ' 词 / 记录 ' + S.getRecords().length + ' 条 / 生词 ' + S.getWords().length + ' 个');
      out.innerHTML = lines.map(l => esc(l).replace(/\n/g, '<br>')).join('<br>');
      out.hidden = false;
      toast('自检完成');
    };
    /* 发音探针：绕过上层逻辑，直接探测原生 TTS 插件，当场报出真实原因 */
    $('#btnProbe').onclick = async () => {
      const out = $('#diagOut');
      const sp = window.Speech;
      const lines = [];
      let needInstall = false;
      if (!sp || !sp.probe) {
        lines.push('【错误】Speech 模块未加载（脚本加载失败）');
      } else {
        const p = await sp.probe();
        lines.push('【原生TTS插件】' + (p.plugin ? '存在' : '不存在（会退到网页通道，WebView 里网页通道是哑的）'));
        lines.push('【网页语音】' + (p.synth ? '有' : '无') + ' / 网页发音人 ' + p.webVoices + ' 个');
        lines.push('【引擎发音人】' + (p.nativeVoices.length ? '\n' + p.nativeVoices.slice(0, 8).map(v => '· ' + v).join('\n') : '0 个'));
        if (p.engineError) lines.push('【引擎问题】' + p.engineError);
        lines.push('【试发音】' + (p.speakTest || '未执行（无原生插件）'));
        needInstall = p.plugin && !p.nativeVoices.length;
      }
      out.innerHTML = lines.map(l => esc(l).replace(/\n/g, '<br>')).join('<br>');
      out.hidden = false;
      toast('探针完成');
      if (needInstall) {
        const btn = document.createElement('button');
        btn.className = 'btn btn-primary';
        btn.style.cssText = 'width:100%;margin-top:10px';
        btn.textContent = '⚙ 去安装/启用语音引擎';
        btn.onclick = () => { if (!window.Speech.openInstall()) toast('当前环境不支持跳转，请到手机 设置→系统→语音输入与朗读(TTS) 检查'); };
        out.appendChild(btn);
      }
    };
    bindRecords(b => runOcr(b));

    /* 离线状态 */
    function updateOnline() { $('#offlineBadge').textContent = navigator.onLine ? '离线可用' : '离线中 · 正常使用'; }
    window.addEventListener('online', updateOnline);
    window.addEventListener('offline', updateOnline);
    updateOnline();
  }

  /* ---------- 启动 ---------- */
  function init() {
    /* file:// 本地文件预览模式：功能受限（语音/存储/联网被浏览器限制），提示用完整地址打开 */
    if (location.protocol === 'file:') {
      try {
        const b = document.createElement('div');
        b.style.cssText = 'position:fixed;left:12px;right:12px;bottom:70px;z-index:999;background:#fff7e0;color:#8a6d1b;padding:10px 14px;border-radius:12px;font-size:13px;line-height:1.5;box-shadow:0 4px 14px rgba(0,0,0,.18)';
        b.textContent = '当前是文件预览模式，发音/保存/联网等功能会被浏览器限制。请在浏览器地址栏打开 http://127.0.0.1:8765/index.html 体验完整功能（电脑测试）。';
        document.body.appendChild(b);
      } catch (e) {}
    }
    /* APK 原生环境：清掉历史版本注册的 Service Worker 与旧缓存。
       WebView 的存储跨 APK 更新保留，老 SW 会一直用旧代码拦截新版本，
       导致「按键失灵/不发音/更新无效」，必须在启动时彻底清除 */
    if (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) {
      try {
        const purge = (async () => {
          let removed = false;
          if (navigator.serviceWorker) {
            const rs = await navigator.serviceWorker.getRegistrations();
            for (const r of rs) { try { await r.unregister(); removed = true; } catch (e) {} }
          }
          if (window.caches) {
            const ks = await caches.keys();
            for (const k of ks) { try { await caches.delete(k); removed = true; } catch (e) {} }
          }
          return removed;
        })();
        purge.then(removed => {
          if (removed && !localStorage.getItem('xci_sw_purged_v22')) {
            localStorage.setItem('xci_sw_purged_v22', String(Date.now()));
            location.reload();
          }
        }).catch(() => {});
      } catch (e) {}
    }
    try { bind(); } catch (e) { logErr('启动bind', e); toast('初始化出错：' + ((e && e.message) || e)); }
    try { updateBadges(); } catch (e) { logErr('启动badges', e); }
    try { renderMe(); } catch (e) { logErr('启动renderMe', e); }
    /* 本应用已停用 Service Worker：不再注册，只在页面受 SW 控制时让它退场。
       sw.js 已替换为「自毁桩」（激活即删缓存并自我注销），
       这里再把非自毁桩的旧 SW 主动注销，双保险。 */
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.getController().then(ctrl => {
          if (ctrl && ctrl.scriptURL.indexOf('sw.js') !== -1) {
            /* 当前页面受旧 SW 控制：注册自毁桩触发清理，controllerchange 后刷新 */
            let swRefreshing = false;
            navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
            navigator.serviceWorker.addEventListener('controllerchange', () => {
              if (swRefreshing) return;
              swRefreshing = true;
              location.reload();
            });
          }
        }).catch(() => {});
        navigator.serviceWorker.getRegistrations().then(rs => {
          rs.forEach(r => { if (r.active && r.active.scriptURL.indexOf('sw.js') !== -1) r.update().catch(() => {}); });
        }).catch(() => {});
      });
    }
  }
  init();
})();
