'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../assets/js/ai.js'), 'utf8');
const storageKey = 'flowsketch-ai-settings-v1';

function element() {
  const listeners = new Map();
  const classes = new Set();
  let value = '';
  return {
    get value() { return value; }, set value(next) { value = String(next); },
    textContent: '', checked: false, disabled: false, hidden: false, open: true,
    children: [],
    classList: {
      add(name) { classes.add(name); }, remove(name) { classes.delete(name); },
      toggle(name, state) { if (state) classes.add(name); else classes.delete(name); }, contains(name) { return classes.has(name); },
    },
    addEventListener(type, handler) { listeners.set(type, handler); },
    emit(type, event = {}) { return listeners.get(type)?.({ preventDefault() {}, ...event }); },
    append(...nodes) { this.children.push(...nodes); },
    insertBefore(node, ref) { const index = this.children.indexOf(ref); this.children.splice(index < 0 ? this.children.length : index, 0, node); },
    replaceChildren(...nodes) { this.children = nodes; },
    get lastElementChild() { return this.children.at(-1); },
    querySelectorAll() { return []; },
    setAttribute() {}, focus() {},
  };
}

// Each user turn carries the canvas context ahead of the user's own words.
const transmittedImages = messages => messages.flatMap(m=>Array.isArray(m.content)?m.content.filter(p=>p.type==='image_url').map(p=>p.image_url.url):[]);
const stripContext = content => typeof content === 'string' ? content.replace(/^canvas-context\n\n用户消息：\n/, '') : content;

function harness(saved, complete = async () => ({ content: '完成' }), apply = () => ({}), dimensions = [100,100], options = {}) {
  const nodes = new Map();
  const get = id => { if (!nodes.has(id)) nodes.set(id, element()); return nodes.get(id); };
  const stored = new Map([...(saved === undefined ? [] : [[storageKey, JSON.stringify(saved)]]), ...(options.storage || [])]);
  const timers = [], cleared = [], calls = [], intervals = [], clearedIntervals = [], instructions = [], applications = [], captures = [], dialogs = [];
  let now = 0, endPreviews = 0; const documentListeners = new Map(), drawn = [], previews = [];
  const document = {
    getElementById: get, createElement: tag => tag === 'canvas' ? {
      getContext: () => ({ fillRect() {}, drawImage() {}, fillText(text) { drawn.push(text); } }), toDataURL: () => 'data:image/jpeg;base64,test',
    } : element(),
    createTextNode: text => ({ textContent: text }), querySelector: () => element(), querySelectorAll: () => [], addEventListener(type, handler) { documentListeners.set(type, handler); },
  };
  const context = {
    document, AbortController, DOMException, Date: {now: () => now},
    FileReader: class { readAsDataURL() { this.result = 'data:image/png;base64,test'; this.onload(); } },
    Image: class { naturalWidth = dimensions[0]; naturalHeight = dimensions[1]; set src(value) { this.imageSrc=value;this.onload(); } get src(){return this.imageSrc;} },
    localStorage: {
      getItem: key => stored.get(key) ?? null,
      setItem: (key, value) => stored.set(key, value), removeItem: key => stored.delete(key),
    },
    setTimeout: (callback, delay) => { const timer = { callback, delay }; timers.push(timer); return timer; },
    clearTimeout: timer => cleared.push(timer),
    setInterval: (callback, delay) => {const interval={callback,delay};intervals.push(interval);return interval;},
    clearInterval: interval => clearedIntervals.push(interval),
    window: {
      ...(options.models !== undefined ? { FlowSketchNormalModels: options.models } : {}),
      FlowSketchEditor: { showDialog: (...args) => { dialogs.push({ args, closed: false }); }, closeDialog: () => { const open = dialogs.findLast(d => !d.closed); if (open) open.closed = true; }, preview: (...args) => { previews.push(args); return options.preview ? options.preview(...args) : true; }, endPreview: () => { endPreviews++; }, openRelayHelp: () => options.openRelayHelp?.(), readonly: false, assertEditable() {}, fingerprint: () => options.fingerprint?.()??'same', snapshot: () => options.snapshot?.()??({}), apply: (...args) => {applications.push(args);return apply(...args);}, capture: (...args) => {captures.push(args);return options.capture?options.capture(...args):Promise.reject(Error('capture unavailable'));}, fit() {} },
      FlowSketchAIEngine: { describe: snapshot => snapshot },
      FlowSketchAIStream: require('../assets/js/ai-stream.js'),
      FlowSketchAIMarkdown: require('../assets/js/ai-markdown.js'),
      FlowSketchAIPrompts: { tool: () => ({}), tools: vision => [{function:{name:'edit_canvas'}},...(vision?[{function:{name:'view_canvas'}},{function:{name:'view_reference'}}]:[])], system: () => 'instructions', context: (snapshot, references, capabilities) => {instructions.push([snapshot, undefined, references, capabilities]);return 'canvas-context';} },
      FlowSketchAIPreview: {bind:(img,opts)=>{img.previewOptions=opts;},crop:(img,region)=>options.crop?options.crop(img,region):({url:'data:image/png;base64,crop',width:20,height:10,sourceWidth:img.naturalWidth,sourceHeight:img.naturalHeight,region:region||{x:0,y:0,w:img.naturalWidth,h:img.naturalHeight}})},
      FlowSketchAIClient: { endpoint() {}, relayEndpoint() {}, checkRelay: (...args) => options.checkRelay?.(...args)??Promise.resolve(true), checkDirect: (...args) => options.checkDirect ? options.checkDirect(...args) : Promise.resolve({ ok: true, status: 200 }), complete: options => { calls.push(options); return complete(options); } },
    },
  };
  vm.runInNewContext(source, context, { filename: 'assets/js/ai.js' });
  return {
    get, stored, drawn, previews, dialogs, get endPreviews() { return endPreviews; }, timers, cleared, calls, intervals, clearedIntervals, instructions, applications, captures,
    tick: seconds => {now=seconds*1000;intervals.forEach(item=>item.callback());},
    documentEvent: type => documentListeners.get(type)?.(),
    send: (text = '画图') => { get('aiPrompt').value = text; return get('aiForm').emit('submit'); },
    input: value => { get('aiTimeout').value = value; get('aiTimeout').emit('input'); },
    contextSize: (tokens, percent) => { get('aiContextTokens').value = tokens; if (percent !== undefined) get('aiCompressPercent').value = percent; get('aiContextTokens').emit('input'); },
    addImage: async () => {
      get('aiImageInput').onchange({ target: { files: [{ type: 'image/png', size: 1, name: 'reference.png' }] } });
      await new Promise(resolve => setImmediate(resolve));
    },
    notices: () => get('aiMessages').children.map(node => node.children.find(child=>child.className==='ai-message-body')?.textContent ?? '').join('\n'),
  };
}

const configured = { apiUrl: 'https://example.test/v1', model: 'test', vision: false, mode: 'json' };

test('new settings default to 600 seconds, image input, streaming and tool calls', () => {
  const h = harness();
  assert.equal(h.get('aiTimeout').value, '600');
  assert.equal(h.get('aiVision').checked, true);
  assert.equal(h.get('aiStream').checked, true);
  assert.equal(h.get('aiMode').value, 'tools');
});

test('legacy settings keep explicit choices and fill missing fields with the new defaults', () => {
  const h = harness({ ...configured, stream: false, mode: 'json', vision: false, timeoutSeconds: 180 });
  assert.equal(h.get('aiTimeout').value, '180');
  assert.equal(h.get('aiModel').value, 'test');
  assert.equal(h.get('aiStream').checked, false);
  assert.equal(h.get('aiVision').checked, false);
  assert.equal(h.get('aiMode').value, 'json');
  const sparse = harness({ apiUrl: configured.apiUrl, model: configured.model, mode: 'unknown' });
  assert.equal(sparse.get('aiTimeout').value, '600');
  assert.equal(sparse.get('aiVision').checked, true);
  assert.equal(sparse.get('aiStream').checked, true);
  assert.equal(sparse.get('aiMode').value, 'tools');
});

test('invalid historical values fall back to the default; valid boundaries survive reload', () => {
  for (const timeoutSeconds of [null, '', '60', 0, 9, 3601, 10.5]) {
    assert.equal(harness({ ...configured, timeoutSeconds }).get('aiTimeout').value, '600');
  }
  for (const timeoutSeconds of [10, 60, 3600]) {
    assert.equal(harness({ ...configured, timeoutSeconds }).get('aiTimeout').value, String(timeoutSeconds));
  }
});

test('valid input persists, save closes settings, and clear restores the default', () => {
  const h = harness(configured);
  h.input('45');
  assert.equal(JSON.parse(h.stored.get(storageKey)).timeoutSeconds, 45);
  h.get('aiSave').onclick();
  assert.equal(h.get('aiSettings').open, false);
  h.get('aiForget').onclick();
  assert.equal(h.get('aiTimeout').value, '600');
  assert.equal(h.get('aiVision').checked, true);
  assert.equal(h.get('aiMode').value, 'tools');
  assert.equal(h.stored.has(storageKey), false);
});

test('invalid edited input is rejected by both save and send without persisting or requesting', async () => {
  for (const invalid of ['', ' ', '0', '9', '3601', '15.2', 'NaN', 'Infinity']) {
    const h = harness({ ...configured, timeoutSeconds: 60 });
    h.get('aiSettings').open = true;
    h.input(invalid);
    h.get('aiSave').onclick();
    assert.equal(h.get('aiSettings').open, true);
    assert.match(h.get('aiSettingsStatus').textContent, /10–3600 秒之间的整数/);
    await h.send();
    assert.equal(h.calls.length, 0);
    assert.equal(h.timers.length, 0);
    assert.equal(JSON.parse(h.stored.get(storageKey)).timeoutSeconds, 60);
    assert.equal(h.get('aiPrompt').value, '画图');
  }
});

test('configured total deadline aborts the request and reports its seconds', async () => {
  const h = harness({ ...configured, timeoutSeconds: 27 }, ({ signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
  }));
  const pending = h.send();
  assert.equal(h.timers[0].delay, 27000);
  assert.equal(h.get('aiTimeout').disabled, true);
  assert.equal(h.get('aiContextTokens').disabled, true);
  assert.equal(h.get('aiCompressPercent').disabled, true);
  h.timers[0].callback();
  await pending;
  assert.equal(h.calls[0].signal.aborted, true);
  assert.match(h.notices(), /请求超过 27 秒，已停止/);
  assert.deepEqual(h.cleared, [h.timers[0]]);
  assert.equal(h.get('aiTimeout').disabled, false);
});

test('all tool rounds share one deadline and the settings snapshot of this send', async () => {
  let release;
  const firstReply = new Promise(resolve => { release = resolve; });
  let round = 0;
  const h = harness({ ...configured, mode: 'tools', timeoutSeconds: 42 }, () => ++round === 1 ? firstReply : Promise.resolve({ content: '完成' }));
  const pending = h.send();
  assert.equal(h.get('aiTimeout').disabled, true);
  // Programmatic changes can still dispatch input while a native input is disabled.
  h.input('90');
  h.contextSize('5000', '50');
  h.get('aiMode').value = 'json';
  h.get('aiMode').emit('input');
  release({ content: '', tool_calls: [{ id: 'edit-1', function: { name: 'edit_canvas', arguments: '{"operations":[]}' } }] });
  await pending;
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[0].config, h.calls[1].config);
  assert.equal(h.calls[1].config.timeoutSeconds, 42);
  assert.equal(h.calls[1].config.mode, 'tools');
  assert.equal(h.calls[1].config.contextTokens, 128000);
  assert.equal(h.calls[1].config.compressPercent, 80);
  assert.equal(h.timers.length, 1);
  assert.equal(h.timers[0].delay, 42000);
  assert.deepEqual(h.cleared, [h.timers[0]]);
  assert.equal(h.get('aiTimeout').disabled, false);
  assert.equal(h.get('aiContextTokens').disabled, false);
});

test('context size and compression percent default to 128000 and 80; only valid saved integers survive', () => {
  for (const h of [harness(), harness(configured), harness({ ...configured, historyTurns: 5 })]) {
    assert.equal(h.get('aiContextTokens').value, '128000');
    assert.equal(h.get('aiCompressPercent').value, '80');
  }
  for (const contextTokens of [null, '', '128000', 0, 1999, 10000001, 2.5]) assert.equal(harness({ ...configured, contextTokens }).get('aiContextTokens').value, '128000');
  for (const compressPercent of [null, '80', 9, 96, 50.5]) assert.equal(harness({ ...configured, contextTokens: 64000, compressPercent }).get('aiCompressPercent').value, '80');
  for (const contextTokens of [2000, 200000, 10000000]) assert.equal(harness({ ...configured, contextTokens }).get('aiContextTokens').value, String(contextTokens));
  for (const compressPercent of [10, 90, 95]) assert.equal(harness({ ...configured, contextTokens: 64000, compressPercent }).get('aiCompressPercent').value, String(compressPercent));
});

