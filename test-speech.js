/* 语音模块冒烟测试：原生TTS路由 / 语速钳制 / 失败重试 / stop / 发音人列表 / 探针 / 网页回退 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const root = __dirname;
const src = fs.readFileSync(path.join(root, 'js/speech.js'), 'utf8');
let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log('  PASS', name); }
  else { fail++; console.log('  FAIL', name, extra == null ? '' : JSON.stringify(extra)); }
};

/* 构造一个带 mocks 的 DOM 并加载 speech.js，返回语音模块与间谍 */
function makeDom({ native = false, tts = null, webVoices = [] } = {}) {
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/', runScripts: 'outside-only' });
  const w = dom.window;
  /* 网页语音 mock */
  let webSpeakCalls = [];
  w.SpeechSynthesisUtterance = class {
    constructor(text) { this.text = text; webSpeakCalls.push(this); }
  };
  w.speechSynthesis = {
    getVoices: () => webVoices,
    onvoiceschanged: undefined,
    speaking: false,
    pending: false,
    speak: () => {},
    cancel: () => {},
  };
  /* 原生插件 mock */
  const plugin = tts || {
    _speakCalls: [], _stopCalls: 0,
    speak(o) { this._speakCalls.push(o); return Promise.resolve(); },
    stop() { this._stopCalls++; return Promise.resolve(); },
    getVoices() { return Promise.resolve({ voices: [{ id: 1, name: 'en-us-x-ief-network', lang: 'en-US' }, { id: 2, name: 'engine-default', lang: 'cmn-CN' }] }); },
  };
  if (native) {
    w.Capacitor = {
      isNativePlatform: () => true,
      Plugins: { TextToSpeech: plugin },
    };
  }
  w.Store = { getSettings: () => ({ rate: 0.9, voiceName: '' }) };
  w.eval(src);
  return { w, plugin, webSpeakCalls, Speech: w.Speech };
}

(async () => {
  console.log('== 原生 TTS 路由 ==');
  {
    const { plugin, Speech } = makeDom({ native: true });
    check('supported=true', Speech.supported() === true);
    const r = Speech.speak('Hello world');
    check('speak 走原生（返回 true）', r === true);
    await new Promise(r2 => setTimeout(r2, 20));
    check('原生 speak 被调用 1 次', plugin._speakCalls.length === 1, plugin._speakCalls.length);
    const o = plugin._speakCalls[0];
    check('文本正确', o.text === 'Hello world');
    check('lang=en-US', o.lang === 'en-US');
    check('语速=设置值 0.9', o.rate === 0.9);
    Speech.stop();
    check('stop 转发到原生 stop', plugin._stopCalls === 1);
  }

  console.log('== 语速钳制 0.5~1.5 ==');
  {
    const low = makeDom({ native: true });
    low.w.Store = { getSettings: () => ({ rate: 0.3, voiceName: '' }) };
    low.Speech.speak('slow');
    await new Promise(r => setTimeout(r, 20));
    check('过慢语速钳到 0.5', low.plugin._speakCalls[0].rate === 0.5, low.plugin._speakCalls[0].rate);

    const high = makeDom({ native: true });
    high.w.Store = { getSettings: () => ({ rate: 2.2, voiceName: '' }) };
    high.Speech.speak('fast');
    await new Promise(r => setTimeout(r, 20));
    check('过快语速钳到 1.5', high.plugin._speakCalls[0].rate === 1.5, high.plugin._speakCalls[0].rate);
  }

  console.log('== 指定发音人失败 → 自动重试默认发音人 ==');
  {
    let calls = 0;
    const flaky = {
      _calls: [],
      speak(o) { calls++; this._calls.push(o); if (calls === 1) return Promise.reject(new Error('voice not found')); return Promise.resolve(); },
      stop() { return Promise.resolve(); },
      getVoices() { return Promise.resolve({ voices: [{ id: 1, name: 'en-US-natural', lang: 'en-US' }] }); },
    };
    const { Speech } = makeDom({ native: true, tts: flaky });
    Speech.speak('retry me', { voiceName: 'bad-voice' });
    await new Promise(r => setTimeout(r, 30));
    check('失败后重试了第二次', flaky._calls.length === 2, flaky._calls.length);
    check('重试时不再带指定发音人', !('voice' in flaky._calls[1]), flaky._calls[1]);
  }

  console.log('== 发音人列表（listAllVoices）==');
  {
    const { Speech } = makeDom({ native: true });
    const list = await Speech.listAllVoices();
    check('只保留英文发音人', list.length === 1, list);
    check('发音人为 en-us-x-ief-network', list[0] && list[0].name === 'en-us-x-ief-network');

    /* 引擎没有任何英文发音人 → 全部列出 */
    const allCn = {
      speak() { return Promise.resolve(); }, stop() { return Promise.resolve(); },
      getVoices() { return Promise.resolve({ voices: [{ id: 2, name: '讯飞语音', lang: 'cmn-CN' }] }); },
    };
    const { Speech: S2 } = makeDom({ native: true, tts: allCn });
    const list2 = await S2.listAllVoices();
    check('无英文时列出全部发音人', list2.length === 1 && list2[0].name === '讯飞语音', list2);
  }

  console.log('== 发音探针 probe ==');
  {
    const { Speech } = makeDom({ native: true });
    const p = await Speech.probe();
    check('探针：插件存在', p.plugin === true);
    check('探针：列出引擎原始发音人（全部）', p.nativeVoices.length === 2 && p.nativeVoices[0] === 'en-us-x-ief-network(en-US)', p.nativeVoices);
    check('探针：试发音成功', p.speakTest.indexOf('成功') !== -1, p.speakTest);
    check('探针：无引擎问题', p.engineError === '');

    const empty = {
      speak() { return Promise.reject(new Error('Not implemented')); }, stop() { return Promise.resolve(); },
      getVoices() { return Promise.resolve({ voices: [] }); },
    };
    const { Speech: S2 } = makeDom({ native: true, tts: empty });
    const p2 = await S2.probe();
    check('探针：0 发音人报引擎问题', p2.engineError.indexOf('0 个发音人') !== -1, p2.engineError);
    check('探针：试发音失败被捕获', p2.speakTest.indexOf('失败') !== -1, p2.speakTest);
  }

  console.log('== 网页回退（无 Capacitor）==');
  {
    const { Speech, webSpeakCalls } = makeDom({ native: false, webVoices: [{ name: 'Google US English', lang: 'en-US' }] });
    check('supported=true（走网页）', Speech.supported() === true);
    Speech.speak('web test');
    check('网页 utterance 已创建', webSpeakCalls.length === 1, webSpeakCalls.length);
    check('utterance 文本正确', webSpeakCalls[0].text === 'web test');
    check('网页通道语速 0.9', webSpeakCalls[0].rate === 0.9, webSpeakCalls[0].rate);
    const list = Speech.listEnglishVoices();
    check('网页发音人列表 1 个', list.length === 1 && list[0].name === 'Google US English', list);
  }

  console.log('结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('测试脚本崩溃:', e); process.exit(2); });