test('context settings persist without the retired turn limit; invalid input prevents save and send', async () => {
  const h = harness({ ...configured, historyTurns: 24 });
  h.contextSize('200000', '90');
  h.get('aiSave').onclick();
  const saved = JSON.parse(h.stored.get(storageKey));
  assert.equal(saved.contextTokens, 200000);assert.equal(saved.compressPercent, 90);assert.equal('historyTurns' in saved, false);
  for (const [tokens, percent, message] of [['', '90', /2000–10000000/], ['1999', '90', /2000–10000000/], ['10000001', '90', /2000–10000000/], ['5000.5', '90', /2000–10000000/], ['200000', '9', /10–95/], ['200000', '96', /10–95/], ['200000', '', /10–95/], ['200000', 'NaN', /10–95/]]) {
    h.get('aiSettings').open = true;
    h.contextSize(tokens, percent);
    h.get('aiSave').onclick();
    assert.equal(h.get('aiSettings').open, true);
    assert.match(h.get('aiSettingsStatus').textContent, message);
    await h.send();
    assert.equal(h.calls.length, 0);
    assert.equal(JSON.parse(h.stored.get(storageKey)).contextTokens, 200000);
  }
  h.get('aiForget').onclick();
  assert.equal(h.get('aiContextTokens').value, '128000');
  assert.equal(h.get('aiCompressPercent').value, '80');
  assert.equal(h.stored.has(storageKey), false);
});

const noticeKey = 'flowsketch-ai-compression-notice-v1';
test('returning users are told the turn limit became compression and guided to the new fields', () => {
  const fresh = harness();
  assert.equal(fresh.get('aiUpgradeNotice').hidden, true);assert.equal(fresh.stored.has(noticeKey), false);
  assert.equal(harness({ ...configured, contextTokens: 64000 }).get('aiUpgradeNotice').hidden, true);
  const h = harness({ ...configured, historyTurns: 24 });
  assert.equal(h.get('aiUpgradeNotice').hidden, false);
  assert.equal(h.get('aiBtn').classList.contains('ai-notice'), true);
  assert.equal(h.get('aiContextGroup').classList.contains('ai-attention'), true);
  assert.match(h.get('aiBtn').title, /上下文大小和压缩触发百分比/);
  assert.equal(h.get('aiSettings').open, true);
  assert.equal(h.stored.get(noticeKey), 'pending');
  assert.match(h.get('aiUpgradeDismiss').textContent, /128k · 80%/);
  h.get('aiUpgradeFill').onclick();
  assert.equal(h.get('aiSettings').open, true);assert.match(h.get('aiSettingsStatus').textContent, /保存并收起/);
  assert.equal(h.get('aiUpgradeNotice').hidden, false);
  // Editing another field rewrites the settings, but the reminder survives a reload until acknowledged.
  h.get('aiModel').value = 'other';h.get('aiModel').emit('input');
  const reloaded = harness(undefined, undefined, undefined, undefined, { storage: [[storageKey, h.stored.get(storageKey)], [noticeKey, 'pending']] });
  assert.equal(reloaded.get('aiUpgradeNotice').hidden, false);
  h.contextSize('400000', '85');h.get('aiSave').onclick();
  assert.equal(h.get('aiUpgradeNotice').hidden, true);assert.equal(h.get('aiBtn').classList.contains('ai-notice'), false);
  assert.equal(h.stored.get(noticeKey), 'done');
  assert.equal(harness(undefined, undefined, undefined, undefined, { storage: [[storageKey, JSON.stringify({ ...configured, historyTurns: 24 })], [noticeKey, 'done']] }).get('aiUpgradeNotice').hidden, true);
});

test('keeping the current context values acknowledges the reminder; clearing settings removes it', () => {
  const h = harness({ ...configured, historyTurns: 24 });
  h.get('aiUpgradeDismiss').onclick();
  assert.equal(h.get('aiUpgradeNotice').hidden, true);assert.equal(h.stored.get(noticeKey), 'done');
  assert.equal(JSON.parse(h.stored.get(storageKey)).contextTokens, 128000);
  assert.match(h.get('aiSettingsStatus').textContent, /128000 tokens.*80%/);
  const invalid = harness({ ...configured, historyTurns: 24 });
  invalid.contextSize('100');invalid.get('aiUpgradeDismiss').onclick();
  assert.equal(invalid.get('aiUpgradeNotice').hidden, false);assert.match(invalid.get('aiSettingsStatus').textContent, /2000–10000000/);
  const forget = harness({ ...configured, historyTurns: 24 });
  forget.get('aiForget').onclick();
  assert.equal(forget.get('aiUpgradeNotice').hidden, true);assert.equal(forget.stored.has(noticeKey), false);
});

const userTexts = call => Array.from(call.messages).filter(message => message.role === 'user').map(message => stripContext(message.content));

test('history is append-only: system prompt and every earlier request stay a byte-identical prefix', async () => {
  const sent = [];
  const h = harness({ ...configured, mode: 'tools' }, async options => { sent.push(JSON.stringify(options.messages)); return sent.length === 2 ? { content: '', tool_calls: [{ id: 'edit-1', function: { name: 'edit_canvas', arguments: '{"operations":[]}' } }] } : { content: '完成' + sent.length }; });
  for (let n = 1; n <= 30; n++) await h.send(`turn-${n}`);
  assert.deepEqual(userTexts(h.calls.at(-1)), Array.from({ length: 30 }, (_, i) => `turn-${i + 1}`));
  for (let i = 1; i < sent.length; i++) assert.ok(sent[i].startsWith(sent[i - 1].slice(0, -1)), `request ${i} must extend request ${i - 1}`);
  assert.ok(h.calls.every(call => call.messages[0].content === 'instructions'));
  assert.equal(h.instructions.length, 30, 'canvas context is built once per user turn');
  assert.match(h.calls[0].messages[1].content, /^canvas-context\n\n用户消息：\nturn-1$/);
});

test('the prompt cache key is stable for a shared prefix: across conversations, per mode and image setting', async () => {
  const h = harness(configured);
  await h.send('a');await h.send('b');
  assert.equal(h.calls[0].cacheKey, 'flowsketch-v1-chat-json-text');assert.equal(h.calls[1].cacheKey, h.calls[0].cacheKey);
  h.get('aiClear').onclick();await h.send('c');
  assert.equal(h.calls[2].cacheKey, h.calls[0].cacheKey);
  h.get('aiMode').value = 'tools';h.get('aiMode').emit('input');await h.send('d');
  assert.equal(h.calls[3].cacheKey, 'flowsketch-v1-chat-tools-text');
  h.get('aiProtocol').value = 'responses';h.get('aiProtocol').emit('input');await h.send('e');
  assert.equal(h.calls[4].cacheKey, 'flowsketch-v1-responses-tools-text', 'another protocol is another prefix');
});
const compactions = h => h.calls.filter(call => call.toolChoice === 'none');
test('reaching the threshold continues the cached conversation for a handoff summary, then replaces earlier turns', async () => {
  const h = harness({ ...configured, mode: 'tools', contextTokens: 20000, compressPercent: 50 }, async options => options.toolChoice === 'none' ? { content: '## 目标\n- 画三步流程' } : { content: '完成' });
  const big = n => `turn-${n} ` + 'x'.repeat(16000);
  await h.send(big(1));await h.send(big(2));
  assert.equal(compactions(h).length, 0);
  await h.send(big(3));
  const [summary] = compactions(h);
  assert.ok(summary, 'a handoff request is made');
  const before = h.calls[1].messages;
  assert.equal(JSON.stringify(summary.messages.slice(0, before.length)), JSON.stringify(before), 'the summary request reuses the cached prefix');
  assert.match(summary.messages.at(-1).content, /交接摘要/);assert.equal(summary.messages.at(-1).role, 'user');
  assert.deepEqual(summary.tools, h.calls[0].tools);
  assert.equal(summary.cacheKey, h.calls[0].cacheKey);
  const main = h.calls.at(-1);
  assert.equal(main.messages[0].content, 'instructions');
  assert.match(main.messages[1].content, /^（系统交接）[\s\S]*## 交接摘要\n## 目标\n- 画三步流程$/);
  assert.deepEqual(userTexts(main).slice(1), [big(3)]);
  assert.match(h.notices(), /已将较早的 2 轮对话压缩为交接摘要/);
  assert.match(h.get('aiContextUsage').title, /已压缩 2 轮/);
  // The bridge itself is the start of a new append-only prefix.
  await h.send('turn-4');
  assert.equal(JSON.stringify(h.calls.at(-1).messages.slice(0, main.messages.length + 1)), JSON.stringify([...main.messages, { content: '完成' }]));
});

test('recent user requests are kept verbatim in the bridge within a bounded budget', async () => {
  const h = harness({ ...configured, contextTokens: 40000, compressPercent: 50 }, async options => options.toolChoice === 'none' || options.messages.at(-1).content?.includes?.('请暂停当前任务') ? { content: '摘要' } : { content: '完成' });
  await h.send('先画三个节点');await h.send('y'.repeat(80000));await h.send('改成蓝色');
  const bridge = h.calls.at(-1).messages[1].content;
  assert.match(bridge, /## 用户较早的消息\n1\. /);
  assert.match(bridge, /1\. y{3990,4000}…（已截断）/, 'the newest request is truncated to the 4000-token budget');
  assert.doesNotMatch(bridge, /y{4001}/);
});

test('reported usage drives the threshold, including cached-token accounting', async () => {
  let n = 0;
  const h = harness({ ...configured, contextTokens: 20000, compressPercent: 50 }, async options => options.messages.at(-1).content.includes?.('请暂停当前任务') ? { content: '摘要' } : { content: '完成', usage: { prompt_tokens: ++n === 1 ? 9990 : 1000, completion_tokens: 50, prompt_tokens_details: { cached_tokens: n === 1 ? 0 : 800 } } });
  await h.send('first');
  assert.match(h.get('aiContextUsage').textContent, /≈10k \/ 20k · 50% · 缓存 0%/);
  await h.send('second');
  assert.equal(h.calls.filter(call => call.messages.at(-1).content.includes?.('请暂停当前任务')).length, 1, 'the reported 9950 tokens plus the new turn crossed 50%');
  assert.match(h.get('aiContextUsage').textContent, /缓存 80%/);
  assert.match(h.get('aiContextUsage').title, /累计 2 次请求.*命中缓存/);
});

test('a failed handoff omits the oldest turns for this request only and retries next time', async () => {
  let failSummary = true;
  const h = harness({ ...configured, contextTokens: 20000, compressPercent: 50 }, async options => {
    if (options.messages.at(-1).content.includes?.('请暂停当前任务')) { if (failSummary) throw Error('上游超时'); return { content: '摘要' }; }
    return { content: '完成' };
  });
  const big = n => `turn-${n} ` + 'x'.repeat(16000);
  await h.send(big(1));await h.send(big(2));await h.send(big(3));
  assert.match(h.notices(), /压缩失败：上游超时 本次请求暂不发送最早的 1 轮对话/);
  assert.deepEqual(userTexts(h.calls.at(-1)), [big(2), big(3)]);
  failSummary = false;await h.send('turn-4');
  assert.match(h.calls.at(-1).messages[1].content, /^（系统交接）/);
});

test('pruning clears old tool arguments, results and canvas state first and skips the summary when enough', async () => {
  let calls = 0;
  const huge = 'z'.repeat(22000), later = n => `${n} ` + 'y'.repeat(2400);
  const h = harness({ ...configured, mode: 'tools', contextTokens: 20000, compressPercent: 60, prune: true }, async () => ++calls === 1 ? {
    content: '', tool_calls: [{ id: 'call-1', function: { name: 'edit_canvas', arguments: JSON.stringify({ operations: [], note: huge }) } }],
  } : { content: '完成' }, () => ({ big: huge }));
  await h.send('first');
  assert.equal(h.calls[1].messages.filter(message => message.role === 'tool').length, 1);
  await h.send(later('second'));await h.send(later('third'));
  assert.equal(compactions(h).length, 0);
  const last = h.calls.at(-1).messages;
  assert.deepEqual(JSON.parse(last.find(message => message.role === 'tool').content), { omitted: '较早的工具结果已省略' });
  assert.deepEqual(JSON.parse(last.find(message => message.tool_calls).tool_calls[0].function.arguments), { omitted: '较早的工具参数已省略' });
  assert.match(last[1].content, /^\[较早的画布状态已省略，以最新消息附带的画布为准\]\n\n用户消息：\nfirst$/);
  assert.deepEqual(userTexts(h.calls.at(-1)).slice(1), [later('second'), later('third')]);
  assert.match(h.notices(), /已清理较早 1 轮对话中的截图、画布数据与工具结果/);
});

test('turning image input off strips history images once and still sends the text conversation', async () => {
  const h = harness({ ...configured, vision: true });
  await h.addImage();
  await h.send('with image');
  assert.equal(h.calls[0].messages.at(-1).content[1].type, 'image_url');
  h.get('aiVision').checked = false;
  h.get('aiVision').emit('input');
  await h.send('text only');
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[1].messages.some(message => Array.isArray(message.content)), false);
  assert.match(h.calls[1].messages[1].content, /原有图片已省略：当前未启用图片输入/);
  assert.match(h.notices(), /已从对话历史中省略此前的图片/);
  assert.deepEqual(userTexts(h.calls[1]).at(-1), 'text only');
});

test('manual stop cancels the configured deadline without a timeout message', async () => {
  const h = harness({ ...configured, timeoutSeconds: 60 }, ({ signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
  }));
  const pending = h.send();
  h.get('aiStop').onclick();
  await pending;
  assert.match(h.notices(), /已停止生成/);
  assert.doesNotMatch(h.notices(), /请求超过/);
  assert.deepEqual(h.cleared, [h.timers[0]]);
});

test('300-second deadline is total across tool rounds and elapsed status ticks once per second', async () => {
  let release;
  const h = harness({ ...configured, timeoutSeconds: 300, mode: 'tools' }, () => new Promise(resolve => {release=resolve;}));
  const pending=h.send();
  assert.equal(h.timers[0].delay,300000);
  assert.equal(h.intervals[0].delay,1000);
  h.tick(181);
  assert.match(h.get('aiStatus').textContent,/已用 181 秒 \/ 上限 300 秒/);
  release({content:'',tool_calls:[{id:'one',function:{name:'edit_canvas',arguments:'{"operations":[]}'}}]});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.timers.length,1);
  assert.match(h.get('aiStatus').textContent,/已应用 1 批修改/);
  release({content:'完成'});
  await pending;
  assert.deepEqual(h.clearedIntervals,[h.intervals[0]]);
});

test('document transition stops generation with a distinct reason and clears both timers', async () => {
  const h=harness({...configured,timeoutSeconds:300},({signal})=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(new Error('cancelled')))));
  const pending=h.send();
  h.documentEvent('flowsketch:document-transition');
  h.documentEvent('flowsketch:document-change');
  await pending;
  assert.match(h.notices(),/已切换文件，停止当前生成/);
  assert.match(h.get('aiStatus').textContent,/文件切换/);
  assert.deepEqual(h.clearedIntervals,[h.intervals[0]]);
});

test('early SSE interruption explains the configured limit without claiming proxy causation', async () => {
  const h=harness({...configured,timeoutSeconds:300},async()=>{throw Error('API 流意外中断或缺少结束标记，未执行任何操作。');});
  await h.send();
  assert.match(h.notices(),/页面总时限为 300 秒/);
  assert.match(h.notices(),/proxy_read_timeout/);
  assert.match(h.notices(),/无法确定中断原因/);
  assert.doesNotMatch(h.notices(),/请求超过/);
  assert.equal(h.get('aiStatus').textContent,'连接或上游回复中断');
  assert.deepEqual(h.clearedIntervals,[h.intervals[0]]);
});

test('failed tool batch never reports the canvas as synchronized or updated', async () => {
  let count=0;
  const h=harness({...configured,mode:'tools'},async()=>++count===1?{content:'',tool_calls:[{id:'one',function:{name:'edit_canvas',arguments:'{"operations":[]}'}}]}:{content:'无法应用'},()=>{throw Error('bad operation');});
  await h.send();
  assert.match(h.get('aiStatus').textContent,/修改未应用/);
  assert.doesNotMatch(h.notices(),/已应用/);
});

function drag(h,type,files=[]) {
  let prevented=0,stopped=0;
  const event={preventDefault(){prevented++;},stopPropagation(){stopped++;},dataTransfer:{files}};
  h.get('aiPanel').emit(type,event);
  assert.equal(prevented,1);assert.equal(stopped,1);
  return event;
}

test('panel consumes disabled and unsupported drops with clear feedback', async () => {
  const h=harness(configured);
  for(const type of ['dragenter','dragover','dragleave','drop'])drag(h,type,[{type:'image/png'}]);
  assert.match(h.notices(),/请先启用/);
  assert.equal(h.get('aiAttachments').children.length,0);
  h.get('aiVision').checked=true;h.get('aiVision').emit('input');
  drag(h,'drop',[{type:'application/pdf',size:1,name:'bad.pdf'}]);
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(h.notices(),/只支持 PNG/);
  assert.equal(h.applications.length,0);
});

test('nested panel drag highlight clears reliably and image drops become attachments only', async () => {
  const h=harness({...configured,vision:true});
  const hint=h.get('aiPanel').children[0];
  drag(h,'dragenter');drag(h,'dragenter');drag(h,'dragleave');
  assert.equal(hint.hidden,false);
  drag(h,'dragleave');assert.equal(hint.hidden,true);
  drag(h,'dragenter');drag(h,'drop',[{type:'image/png',size:1,name:'reference.png'}]);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(hint.hidden,true);
  assert.equal(h.get('aiAttachments').children.length,1);
  assert.equal(h.applications.length,0);
});

test('busy panel intercepts drag and reports that image attachment must wait', async () => {
  const h=harness({...configured,vision:true},({signal})=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(new Error('cancelled')))));
  const pending=h.send();drag(h,'drop',[{type:'image/png',size:1,name:'reference.png'}]);
  assert.match(h.notices(),/正在生成，请完成或停止/);
  assert.equal(h.get('aiAttachments').children.length,0);
  h.get('aiStop').onclick();await pending;
});

test('reference metadata and safe assets follow the conversation, survive compaction and clear with it', async () => {
  const h=harness({...configured,vision:true,contextTokens:20000,compressPercent:50},async options=>options.messages.at(-1).content.includes?.('请暂停当前任务')?{content:'摘要'}:{content:'```flowsketch\n{"operations":[]}\n```'});
  await h.addImage();await h.send('reference');
  const metadata=h.instructions[0][2];
  assert.equal(metadata.length,1);
  assert.match(metadata[0].assetId,/^ref_\d+$/);
  assert.equal(metadata[0].width,100);assert.equal(metadata[0].height,100);
  assert.equal(metadata[0].name,'reference.png');
  assert.equal(Object.hasOwn(metadata[0],'src'),false);
  assert.match(h.calls[0].messages[1].content[0].text,new RegExp(metadata[0].assetId));
  assert.equal(h.applications[0][2].assetMap[metadata[0].assetId].src,'data:image/jpeg;base64,test');
  await h.send('use prior image '+'y'.repeat(24000));
  assert.equal(h.instructions[1][2][0].assetId,metadata[0].assetId);
  await h.send('y'.repeat(16000));
  assert.ok(h.calls.some(call=>call.messages.at(-1).content.includes?.('请暂停当前任务')));
  assert.equal(h.instructions[2][2][0].assetId,metadata[0].assetId,'a compacted reference stays trusted');
  assert.equal(h.applications.at(-1)[2].assetMap[metadata[0].assetId].src,'data:image/jpeg;base64,test');
  h.get('aiClear').onclick();await h.send('cleared');
  assert.equal(h.instructions.at(-1)[2].length,0);
});

test('asset dimensions describe the prepared JPEG; pruning drops old pixels but keeps the trusted ID', async () => {
  const h=harness({...configured,vision:true,contextTokens:20000,compressPercent:95,prune:true},async()=>({content:'完成'}),()=>({}),[3200,2400]);
  await h.addImage();await h.addImage();await h.send('reference');
  assert.equal(h.instructions[0][2][0].width,1600);
  assert.equal(h.instructions[0][2][0].height,1200);
  await h.send('z'.repeat(40000));await h.send('z'.repeat(24000));
  assert.equal(compactions(h).length+h.calls.filter(call=>call.messages.at(-1).content.includes?.('请暂停当前任务')).length,0);
  const last=h.calls.at(-1).messages;
  assert.equal(transmittedImages(last).length,0);
  assert.match(last[1].content,/^\[较早的画布状态已省略[\s\S]*ref_1[\s\S]*ref_2[\s\S]*\[较早的图片已省略以节省上下文\]$/);
  assert.deepEqual(Array.from(h.instructions.at(-1)[2],item=>item.assetId),['ref_1','ref_2']);
});

const fakeScreenshot = n => ({url:'data:image/png;base64,'+Buffer.from('shot-'+n).toString('base64'),width:800,height:500,canvasWidth:1600,canvasHeight:1000});
const editReply = id => ({content:'好的，我准备调整布局。',tool_calls:[{id,function:{name:'edit_canvas',arguments:'{"operations":[]}'}}]});
const viewReply = (id,args='{}') => ({content:'查看当前画布。',tool_calls:[{id,function:{name:'view_canvas',arguments:args}}]});

test('vision tools see initial, edit and explicit view screenshots with JSON-only tool results',async()=>{
  let captures=0;const sent=[],replies=[editReply('edit1'),viewReply('view1'),editReply('edit2'),{content:'检查完成'}];
  const h=harness({...configured,vision:true,mode:'tools'},async options=>{sent.push(JSON.parse(JSON.stringify(options.messages)));return replies.shift();},()=>({elements:[]}),[100,100],{capture:async()=>fakeScreenshot(++captures)});
  await h.send();
  assert.equal(captures,4);assert.equal(h.applications.length,2);assert.equal(h.calls.length,4);
  assert.deepEqual(sent.map(transmittedImages),[1,2,3,4].map(n=>Array.from({length:n},(_,i)=>fakeScreenshot(i+1).url)),'screenshots accumulate so earlier requests stay a cached prefix');
  const view=JSON.parse(sent[2].find(m=>m.role==='tool'&&m.tool_call_id==='view1').content);
  assert.equal(view.ok,true);assert.equal(view.screenshotAttached,true);assert.equal(view.canvasWidth,1600);assert.equal(view.width,800);
  assert.equal(Object.hasOwn(view,'url'),false);assert.equal(Object.hasOwn(view,'image'),false);
  assert.ok(h.calls.every(call=>call.tools.some(t=>t.function.name==='view_canvas')));
  assert.equal(h.timers.length,1);assert.ok(h.captures.every(c=>c[1].signal===h.calls[0].signal));
  assert.ok(h.instructions.every(args=>args[3].vision===true));
});

test('vision JSON edits automatically return screenshots for iterative corrections',async()=>{
  let captures=0;const sent=[],replies=[{content:'好的，我准备画图。\n```flowsketch\n{"operations":[]}\n```'},{content:'调整间距。\n```flowsketch\n{"operations":[]}\n```'},{content:'检查完成'}];
  const h=harness({...configured,vision:true},async options=>{sent.push(JSON.parse(JSON.stringify(options.messages)));return replies.shift();},()=>({}),[100,100],{capture:async()=>fakeScreenshot(++captures)});
  await h.send();assert.equal(h.calls.length,3);assert.equal(h.applications.length,2);assert.equal(captures,3);
  assert.deepEqual(sent.map(transmittedImages),[1,2,3].map(n=>Array.from({length:n},(_,i)=>fakeScreenshot(i+1).url)));
  assert.match(stripContext(sent[1].at(-2).content),/^本批修改已应用。本批变更如下（未列出的元素保持不变）：/,'JSON mode appends the batch changes for the review round');
  assert.equal(h.timers.length,1);assert.equal(h.get('aiStatus').textContent,'已应用 2 批修改');
});

test('screenshots are never reference assets and stay in the append-only history; disabling vision removes them',async()=>{
  let captures=0;const sent=[];
  const h=harness({...configured,vision:true,mode:'tools'},async options=>{sent.push(JSON.parse(JSON.stringify(options.messages)));return{content:'已查看'};},()=>({}),[100,100],{capture:async()=>fakeScreenshot(++captures)});
  await h.send('first');await h.send('second');
  assert.deepEqual(transmittedImages(sent[1]),[fakeScreenshot(1).url],'the second message reuses the cached screenshot');
  assert.match(sent[1].find(m=>Array.isArray(m.content)).content[0].text,/较早的截图可能已过期，以最新一张为准/);
  assert.equal(h.instructions[1][2].length,0);
  h.get('aiVision').checked=false;h.get('aiVision').emit('input');await h.send('text only');
  assert.equal(captures,1);assert.deepEqual(transmittedImages(sent[2]),[]);
  assert.ok(!h.calls[2].tools.some(t=>t.function.name==='view_canvas'));
});

test('reference images stay available while stale canvas screenshots are pruned',async()=>{
  let captures=0;const sent=[];
  const h=harness({...configured,vision:true},async options=>{sent.push(JSON.parse(JSON.stringify(options.messages)));return{content:'检查完成'};},()=>({}),[100,100],{capture:async()=>fakeScreenshot(++captures)});
  await h.addImage();await h.send('reference');await h.send('continue');
  assert.deepEqual(transmittedImages(sent[1]),['data:image/jpeg;base64,test',fakeScreenshot(1).url]);
  assert.equal(h.instructions[1][2].length,1);
  assert.match(h.instructions[1][2][0].assetId,/^ref_/);
});

test('screenshot failures do not roll back JSON edits and never claim screenshot review',async()=>{
  const h=harness({...configured,vision:true},async()=>({content:'```flowsketch\n{"operations":[]}\n```'}));
  await h.send();assert.equal(h.applications.length,1);assert.equal(h.calls.length,1);
  assert.match(h.notices(),/截图生成失败/);assert.match(h.get('aiStatus').textContent,/已应用 1 批修改 · 截图检查未完成/);
  assert.equal(transmittedImages(h.calls[0].messages).length,0);
});

test('view requests with unsupported vision or nonempty arguments return an error without applying edits',async()=>{
  for(const [vision,args] of [[false,'{}'],[true,'{"anything":1}'],[true,'null'],[true,'[]']]){
    let round=0,captures=0;const sent=[];
    const h=harness({...configured,vision,mode:'tools'},async options=>{sent.push(JSON.parse(JSON.stringify(options.messages)));return++round===1?viewReply('bad',args):{content:'结束'};},()=>({}),[100,100],{capture:async()=>fakeScreenshot(++captures)});
    await h.send();assert.equal(h.applications.length,0);assert.equal(captures,vision?1:0);
    const result=JSON.parse(sent[1].find(m=>m.role==='tool').content);assert.match(result.error,/未启用|工具定义/);
  }
});

test('neither screenshots nor tool rounds have a fixed count; the loop ends when the model stops',async()=>{
  let captures=0,round=0;const sent=[];
  const h=harness({...configured,vision:true,mode:'tools'},async options=>{sent.push(JSON.parse(JSON.stringify(options.messages)));return ++round<=20?viewReply('view'+round):{content:'检查完成'};},()=>({}),[100,100],{capture:async()=>fakeScreenshot(++captures)});
  await h.send();assert.equal(h.calls.length,21,'20 tool rounds and the final reply');assert.equal(captures,21,'the initial screenshot plus one per requested view');
  assert.equal(h.applications.length,0);assert.equal(h.timers.length,1,'one total deadline for all rounds');
  assert.ok(sent.every(messages=>messages.every(m=>m.role!=='tool'||!JSON.parse(m.content).error)));
  assert.match(h.notices(),/第 21 张/);assert.doesNotMatch(h.notices(),/次数上限/);assert.equal(h.get('aiStatus').textContent,'回复完成');
});

test('a screenshot is refused only when this message would reach the context threshold',async()=>{
  let captures=0,round=0;const sent=[];
  const h=harness({...configured,vision:true,mode:'tools',contextTokens:20000,compressPercent:50},async options=>{sent.push(JSON.parse(JSON.stringify(options.messages)));if(options.messages.at(-1).content?.includes?.('请暂停当前任务'))return{content:'摘要'};return ++round<=10?viewReply('view'+round):{content:'结束'};},()=>({}),[100,100],{capture:async()=>fakeScreenshot(++captures)});
  await h.send('x'.repeat(16000));
  assert.ok(captures>=1&&captures<11,`${captures} of 11 screenshots were sent; the rest were refused near the threshold`);
  const refused=sent.flatMap(messages=>messages.filter(m=>m.role==='tool')).map(m=>JSON.parse(m.content).error).filter(Boolean);
  assert.ok(refused.length>0);assert.match(refused[0],/上下文已接近上限（约 [\d.]+k \/ 10k tokens），未再发送截图/);
});

test('manual stop, document switching and total timeout during capture prevent any API transmission',async()=>{
  for(const kind of ['stop','document','timeout']){
    const h=harness({...configured,vision:true,timeoutSeconds:300},async()=>({content:'结束'}),()=>({}),[100,100],{capture:(_expected,{signal})=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError'))))});
    const pending=h.send();await new Promise(resolve=>setImmediate(resolve));
    if(kind==='stop')h.get('aiStop').onclick();else if(kind==='document')h.documentEvent('flowsketch:document-transition');else h.timers[0].callback();
    await pending;assert.equal(h.calls.length,0);assert.equal(h.applications.length,0);assert.equal(h.get('aiPrompt').disabled,false);
    assert.deepEqual(h.clearedIntervals,[h.intervals[0]]);assert.match(h.notices(),kind==='timeout'?/超过 300 秒/:kind==='document'?/切换文件/:/已停止生成/);
  }
});

test('stale capture is discarded before screenshot display or API transmission',async()=>{
  let fingerprint='same';
  const h=harness({...configured,vision:true},async()=>({content:'结束'}),()=>({}),[100,100],{fingerprint:()=>fingerprint,capture:async()=>{fingerprint='changed';return fakeScreenshot(1);}});
  await h.send();assert.equal(h.calls.length,0);assert.equal(h.applications.length,0);assert.match(h.notices(),/画布已变化/);assert.doesNotMatch(h.notices(),/已发送画布截图/);
});


test('successful tools edits flag earlier screenshots as stale when capture fails or exhausts the budget',async()=>{
  for(const exhaust of [false,true]){
    let captures=0;const sent=[],replies=[editReply('edit'),{content:'结束'}];
    const h=harness({...configured,vision:true,mode:'tools',...(exhaust?{contextTokens:20000,compressPercent:50}:{})},async options=>{sent.push(JSON.parse(JSON.stringify(options.messages)));return options.messages.at(-1).content?.includes?.('请暂停当前任务')?{content:'摘要'}:replies.shift();},()=>({}),[100,100],{capture:async()=>{if(!exhaust&&++captures===2)throw Error('failed');return fakeScreenshot(exhaust?++captures:captures);}});
    await h.send(exhaust?'x'.repeat(33000):'画图');assert.equal(h.applications.length,1);assert.equal(captures,2);
    assert.ok(sent.some(messages=>messages.some(m=>/^本次画布截图未发送：.*对话中较早的截图不反映本批修改。$/.test(m.content))));
    assert.match(h.notices(),exhaust?/上下文已接近上限/:/截图生成失败/);
  }
});

test('selected element references survive deselection, deduplicate and send IDs with the user request',async()=>{
  let snapshot={elements:[{id:'a',text:'节点 A'},{id:'b',text:'节点 B'}],selection:['a','b','a','missing']};
  const h=harness(configured,async()=>({content:'完成'}),()=>({}),[100,100],{snapshot:()=>snapshot});
  assert.equal(h.get('aiSendSelection').hidden,false);assert.match(h.get('aiSendSelection').textContent,/2 个/);
  h.get('aiSendSelection').onclick();assert.equal(h.get('aiTargets').children.length,2);
  snapshot.selection=[];h.documentEvent('flowsketch:selection-change');assert.equal(h.get('aiSendSelection').hidden,true);assert.equal(h.get('aiTargets').hidden,false);
  await h.send('改成红色');const user=h.calls[0].messages.find(m=>m.role==='user');assert.match(user.content,/\["a","b"\]/);assert.match(user.content,/改成红色/);assert.equal(h.get('aiTargets').hidden,true);
});
test('deleted targets are pruned and file transitions clear references before another request',async()=>{
  let snapshot={elements:[{id:'a'},{id:'b'}],selection:['a','b']};
  const h=harness(configured,async()=>({content:'完成'}),()=>({}),[100,100],{snapshot:()=>snapshot});
  h.get('aiSendSelection').onclick();snapshot.elements=[{id:'b'}];h.documentEvent('flowsketch:selection-change');assert.equal(h.get('aiTargets').children.length,1);
  h.documentEvent('flowsketch:document-transition');assert.equal(h.get('aiTargets').hidden,true);assert.equal(h.get('aiSendSelection').hidden,true);
  await h.send('下一条');assert.doesNotMatch(h.calls[0].messages.find(m=>m.role==='user').content,/明确指定/);
});
test('empty initial canvas skips image work and empty view returns text metadata; first drawing still gets feedback',async()=>{
  let snapshot={elements:[],selection:[]},step=0,captures=0;
  const sent=[],h=harness({...configured,vision:true,mode:'tools'},async options=>{sent.push(JSON.parse(JSON.stringify(options.messages)));return[viewReply('empty'),editReply('draw'),{content:'完成'}][step++];},()=>{snapshot={elements:[{id:'new'}]};return{};},[100,100],{snapshot:()=>snapshot,capture:async()=>fakeScreenshot(++captures)});
  await h.send();assert.equal(captures,1);assert.deepEqual(sent.map(transmittedImages),[[],[],[fakeScreenshot(1).url]]);
  const view=JSON.parse(sent[1].find(m=>m.role==='tool').content);assert.equal(view.empty,true);assert.equal(view.screenshotAttached,false);assert.match(view.message,/目前画布空白/);
});
test('activity stays visible after preamble and during screenshot review, then clears on success, error and stop',async()=>{
  for(const outcome of ['success','error','stop']){
    let finish,fail;const h=harness(configured,options=>{options.onDelta('好的','好的，我准备绘制。');return new Promise((resolve,reject)=>{finish=resolve;fail=reject;options.signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')));});});
    const send=h.send();await new Promise(resolve=>setImmediate(resolve));assert.equal(h.get('aiActivity').hidden,false);assert.match(h.get('aiActivityText').textContent,/准备绘制/);assert.equal(h.get('aiSendSelection').disabled,true);
    if(outcome==='success')finish({content:'完成'});else if(outcome==='error')fail(Error('failed'));else h.get('aiStop').onclick();
    await send;assert.equal(h.get('aiActivity').hidden,true);
  }
});


test('retry from another file cannot restore element IDs even when the new file has identical IDs',async()=>{
  let snapshot={fileId:'old',elements:[{id:'a',text:'OLD'}],selection:['a']};
  const h=harness(configured,async()=>{throw Error('failed');},()=>({}),[100,100],{snapshot:()=>snapshot});
  h.get('aiSendSelection').onclick();await h.send('改成红色');const retry=h.get('aiMessages').lastElementChild.lastElementChild;
  snapshot={fileId:'new',elements:[{id:'a',text:'NEW'}],selection:[]};h.documentEvent('flowsketch:document-change');retry.onclick();assert.equal(h.get('aiTargets').hidden,true);assert.match(h.notices(),/来自其他文件/);
});


test('explicit targets request regional snapshots before and after editing while an explicit empty view requests the full canvas',async()=>{
  const sent=[],replies=[editReply('edit'),viewReply('full'),{content:'完成'}];
  const h=harness({...configured,vision:true,mode:'tools'},async options=>{sent.push(JSON.parse(JSON.stringify(options.messages)));return replies.shift();},()=>({}),[100,100],{snapshot:()=>({elements:[{id:'a'}],selection:['a']}),capture:async (_expected,options)=>({...fakeScreenshot(1),region:options.elementIds.length?{x:100,y:100,w:200,h:150}:{x:0,y:0,w:1600,h:1000}})});
  h.get('aiSendSelection').onclick();await h.send('调整指定元素');assert.deepEqual(h.captures.map(c=>Array.from(c[1].elementIds)),[['a'],['a'],[]]);
  const metadata=JSON.parse(sent[2].find(m=>m.role==='tool'&&m.tool_call_id==='full').content);assert.equal(metadata.crop.w,1600);
  assert.deepEqual(sent.map(turn=>transmittedImages(turn).length),[1,2,3]);assert.match(h.notices(),/画布局部图/);
});
test('model requested reference crops are appended after the original and report original coordinate metadata',async()=>{
  const region={x:20,y:10,w:30,h:20},sent=[];let n=0;
  const h=harness({...configured,vision:true,mode:'tools'},async options=>{sent.push(JSON.parse(JSON.stringify(options.messages)));return n++?{content:'完成'}:{content:'查看参考局部',tool_calls:[{id:'crop',function:{name:'view_reference',arguments:JSON.stringify({assetId:'ref_1',region})}}]};},()=>({}),[100,80],{snapshot:()=>({elements:[]})});
  await h.addImage();await h.send('查看图中局部');assert.equal(h.captures.length,0);assert.equal(transmittedImages(sent[0]).length,1);assert.deepEqual(transmittedImages(sent[1]),['data:image/jpeg;base64,test','data:image/png;base64,crop']);
  const metadata=JSON.parse(sent[1].find(m=>m.role==='tool').content);assert.equal(metadata.reference.sourceWidth,100);assert.deepEqual(metadata.reference.region,region);assert.equal(metadata.reference.assetId,'ref_1');assert.equal(JSON.stringify(metadata).includes('base64'),false);
});
test('focused follow-up keeps historical reference pixels in the cached prefix and retains trusted IDs',async()=>{
  let snapshot={elements:[]},sent=[];
  const h=harness({...configured,vision:true,mode:'tools'},async options=>{sent.push(JSON.parse(JSON.stringify(options.messages)));return{content:'完成'};},()=>({}),[100,80],{snapshot:()=>snapshot,capture:async()=>fakeScreenshot(1)});
  await h.addImage();await h.send('原参考图');snapshot={elements:[{id:'a'}],selection:['a']};h.get('aiSendSelection').onclick();await h.send('只调整元素');assert.deepEqual(transmittedImages(sent[1]),['data:image/jpeg;base64,test',fakeScreenshot(1).url]);assert.equal(h.instructions.at(-1)[2][0].assetId,'ref_1');
});
test('manual crop replaces the pending original and passes only cropped pixels and dimensions',async()=>{
  const sent=[],h=harness({...configured,vision:true},async options=>{sent.push(JSON.parse(JSON.stringify(options.messages)));return{content:'完成'};},()=>({}),[100,80],{snapshot:()=>({elements:[]})});
  await h.addImage();const preview=h.get('aiAttachments').children[0].children[0].previewOptions;
  assert.equal(preview.canCrop(),true);preview.onCrop({url:'data:image/png;base64,local',width:20,height:10,region:{x:20,y:10,w:20,h:10},sourceWidth:100,sourceHeight:80});
  await h.send('按照局部绘制');assert.deepEqual(transmittedImages(sent[0]),['data:image/png;base64,local']);assert.match(sent[0].find(m=>m.role==='user').content[0].text,/ref_2.*20×10/);assert.equal(h.instructions[0][2][0].width,20);
});


test('two reference crops in the same assistant batch both reach the next API request',async()=>{
  let step=0;const sent=[],h=harness({...configured,vision:true,mode:'tools'},async options=>{sent.push(JSON.parse(JSON.stringify(options.messages)));return step++?{content:'完成'}:{content:'查看两处',tool_calls:[10,40].map((x,i)=>({id:'crop'+i,function:{name:'view_reference',arguments:JSON.stringify({assetId:'ref_1',region:{x,y:0,w:20,h:20}})}}))};},()=>({}),[100,80],{snapshot:()=>({elements:[]}),crop:(img,region)=>({url:'data:image/png;base64,local'+region.x,width:20,height:20,sourceWidth:100,sourceHeight:80,region})});
  await h.addImage();await h.send('比较两个区域');assert.deepEqual(transmittedImages(sent[1]),['data:image/jpeg;base64,test','data:image/png;base64,local10','data:image/png;base64,local40']);
});

test('relay connection preferences persist while the startup token remains session-only', async () => {
  const h = harness({...configured,connection:'local',relayUrl:'http://127.0.0.1:19999',relayToken:'old-token'});
  assert.equal(h.get('aiConnection').value,'local');
  assert.equal(h.get('aiRelayUrl').value,'http://127.0.0.1:19999');
  assert.equal(h.get('aiRelayToken').value,'');
  h.get('aiRelayToken').value='new-token';h.get('aiRelayToken').emit('input');
  const saved = JSON.parse(h.stored.get(storageKey));
  assert.equal(saved.connection,'local');
  assert.equal('relayToken' in saved,false);
  await h.send();
  assert.equal(h.calls[0].config.relayToken,'new-token');
  h.get('aiForget').onclick();
  assert.equal(h.get('aiRelayToken').value,'');
  assert.equal(h.get('aiConnection').value,'direct');
});

test('CORS failure offers local setup and preserves original retry content without auto-resending', async () => {
  let guides = 0;
  const h = harness(configured, async () => { const error = Error('possible CORS');error.code='NETWORK_OR_CORS';throw error; },undefined,undefined,{openRelayHelp:()=>guides++});
  await h.send('keep my request');
  const failure = h.get('aiMessages').lastElementChild;
  const setup = failure.children.find(child=>child.textContent==='使用本地转发');
  assert.ok(setup);
  setup.onclick();
  assert.equal(h.get('aiConnection').value,'local');
  assert.equal(h.get('aiRelaySettings').hidden,false);
  assert.equal(h.get('aiSettings').open,true);
  assert.equal(guides,1);
  assert.equal(h.calls.length,1);
  failure.children.find(child=>child.textContent==='重新发送这条消息').onclick();
  assert.equal(h.get('aiPrompt').value,'keep my request');
});

test('relay health checks run only on user action and do not send a model request', async () => {
  let healthCalls=0;
  const h = harness({...configured,connection:'local'},undefined,undefined,undefined,{checkRelay:async config=>{
    healthCalls++;assert.equal(config.relayToken,'session-token');
  }});
  assert.equal(healthCalls,0);
  h.get('aiRelayToken').value='session-token';
  await h.get('aiRelayTest').onclick();
  assert.equal(healthCalls,1);
  assert.equal(h.calls.length,0);
  assert.match(h.get('aiRelayStatus').textContent,/连接成功/);
  assert.equal(h.get('aiRelayTest').disabled,false);
});

test('editing relay configuration cancels a stale in-flight connection test', async () => {
  let signal, release;
  const pendingHealth = new Promise(resolve=>{release=resolve;});
  const h = harness({...configured,connection:'local'},undefined,undefined,undefined,{checkRelay:async (_config, checkSignal)=>{
    signal=checkSignal;await pendingHealth;
  }});
  h.get('aiRelayToken').value='first-token';
  const check = h.get('aiRelayTest').onclick();
  assert.equal(h.get('aiRelayTest').disabled,true);
  h.get('aiRelayToken').value='changed-token';h.get('aiRelayToken').emit('input');
  assert.equal(signal.aborted,true);
  assert.equal(h.get('aiRelayTest').disabled,false);
  release();await check;
  assert.equal(h.get('aiRelayStatus').textContent,'');
});

test('a failed request that applied nothing is not repeated in the next request context', async () => {
  let attempt = 0;
  const h = harness({apiUrl:'https://api.example/v1',key:'k',model:'m',mode:'json',stream:false,historyTurns:24}, async () => {
    attempt++; if (attempt === 1) throw new Error('上游连接失败'); return { content: '好的' };
  });
  await h.send('第一次请求');
  await h.send('第一次请求');
  const texts = h.calls[1].messages.filter(m => m.role === 'user').map(m => stripContext(typeof m.content === 'string' ? m.content : m.content[0].text));
  assert.equal(texts.filter(t => t.startsWith('第一次请求')).length, 1);
  await h.send('第二个问题');
  const history = h.calls[2].messages.slice(1);
  assert.equal(history.length, 3);
  assert.equal(history[1].content, '好的');
  assert.equal(history[2].role, 'user');
});

const imageUnsupported = () => { const error = Error('所选模型不支持图片输入：接口明确拒绝了图片内容。'); error.code = 'IMAGE_UNSUPPORTED'; return error; };
const findButton = (h, label) => h.get('aiMessages').children.flatMap(node => node.children).find(child => child.textContent === label);

test('image test sends a random code only inside the picture, then enables vision when the model reads it', async () => {
  let h;
  h = harness({ ...configured, vision: false, mode: 'tools' }, async () => ({ content: '识别结果：' + h.drawn.join('') }));
  assert.equal(h.get('aiRelayTest').hidden, true);
  await h.get('aiVisionTest').onclick();
  const code = h.drawn.join('');
  assert.match(code, /^[ACDEFHJKMNPRTUVWXY34679]{5}$/);
  assert.equal(h.calls.length, 1);
  const [request] = h.calls;
  assert.equal(request.config.mode, 'json');
  assert.equal(request.messages[0].content[1].type, 'image_url');
  assert.equal(request.messages[0].content[0].text.includes(code), false);
  assert.equal(h.get('aiVision').checked, true);
  assert.equal(JSON.parse(h.stored.get(storageKey)).vision, true);
  assert.match(h.get('aiVisionStatus').textContent, new RegExp('正确读出「' + code + '」.*已自动勾选'));
  assert.equal(h.get('aiVisionTestResult').hidden, false);
  assert.equal(h.get('aiVisionTest').disabled, false);
});

test('image test unchecks vision on a wrong answer or explicit rejection, and leaves it on other errors', async () => {
  const wrong = harness({ ...configured, vision: true }, async () => ({ content: 'NO_IMAGE' }));
  await wrong.get('aiVisionTest').onclick();
  assert.equal(wrong.get('aiVision').checked, false);
  assert.equal(JSON.parse(wrong.stored.get(storageKey)).vision, false);
  assert.match(wrong.get('aiVisionStatus').textContent, /没有读出.*已自动取消勾选/);
  const rejected = harness({ ...configured, vision: true }, async () => { throw imageUnsupported(); });
  await rejected.get('aiVisionTest').onclick();
  assert.equal(rejected.get('aiVision').checked, false);
  assert.match(rejected.get('aiVisionStatus').textContent, /明确拒绝/);
  const offline = harness({ ...configured, vision: true }, async () => { throw Error('API 请求失败（HTTP 401）。'); });
  await offline.get('aiVisionTest').onclick();
  assert.equal(offline.get('aiVision').checked, true);
  assert.match(offline.get('aiVisionStatus').textContent, /测试未完成.*HTTP 401.*保持不变/);
});

test('image test tolerates small misreads and validates settings before calling the model', async () => {
  let h;
  h = harness({ ...configured, vision: false }, async () => { const code = h.drawn.join(''); return { content: code.slice(0, 3) + (code[3] === 'A' ? 'C' : 'A') + code[4] }; });
  await h.get('aiVisionTest').onclick();
  assert.equal(h.get('aiVision').checked, true);
  assert.match(h.get('aiVisionStatus').textContent, /识别有偏差/);
  const missing = harness({ apiUrl: 'https://example.test/v1' });
  await missing.get('aiVisionTest').onclick();
  assert.equal(missing.calls.length, 0);
  assert.match(missing.get('aiVisionStatus').textContent, /模型名/);
});

test('an explicit image rejection while chatting turns vision off, strips history images and offers to continue without them', async () => {
  let round = 0;
  const h = harness({ ...configured, vision: true }, async () => { if (++round === 2) throw imageUnsupported(); return { content: '完成' }; });
  await h.addImage();
  await h.send('参考这张图');
  h.get('aiPrompt').value = '';
  await h.send('改成蓝色');
  assert.equal(h.get('aiVision').checked, false);
  assert.equal(JSON.parse(h.stored.get(storageKey)).vision, false);
  assert.match(h.notices(), /所选模型「test」不支持图片输入，已自动取消「模型支持图片输入」勾选/);
  assert.equal(findButton(h, '重新发送这条消息'), undefined);
  h.get('aiPrompt').value = 'draft';
  await findButton(h, '不带图片继续生成').onclick();
  assert.equal(h.calls.length, 3);
  const resumed = h.calls[2];
  assert.equal(resumed.config.vision, false);
  assert.equal(resumed.messages.some(item => Array.isArray(item.content)), false);
  assert.equal(stripContext(resumed.messages.at(-1).content), '改成蓝色');
  assert.match(JSON.stringify(resumed.messages), /原有图片已省略/);
  assert.equal(h.get('aiPrompt').value, 'draft');
});

test('an image-only message that the model rejects asks for a text description instead of continuing', async () => {
  const h = harness({ ...configured, vision: true }, async () => { throw imageUnsupported(); });
  await h.addImage();
  await h.send('');
  assert.equal(h.get('aiVision').checked, false);
  assert.match(h.notices(), /只有图片，请改用文字描述/);
  assert.equal(findButton(h, '不带图片继续生成'), undefined);
});

const lastMessage = h => h.get('aiMessages').children.at(-1);
const childOf = (node, className) => node.children.find(child => child.className === className);
const runPreviewTimers = h => h.timers.filter(timer => timer.delay === 200 && !timer.ran).forEach(timer => { timer.ran = true; timer.callback(); });

test('streamed reasoning and edit operations update phase text, a collapsible thinking view and throttled previews', async () => {
  const ops = [{ op: 'add', element: { id: 'a', type: 'basicShape', text: '输入' } }, { op: 'add', element: { id: 'b', type: 'basicShape', text: '输出' } }, { op: 'add', element: { id: 'c', type: 'connector', fromId: 'a', toId: 'b' } }];
  const args = JSON.stringify({ operations: ops }), seen = {};
  let h;
  h = harness({ ...configured, mode: 'tools' }, async options => {
    if (h.calls.length > 1) return { content: '完成' };
    const node = lastMessage(h);
    options.onProgress({ type: 'reasoning', text: '先规划布局' });
    const thinking = childOf(node, 'ai-thinking');
    seen.summary1 = thinking.children[0].textContent; seen.thinking = thinking.children[1].textContent; seen.status1 = h.get('aiActivityText').textContent;
    assert.ok(node.children.indexOf(thinking) < node.children.indexOf(childOf(node, 'ai-message-body')));
    options.onProgress({ type: 'tool', index: 0, name: 'edit_canvas', arguments: args.slice(0, args.indexOf('}},') + 2) });
    seen.status2 = h.get('aiActivityText').textContent; seen.body2 = childOf(node, 'ai-message-body').textContent;
    runPreviewTimers(h);
    options.onProgress({ type: 'tool', index: 0, name: 'edit_canvas', arguments: args });
    seen.status3 = h.get('aiActivityText').textContent; seen.summary3 = thinking.children[0].textContent;
    runPreviewTimers(h);
    return { content: '', tool_calls: [{ id: 't', type: 'function', function: { name: 'edit_canvas', arguments: args } }] };
  });
  await h.send('画流程');
  assert.equal(seen.summary1, '正在思考 · 5 字');
  assert.equal(seen.thinking, '先规划布局');
  assert.match(seen.status1, /正在思考 · 已思考 5 字/);
  assert.equal(seen.status2, '正在添加图形「输入」 · 第 1 项');
  assert.equal(seen.body2, '正在绘制 · 已生成 1 项修改');
  assert.equal(seen.status3, '正在连线「输入」→「输出」 · 第 3 项');
  assert.equal(seen.summary3, '思考过程 · 5 字');
  assert.deepEqual(h.previews.map(([operations, expected, resources]) => [operations.length, expected, typeof resources.assetMap]), [[1, 'same', 'object'], [3, 'same', 'object']]);
  assert.equal(h.applications.length, 1);
  assert.equal(h.applications[0][0].length, 3);
  assert.ok(h.endPreviews >= 1);
  assert.equal(JSON.stringify(h.calls[1].messages).includes('先规划布局'), false);
});

test('JSON code blocks stream progress too; failed partial previews are skipped and errors restore the canvas', async () => {
  const seen = {};
  let h;
  h = harness(configured, async options => {
    options.onDelta('x', '<think>想一想</think>好的，开始绘制。\n```flowsketch\n{"operations":[{"op":"add","element":{"id":"a","type":"text","text":"标题"}},');
    const node = lastMessage(h);
    seen.status = h.get('aiActivityText').textContent; seen.body = childOf(node, 'ai-message-body').textContent;
    seen.thinking = childOf(node, 'ai-thinking').children[1].textContent;
    runPreviewTimers(h);
    throw Error('API 流意外中断或缺少结束标记，未执行任何操作。');
  }, undefined, undefined, { preview: () => { throw Error('partial batch'); } });
  await h.send();
  assert.equal(seen.status, '正在添加文字「标题」 · 第 1 项');
  assert.equal(seen.body, '好的，开始绘制。\n\n正在绘制 · 已生成 1 项修改\n');
  assert.equal(seen.thinking, '想一想');
  assert.equal(h.previews.length, 1);
  assert.equal(h.endPreviews, 1);
  assert.equal(h.applications.length, 0);
  assert.match(h.notices(), /意外中断/);
});

test('plain chat replies show a writing phase and never request previews', async () => {
  let status;
  const h = harness(configured, async options => { options.onDelta('你', '你好，有什么想画的？'); status = h.get('aiActivityText').textContent; return { content: '你好，有什么想画的？' }; });
  await h.send('你好');
  assert.equal(status, '正在撰写回复，准备绘制…');
  assert.equal(h.previews.length, 0);
});

const codedError = (message, code) => Object.assign(Error(message), { code });

test('direct connection test is shown only for direct mode and explains each outcome', async () => {
  const direct = harness(configured);
  assert.equal(direct.get('aiDirectTest').hidden, false);
  assert.equal(direct.get('aiRelayTest').hidden, true);
  await direct.get('aiDirectTest').onclick();
  assert.match(direct.get('aiDirectStatus').textContent, /连接成功.*跨域（CORS）已允许/);
  assert.equal(direct.get('aiUseRelay').hidden, true);
  assert.equal(direct.calls.length, 0);
  for (const [status, text] of [[401, /拒绝了 API Key/], [404, /API 地址和模型名/], [429, /限流/], [503, /服务暂时异常/], [400, /HTTP 400/]]) {
    const h = harness(configured, undefined, undefined, undefined, { checkDirect: async () => ({ ok: false, status }) });
    await h.get('aiDirectTest').onclick();
    assert.match(h.get('aiDirectStatus').textContent, text);
    assert.equal(h.get('aiUseRelay').hidden, true);
  }
  const forbidden = harness(configured, undefined, undefined, undefined, { checkDirect: async () => ({ ok: false, status: 403 }) });
  await forbidden.get('aiDirectTest').onclick();
  assert.match(forbidden.get('aiDirectStatus').textContent, /拒绝了访问（HTTP 403）.*即使允许跨域，也会拒绝浏览器直连，可尝试改用本地转发（中转）方式/);
  assert.equal(forbidden.get('aiUseRelay').hidden, false, 'a direct 403 offers the relay');
  const local = harness({ ...configured, connection: 'local' });
  assert.equal(local.get('aiDirectTest').hidden, true);
  assert.equal(local.get('aiRelayTest').hidden, false);
});

test('a CORS block tells the user to switch to the local relay, without asking the provider to allow the origin', async () => {
  let guides = 0;
  const h = harness(configured, undefined, undefined, undefined, { openRelayHelp: () => guides++, checkDirect: async () => { throw codedError('接口服务器可以访问，但它不允许浏览器跨域直连（CORS），请求被浏览器拦截。', 'CORS_BLOCKED'); } });
  await h.get('aiDirectTest').onclick();
  const text = h.get('aiDirectStatus').textContent;
  assert.match(text, /不允许浏览器跨域直连.*请改用「本地转发」/);
  for (const phrase of ['联系', '供应商', '服务商', '允许该来源', 'OPTIONS']) assert.equal(text.includes(phrase), false, phrase);
  assert.equal(h.get('aiUseRelay').hidden, false);
  h.get('aiUseRelay').onclick();
  assert.equal(h.get('aiConnection').value, 'local');
  assert.equal(h.get('aiDirectResult').hidden, true);
  assert.equal(guides, 1);
  for (const code of ['UNREACHABLE', 'MIXED_CONTENT']) {
    const other = harness(configured, undefined, undefined, undefined, { checkDirect: async () => { throw codedError('x', code); } });
    await other.get('aiDirectTest').onclick();
    assert.equal(other.get('aiUseRelay').hidden, false, code);
  }
  const missing = harness({ apiUrl: 'https://example.test/v1' });
  await missing.get('aiDirectTest').onclick();
  assert.match(missing.get('aiDirectStatus').textContent, /模型名/);
});

test('assistant replies render Markdown blocks while user text and plain replies stay literal', async () => {
  const reply = '用 \\(K=0.0025\\) 对照。\n\n- **\\(K\\) 增大**：增益降低。\n- **\\(K\\) 减小**：增益升高。\n\n但 **不能直接推出**。';
  const h = harness(configured, async () => ({ content: reply }));
  await h.send('**用户写的星号**');
  const [user, assistant] = h.get('aiMessages').children.slice(-2);
  const body = node => node.children.find(child => child.className === 'ai-message-body' || child.className === 'ai-message-body ai-md');
  assert.equal(body(user).textContent, '**用户写的星号**');
  assert.equal(body(user).children.length, 0);
  assert.equal(body(assistant).children.length, 3);
  const plain = harness(configured, async () => ({ content: '完成，没有格式。' }));
  await plain.send('画图');
  assert.equal(body(plain.get('aiMessages').children.at(-1)).children.length, 0);
});

test('no handoff request is spent when the fixed prompt and current message dominate the context', async () => {
  const h = harness({ ...configured, contextTokens: 20000, compressPercent: 50 }, async () => ({ content: '完成' }));
  await h.send('short');await h.send('x'.repeat(40000));
  assert.equal(h.calls.filter(call => call.messages.at(-1).content.includes?.('请暂停当前任务')).length, 0);
  assert.equal(h.calls.length, 2);
  assert.match(h.notices(), /较早的对话已无法继续压缩/);
});

test('cleanup is off by default: the same history goes straight to the handoff summary', async () => {
  assert.equal(harness().get('aiPrune').checked, false, 'cleanup is off by default');
  assert.equal(harness(configured).get('aiPrune').checked, false);
  assert.equal(harness({ ...configured, prune: true }).get('aiPrune').checked, true);
  assert.equal(harness({ ...configured, prune: 'yes' }).get('aiPrune').checked, false);
  let calls = 0;
  const huge = 'z'.repeat(24000);
  const h = harness({ ...configured, mode: 'tools', contextTokens: 20000, compressPercent: 50, prune: false }, async options => options.toolChoice === 'none' ? { content: '摘要' } : ++calls === 1 ? {
    content: '', tool_calls: [{ id: 'call-1', function: { name: 'edit_canvas', arguments: JSON.stringify({ operations: [], note: huge }) } }],
  } : { content: '完成' }, () => ({ big: huge }));
  await h.send('first');await h.send('second');await h.send('third');
  assert.equal(compactions(h).length, 1);
  assert.doesNotMatch(h.notices(), /已清理较早/);
  assert.match(h.calls.at(-1).messages[1].content, /^（系统交接）/);
  assert.match(h.get('aiContextUsage').title, /^(?!.*先清理).*把较早的对话压缩为摘要/);
  h.get('aiPrune').checked = true;h.get('aiPrune').emit('input');
  assert.equal(JSON.parse(h.stored.get(storageKey)).prune, true);
});

const reasoningRejection = supported => { const error = Error('接口不支持当前的思考强度设置。'); error.code = 'REASONING_UNSUPPORTED'; error.supported = supported; return error; };
const dialogAction = (dialog, label) => dialog.args[2].find(action => action.label === label);
const dialogInput = dialog => dialog.args[1].children.find(child => child.id === 'aiReasoningFix');

test('reasoning effort is a free-form saved setting, empty by default and validated', async () => {
  assert.equal(harness().get('aiReasoning').value, '');
  assert.equal(harness({ ...configured, reasoningEffort: 'xhigh' }).get('aiReasoning').value, 'xhigh');
  for (const reasoningEffort of [7, 'high!', 'x'.repeat(33)]) assert.equal(harness({ ...configured, reasoningEffort }).get('aiReasoning').value, '');
  const h = harness(configured);
  await h.send('a');assert.equal(h.calls[0].config.reasoningEffort, '');
  h.get('aiReasoning').value = '  high ';h.get('aiReasoning').emit('input');
  assert.equal(JSON.parse(h.stored.get(storageKey)).reasoningEffort, 'high');
  assert.match(h.get('aiModelBadge').textContent, /思考 high/);
  await h.send('b');assert.equal(h.calls[1].config.reasoningEffort, 'high');
  h.get('aiReasoning').value = 'high effort';h.get('aiReasoning').emit('input');
  assert.match(h.get('aiSettingsStatus').textContent, /字母、数字、下划线或横线/);
  await h.send('c');assert.equal(h.calls.length, 2, 'an invalid value blocks sending');
  assert.equal(JSON.parse(h.stored.get(storageKey)).reasoningEffort, 'high');
});

test('a rejected reasoning effort opens a dialog to change the value and resend the same message', async () => {
  const h = harness({ ...configured, reasoningEffort: 'xhigh' }, async options => { if (options.config.reasoningEffort === 'xhigh') throw reasoningRejection(['low', 'medium', 'high']); return { content: '完成' }; });
  await h.send('画三个节点');
  assert.equal(h.dialogs.length, 1);
  const [dialog] = h.dialogs;
  assert.equal(dialog.args[0], '思考强度不受支持');
  assert.match(dialog.args[1].children[0].textContent, /不接受思考强度「xhigh」/);
  assert.deepEqual(Array.from(dialog.args[1].children[1].children.slice(1), chip => chip.textContent), ['low', 'medium', 'high']);
  assert.deepEqual(Array.from(dialog.args[2], action => action.label), ['取消', '关闭思考强度并发送', '使用此值重新发送']);
  assert.match(h.notices(), /接口不接受思考强度「xhigh」，本条消息没有发送。接口提示支持：low、medium、high/);
  assert.equal(h.get('aiStatus').textContent, '思考强度不受支持');
  dialogInput(dialog).value = 'bad value';await dialogAction(dialog, '使用此值重新发送').onClick();
  assert.equal(dialog.closed, false);assert.equal(h.calls.length, 1);
  dialog.args[1].children[1].children[3].onclick();
  assert.equal(dialogInput(dialog).value, 'high', 'a suggested value fills the input');
  await dialogAction(dialog, '使用此值重新发送').onClick();
  assert.equal(dialog.closed, true);
  assert.equal(h.calls.length, 2);assert.equal(h.calls[1].config.reasoningEffort, 'high');
  assert.deepEqual(userTexts(h.calls[1]), ['画三个节点'], 'the failed turn is not repeated in the context');
  assert.equal(h.get('aiReasoning').value, 'high');assert.equal(JSON.parse(h.stored.get(storageKey)).reasoningEffort, 'high');
});

test('the dialog can switch reasoning effort off; dismissing it leaves a button to reopen it', async () => {
  const h = harness({ ...configured, reasoningEffort: 'max' }, async options => { if (options.config.reasoningEffort) throw reasoningRejection([]); return { content: '完成' }; });
  await h.send('改成蓝色');
  const [dialog] = h.dialogs;
  assert.equal(dialog.args[1].children.some(child => child.className === 'ai-reasoning-options'), false, 'no suggestions without a hint from the API');
  await dialogAction(dialog, '取消').onClick();
  assert.equal(dialog.closed, true);assert.equal(h.calls.length, 1);
  await findButton(h, '修改思考强度').onclick();
  const reopened = h.dialogs[1];
  await dialogAction(reopened, '关闭思考强度并发送').onClick();
  assert.equal(h.calls.length, 2);assert.equal(h.calls[1].config.reasoningEffort, '');
  assert.equal(JSON.parse(h.stored.get(storageKey)).reasoningEffort, '');
  assert.deepEqual(userTexts(h.calls[1]), ['改成蓝色']);
});

test('a reasoning rejection during compaction goes to the dialog instead of dropping history', async () => {
  const h = harness({ ...configured, contextTokens: 20000, compressPercent: 50 }, async options => {
    if (options.config.reasoningEffort === 'xhigh') throw reasoningRejection(['high']);
    return options.messages.at(-1).content.includes?.('请暂停当前任务') ? { content: '摘要' } : { content: '完成' };
  });
  const big = n => `turn-${n} ` + 'x'.repeat(16000);
  await h.send(big(1));await h.send(big(2));
  h.get('aiReasoning').value = 'xhigh';h.get('aiReasoning').emit('input');
  await h.send(big(3));
  assert.equal(h.dialogs.length, 1);assert.doesNotMatch(h.notices(), /压缩失败/);
  dialogInput(h.dialogs[0]).value = 'high';await dialogAction(h.dialogs[0], '使用此值重新发送').onClick();
  assert.match(h.calls.at(-1).messages[1].content, /^（系统交接）/);
});

test('streaming follows the chat only while the reader stays at the bottom', async () => {
  let progress, finish;
  let calls = 0;
  const h = harness(configured, options => { progress = options.onProgress; return ++calls === 1 ? new Promise(resolve => { finish = resolve; }) : Promise.resolve({ content: '完成' }); });
  const log = h.get('aiMessages'), jumps = [];
  Object.assign(log, { scrollHeight: 1000, clientHeight: 400, scrollTop: 600, scrollTo({ top, behavior }) { jumps.push(behavior); this.scrollTop = Math.min(top, this.scrollHeight - this.clientHeight); } });
  const grow = () => { log.scrollHeight += 50; };
  const sending = h.send('画图');
  assert.ok(jumps.length > 0 && jumps.every(behavior => behavior === 'instant'), 'sending scrolls to the newest message without smooth animation');
  jumps.length = 0;
  grow(); progress({ type: 'reasoning', text: '思考' }); assert.equal(jumps.length, 1, 'at the bottom: follow the thinking output');
  log.scrollTop = 100; log.emit('scroll');
  for (let n = 0; n < 20; n++) { grow(); progress({ type: 'reasoning', text: '思考'.repeat(n + 2) }); }
  assert.equal(jumps.length, 1, 'after scrolling up, streamed thinking never pulls the reader back');
  assert.equal(log.scrollTop, 100);
  log.scrollTop = log.scrollHeight - log.clientHeight - 20; log.emit('scroll');
  grow(); progress({ type: 'reasoning', text: '思考'.repeat(30) }); assert.equal(jumps.length, 2, 'back near the bottom: following resumes');
  finish({ content: '完成' }); await sending;
  log.scrollTop = 0; log.emit('scroll'); jumps.length = 0;
  await h.send('下一条'); assert.ok(jumps.length > 0, 'sending a new message re-attaches to the bottom');
});

test('a direct 403 while chatting suggests the local relay and offers a button to set it up', async () => {
  let opened = 0;
  const forbidden = () => { const error = Error('API 请求失败（HTTP 403）。请检查 API Key 及访问权限；部分服务商即使允许跨域，也会拒绝浏览器直连，可尝试改用本地转发（中转）方式。'); error.code = 'DIRECT_FORBIDDEN'; return error; };
  const h = harness(configured, async () => { throw forbidden(); }, undefined, undefined, { openRelayHelp: () => opened++ });
  await h.send('画图');
  assert.match(h.notices(), /HTTP 403.*可尝试改用本地转发（中转）方式/);
  findButton(h, '尝试本地转发（中转）').onclick();
  assert.equal(opened, 1);assert.equal(h.get('aiConnection').value, 'local');
  assert.ok(findButton(h, '重新发送这条消息'), 'the message can still be resent');
});

const normalModels = require('../normal_models.js');
const presetFile = JSON.stringify(normalModels);
const presetFetch = (text = presetFile, ok = true) => ok ? JSON.parse(text) : undefined;
const settle = () => new Promise(resolve => setImmediate(resolve));
const optionTexts = h => h.get('aiModelPreset').children.map(option => option.textContent);

test('normal_models.js lists the common models with their documented parameters', () => {
  const data = JSON.parse(presetFile);
  assert.deepEqual(data.models.map(m => m.id), ['gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna', 'deepseek-flash']);
  for (const m of data.models) {
    assert.equal(typeof m.name, 'string');assert.ok(Number.isInteger(m.contextTokens));
    assert.equal(typeof m.toolCalls, 'boolean');assert.equal(typeof m.vision, 'boolean');assert.ok(['chat', 'responses'].includes(m.protocol));
    assert.equal(typeof m.reasoningEffort, 'string');
  }
  const gpt = data.models.filter(m => m.provider === 'OpenAI');
  assert.ok(gpt.every(m => m.protocol === 'responses'), 'GPT-6 tool calling needs Responses');
  assert.ok(gpt.every(m => m.contextTokens === 272000 && m.maxContextTokens === 1050000), 'default context is the tier without long-context pricing');
  assert.deepEqual(Object.fromEntries(gpt.map(m => [m.id, m.reasoningEfforts.join('/')])), {
    'gpt-6.2-astra': 'low/medium/high/xhigh/max/ultra', 'gpt-6.2-sol': 'low/medium/high/xhigh/max/ultra',
    'gpt-6.1-terra': 'low/medium/high/xhigh/max/ultra', 'gpt-6-luna': 'low/medium/high/xhigh/max' });
  const deepseek = data.models.at(-1);
  assert.deepEqual([deepseek.protocol, deepseek.contextTokens, deepseek.reasoningEffort, deepseek.reasoningEfforts], ['chat', 1048576, 'high', ['low', 'high', 'max']]);
});

test('picking a common model applies it as a template; edits are flagged and can be restored', async () => {
  const h = harness(configured, undefined, undefined, undefined, { models: presetFetch() });
  await settle();
  assert.deepEqual(optionTexts(h), ['自定义', 'GPT-6.2 Astra · OpenAI', 'GPT-6.2 Sol · OpenAI', 'GPT-6.1 Terra · OpenAI', 'GPT-6 Luna · OpenAI', 'DeepSeek V4.1 Flash · DeepSeek']);
  assert.equal(h.get('aiModelPreset').value, '', 'an unknown model name is custom');
  assert.match(h.get('aiModelPresetInfo').children.join('') || h.get('aiModelPresetInfo').textContent, /自定义/);
  h.get('aiModelPreset').value = 'gpt-6.2-sol';h.get('aiModelPreset').emit('change');
  assert.equal(h.get('aiModel').value, 'gpt-6.2-sol');assert.equal(h.get('aiContextTokens').value, '272000');
  assert.equal(h.get('aiProtocol').value, 'responses');assert.equal(h.get('aiMode').value, 'tools');
  assert.equal(h.get('aiVision').checked, true);assert.equal(h.get('aiReasoning').value, 'medium');
  const saved = JSON.parse(h.stored.get(storageKey));
  assert.deepEqual([saved.model, saved.protocol, saved.mode, saved.vision, saved.reasoningEffort, saved.contextTokens, saved.modelPreset], ['gpt-6.2-sol', 'responses', 'tools', true, 'medium', 272000, 'gpt-6.2-sol']);
  assert.match(h.get('aiModelPresetInfo').children[0], /上下文 272k（最大 1\.05M） · 工具调用支持 · 图片支持 · 默认思考 medium（可选 low \/ medium \/ high \/ xhigh \/ max \/ ultra） · Responses API/);
  assert.match(h.get('aiModelBadge').textContent, /gpt-6\.2-sol · 文字 \+ 图片 · 思考 medium · Responses/);
  // Use the template, then customize: a different effort and context.
  h.get('aiReasoning').value = 'high';h.get('aiReasoning').emit('input');
  h.get('aiContextTokens').value = '400000';h.get('aiContextTokens').emit('input');
  assert.equal(h.get('aiModelPreset').value, 'gpt-6.2-sol');
  assert.ok(optionTexts(h).includes('GPT-6.2 Sol · OpenAI（已修改）'));
  const info = h.get('aiModelPresetInfo').children;
  assert.match(info[1].textContent, /已基于此模板修改：上下文大小、思考强度/);
  await h.send('画图');
  assert.equal(h.calls[0].config.protocol, 'responses');assert.equal(h.calls[0].config.reasoningEffort, 'high');assert.equal(h.calls[0].config.contextTokens, 400000);
  info[2].onclick();
  assert.equal(h.get('aiReasoning').value, 'medium');assert.equal(h.get('aiContextTokens').value, '272000');
  assert.ok(!optionTexts(h).some(text => text.includes('已修改')));
  // A renamed model stays "based on" the template; choosing 自定义 detaches it even with a matching name.
  h.get('aiModel').value = 'gpt-6.2-sol-2026-11-01';h.get('aiModel').emit('input');
  assert.equal(h.get('aiModelPreset').value, 'gpt-6.2-sol');assert.match(h.get('aiModelPresetInfo').children[1].textContent, /模型名/);
  h.get('aiModel').value = 'gpt-6.2-sol';h.get('aiModel').emit('input');
  h.get('aiModelPreset').value = '';h.get('aiModelPreset').emit('change');
  assert.equal(h.get('aiModelPreset').value, '');assert.equal(JSON.parse(h.stored.get(storageKey)).modelPreset, 'custom');
  assert.equal(h.get('aiModel').value, 'gpt-6.2-sol', 'custom keeps the current values');
});

test('older settings match a preset by model name; invalid entries and an unreadable list fall back to custom', async () => {
  const matched = harness({ ...configured, model: 'deepseek-flash' }, undefined, undefined, undefined, { models: presetFetch() });
  await settle();
  assert.equal(matched.get('aiModelPreset').value, 'deepseek-flash');
  assert.match(matched.get('aiModelPresetInfo').children[1].textContent, /上下文大小、修改方式、图片输入、思考强度/, 'the saved values differ from the template');
  const broken = JSON.stringify({ models: [{ id: 'ok-model', name: 'OK', protocol: 'chat', contextTokens: 8000, toolCalls: false, vision: false, reasoningEffort: '' }, { id: 'bad model', name: 'x', protocol: 'chat', contextTokens: 8000, toolCalls: true, vision: true, reasoningEffort: '' }, { id: 'bad2', name: 'y', protocol: 'grpc', contextTokens: 8000, toolCalls: true, vision: true, reasoningEffort: '' }, { id: 'ok-model', name: 'dup', protocol: 'chat', contextTokens: 8000, toolCalls: true, vision: true, reasoningEffort: '' }] });
  const filtered = harness(configured, undefined, undefined, undefined, { models: presetFetch(broken) });
  await settle();
  assert.deepEqual(optionTexts(filtered), ['自定义', 'OK']);
  filtered.get('aiModelPreset').value = 'ok-model';filtered.get('aiModelPreset').emit('change');
  assert.equal(filtered.get('aiMode').value, 'json', 'no tool calls: the template uses the 通用 mode');assert.equal(filtered.get('aiVision').checked, false);assert.equal(filtered.get('aiReasoning').value, '');
  const missing = harness(configured, undefined, undefined, undefined, { models: presetFetch('{}', false) });
  await settle();
  assert.equal(missing.get('aiModelPreset').disabled, true);assert.match(missing.get('aiModelPresetInfo').textContent, /未能载入 normal_models\.js/);
  const absent = harness(configured);
  await settle();
  assert.match(absent.get('aiModelPresetInfo').textContent, /未能载入/);
});

test('protocol is a saved setting and pruning never leaks bookkeeping fields into requests', async () => {
  assert.equal(harness().get('aiProtocol').value, 'chat');
  assert.equal(harness({ ...configured, protocol: 'responses' }).get('aiProtocol').value, 'responses');
  assert.equal(harness({ ...configured, protocol: 'grpc' }).get('aiProtocol').value, 'chat');
  let calls = 0;
  const huge = 'z'.repeat(22000), later = n => `${n} ` + 'y'.repeat(2400);
  const h = harness({ ...configured, mode: 'tools', contextTokens: 20000, compressPercent: 60, prune: true, protocol: 'responses' }, async () => {
    const reply = ++calls === 1 ? { content: '', tool_calls: [{ id: 'call-1', function: { name: 'edit_canvas', arguments: JSON.stringify({ operations: [], note: huge }) } }] } : { content: '完成' };
    if (calls === 1) {
      Object.defineProperty(reply, 'responsesOutput', { value: [{ type: 'reasoning', id: 'rs', summary: [], encrypted_content: 'ENC' }], configurable: true });
      Object.defineProperty(reply, 'reasoningContent', { value: 'z'.repeat(400), configurable: true });
    }
    return reply;
  }, () => ({ big: huge }));
  await h.send('first');await h.send(later('second'));await h.send(later('third'));
  assert.match(h.notices(), /已清理较早 1 轮对话/);
  const firstReply = h.calls.at(-1).messages.find(message => message.tool_calls);
  assert.equal(firstReply.responsesOutput, undefined, 'a pruned reply is no longer replayed from raw Responses items');
  assert.equal(firstReply.reasoningContent, '（较早的思考内容已省略）');
  assert.ok(h.calls.every(call => call.messages.every(message => !Object.keys(message).includes('pruned'))));
});

const protocolKey = 'flowsketch-ai-protocol-notice-v1';
test('older GPT-6.2 settings on Chat Completions with tools get a one-time hint to switch to Responses', async () => {
  const old = { ...configured, model: 'gpt-6.2-sol', mode: 'tools', contextTokens: 128000 };
  const h = harness(old, undefined, undefined, undefined, { models: presetFetch() });
  assert.equal(h.get('aiProtocolNotice').hidden, false, 'the script-loaded model list is available immediately');
  assert.equal(h.get('aiProtocolNoticeTitle').textContent, '「GPT-6.2 Sol」调用工具需要 Responses API');
  assert.match(h.get('aiProtocolNoticeText').textContent, /Chat Completions 下不支持工具调用/);
  assert.equal(h.get('aiProtocolEffort').hidden, true);
  assert.equal(h.get('aiBtn').classList.contains('ai-notice'), true);
  assert.equal(h.get('aiProtocol').value, 'chat', 'nothing changes until the user chooses');
  h.get('aiProtocolSwitch').onclick();
  assert.equal(h.get('aiProtocolNotice').hidden, true);assert.equal(h.get('aiBtn').classList.contains('ai-notice'), false);
  const saved = JSON.parse(h.stored.get(storageKey));
  assert.deepEqual([saved.protocol, saved.mode, saved.model], ['responses', 'tools', 'gpt-6.2-sol']);
  assert.deepEqual(JSON.parse(h.stored.get(protocolKey)), ['gpt-6.2-sol']);
  // Shown once per model: switching back by hand later does not bring it back.
  h.get('aiProtocol').value = 'chat';h.get('aiProtocol').emit('input');
  assert.equal(h.get('aiProtocolNotice').hidden, true);
  const reloaded = harness(old, undefined, undefined, undefined, { models: presetFetch(), storage: [[protocolKey, h.stored.get(protocolKey)]] });
  await settle();
  assert.equal(reloaded.get('aiProtocolNotice').hidden, true);
});

test('the hint offers the 通用 mode or dismissal, and covers Luna only when its effort is not none', async () => {
  const json = harness({ ...configured, model: 'gpt-6.1-terra', mode: 'tools' }, undefined, undefined, undefined, { models: presetFetch() });
  await settle();
  json.get('aiProtocolJson').onclick();
  assert.equal(json.get('aiMode').value, 'json');assert.equal(JSON.parse(json.stored.get(storageKey)).protocol, 'chat');
  assert.equal(json.get('aiProtocolNotice').hidden, true);
  const dismissed = harness({ ...configured, model: 'gpt-6.2-astra', mode: 'tools' }, undefined, undefined, undefined, { models: presetFetch() });
  await settle();
  dismissed.get('aiProtocolDismiss').onclick();
  assert.equal(dismissed.get('aiProtocolNotice').hidden, true);assert.equal(dismissed.get('aiMode').value, 'tools');
  assert.deepEqual(JSON.parse(dismissed.stored.get(protocolKey)), ['gpt-6.2-astra']);
  const luna = harness({ ...configured, model: 'gpt-6-luna', mode: 'tools', reasoningEffort: 'medium' }, undefined, undefined, undefined, { models: presetFetch() });
  await settle();
  assert.equal(luna.get('aiProtocolNotice').hidden, false);
  assert.match(luna.get('aiProtocolNoticeText').textContent, /只有思考强度为 none 时才能调用工具/);
  assert.equal(luna.get('aiProtocolEffort').hidden, false);assert.equal(luna.get('aiProtocolEffort').textContent, '思考强度改为 none');
  luna.get('aiProtocolEffort').onclick();
  assert.equal(luna.get('aiReasoning').value, 'none');assert.equal(luna.get('aiProtocolNotice').hidden, true);
  for (const settings of [{ model: 'gpt-6-luna', mode: 'tools', reasoningEffort: 'none' }, { model: 'gpt-6.2-sol', mode: 'json' }, { model: 'gpt-6.2-sol', mode: 'tools', protocol: 'responses' }, { model: 'deepseek-flash', mode: 'tools' }, { model: 'my-model', mode: 'tools' }]) {
    const h = harness({ ...configured, ...settings }, undefined, undefined, undefined, { models: presetFetch() });
    await settle();
    assert.equal(h.get('aiProtocolNotice').hidden, true, JSON.stringify(settings));
  }
  const unreadable = harness({ ...configured, model: 'gpt-6.2-sol', mode: 'tools', contextTokens: 128000 });
  await settle();
  assert.equal(unreadable.get('aiProtocolNotice').hidden, true, 'no model list: no guess');
});

const choiceOptions = h => h.get('aiReasoningChoice').children.map(option => [option.value, option.textContent]);
test('思考强度 is a dropdown of the preset levels with the default marked; 自定义 reveals a free text box', async () => {
  const h = harness(configured, undefined, undefined, undefined, { models: presetFetch() });
  assert.deepEqual(choiceOptions(h).map(([value]) => value), ['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', '__custom'], 'common levels for a custom model');
  assert.equal(h.get('aiReasoningChoice').value, '');assert.equal(h.get('aiReasoning').hidden, true);
  h.get('aiModelPreset').value = 'gpt-6.2-sol';h.get('aiModelPreset').emit('change');
  assert.deepEqual(choiceOptions(h), [['', '不发送（按模型默认）'], ['low', 'low'], ['medium', 'medium（默认）'], ['high', 'high'], ['xhigh', 'xhigh'], ['max', 'max'], ['ultra', 'ultra'], ['__custom', '自定义…']]);
  assert.equal(h.get('aiReasoningChoice').value, 'medium');
  for (const level of ['low', 'xhigh', 'ultra', '']) {
    h.get('aiReasoningChoice').value = level;h.get('aiReasoningChoice').emit('change');
    assert.equal(JSON.parse(h.stored.get(storageKey)).reasoningEffort, level);assert.equal(h.get('aiReasoningChoice').value, level);
  }
  h.get('aiReasoningChoice').value = '__custom';h.get('aiReasoningChoice').emit('change');
  assert.equal(h.get('aiReasoning').hidden, false);assert.equal(h.get('aiReasoningChoice').value, '__custom');
  h.get('aiReasoning').value = 'turbo';h.get('aiReasoning').emit('input');
  assert.equal(JSON.parse(h.stored.get(storageKey)).reasoningEffort, 'turbo');assert.equal(h.get('aiReasoningChoice').value, '__custom');
  h.get('aiReasoningChoice').value = 'high';h.get('aiReasoningChoice').emit('change');
  assert.equal(h.get('aiReasoning').hidden, true);assert.equal(h.get('aiReasoning').value, 'high');
  const deepseek = harness({ ...configured, model: 'deepseek-flash', reasoningEffort: 'high' }, undefined, undefined, undefined, { models: presetFetch() });
  assert.deepEqual(choiceOptions(deepseek).map(([value, text]) => text), ['不发送（按模型默认）', 'low', 'high（默认）', 'max', '自定义…']);
  const unusual = harness({ ...configured, model: 'gpt-6.2-astra', reasoningEffort: 'none' }, undefined, undefined, undefined, { models: presetFetch() });
  assert.equal(unusual.get('aiReasoningChoice').value, '__custom', 'a saved value outside the list shows as custom');
  assert.equal(unusual.get('aiReasoning').hidden, false);assert.equal(unusual.get('aiReasoning').value, 'none');
});

test('the opening screenshot is sent on a new conversation and after compaction, not on every message', async () => {
  let captures = 0;
  const big = n => `turn-${n} ` + 'x'.repeat(16000);
  const h = harness({ ...configured, vision: true, contextTokens: 20000, compressPercent: 50 }, async options => options.messages.at(-1).content.includes?.('请暂停当前任务') ? { content: '摘要' } : { content: '完成' }, () => ({}), [100, 100], { capture: async () => fakeScreenshot(++captures), snapshot: () => ({ elements: [{ id: 'a' }], selection: [] }) });
  await h.send('first');assert.equal(captures, 1);
  await h.send('second');await h.send('third');assert.equal(captures, 1, 'later messages rely on the cached screenshot and structure data');
  h.get('aiClear').onclick();await h.send('new conversation');assert.equal(captures, 2);
  await h.send(big(1));await h.send(big(2));assert.equal(captures, 2);
  await h.send(big(3));
  const compacted = h.calls.at(-1).messages;
  assert.match(compacted[1].content, /^（系统交接）/);
  assert.equal(captures, 2, 'compaction happens inside this send, after its opening check');
  await h.send('after compaction');
  assert.equal(captures, 3, 'the first message after compaction sends a fresh screenshot');
  assert.ok(transmittedImages(h.calls.at(-1).messages).includes(fakeScreenshot(3).url));
});

test('explicitly targeted elements still get a regional opening view on later messages', async () => {
  let captures = 0;
  const h = harness({ ...configured, vision: true }, async () => ({ content: '完成' }), () => ({}), [100, 100], { capture: async () => fakeScreenshot(++captures), snapshot: () => ({ elements: [{ id: 'a' }], selection: ['a'] }) });
  await h.send('first');await h.send('second');assert.equal(captures, 1);
  h.get('aiSendSelection').onclick();await h.send('只调整这个');
  assert.equal(captures, 2);assert.deepEqual(Array.from(h.captures.at(-1)[1].elementIds), ['a']);
});

test('Codex-style: a turn that fills the context is compacted with its progress and continues', async () => {
  const huge = 'z'.repeat(20000);
  let round = 0;
  const h = harness({ ...configured, mode: 'tools', contextTokens: 20000, compressPercent: 50 }, async options => {
    if (options.messages.at(-1).content?.includes?.('请暂停当前任务')) return { content: '## 已完成\n- 画了两批节点\n## 下一步\n- 加连线' };
    round++;
    return round <= 2 ? { content: `第 ${round} 批`, tool_calls: [{ id: 'call-' + round, function: { name: 'edit_canvas', arguments: JSON.stringify({ operations: [], note: huge }) } }] } : { content: '全部完成' };
  }, () => ({ ok: true }));
  await h.send('画一张很大的流程图');
  const [summary] = compactions(h);
  assert.ok(summary, 'the turn in progress is summarized');
  assert.match(summary.messages.at(-1).content, /最后一条用户请求还在进行中/);
  assert.ok(summary.messages.some(m => m.role === 'tool'), 'the summary request includes this turn\'s tool rounds (cached prefix)');
  const after = h.calls.at(-1).messages;
  assert.match(after[1].content, /^（系统交接）[\s\S]*1\. 画一张很大的流程图[\s\S]*## 交接摘要\n## 已完成/);
  assert.match(after[2].content, /（系统续接）本轮对话已压缩为上方的交接摘要[\s\S]*用户的这条请求：画一张很大的流程图$/);
  assert.equal(after.length, 3, 'the earlier tool rounds are gone from the context');
  assert.equal(h.applications.length, 2);
  assert.match(h.notices(), /上下文已满：已将此前对话连同本轮进度压缩为交接摘要/);
  assert.equal(h.get('aiStatus').textContent, '已应用 2 批修改');
  // The next message continues from the bridge, without repeating the continuation request.
  await h.send('再加一个标题');
  assert.deepEqual(userTexts(h.calls.at(-1)).slice(2), ['再加一个标题']);
});
