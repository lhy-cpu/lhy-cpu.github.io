const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '../assets/js/ai-client.js'), 'utf8');
function client(fetch) {
  const context = { window: {}, fetch, URL, TextEncoder, TextDecoder, Error };
  vm.runInNewContext(source, context);
  return context.window.FlowSketchAIClient;
}
const config = { apiUrl: 'https://api.example/v1', key: 'secret-key', model: 'model', stream: false, mode: 'text', timeoutSeconds: 600, contextTokens: 128000, compressPercent: 80 };
function request(api, overrides = {}) { return api.complete({ config: { ...config, ...overrides.config }, messages: [], ...overrides }); }
function wire(content = '你好', finish = 'stop', toolCalls) {
  return { choices: [{ message: { role: 'assistant', content, ...(toolCalls ? { tool_calls: toolCalls } : {}) }, finish_reason: finish }] };
}
function json(value) { return new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } }); }
function event(delta, reason = null) { return 'data: ' + JSON.stringify({ choices: [{ index: 0, delta, finish_reason: reason }] }) + '\r\n\r\n'; }
function stream(text, sizes = [1]) {
  const bytes = new TextEncoder().encode(text);
  let position = 0, count = 0;
  return new Response(new ReadableStream({ pull(controller) {
    if (position === bytes.length) return controller.close();
    const next = Math.min(bytes.length, position + sizes[count++ % sizes.length]);
    controller.enqueue(bytes.slice(position, next)); position = next;
  } }), { headers: { 'Content-Type': 'text/event-stream' } });
}
function streamRequest(api, options = {}) { return api.complete({ config: { ...config, stream: true }, messages: [], ...options }); }
function plain(value) { return JSON.parse(JSON.stringify(value)); }
function persistentStream(payload) {
  let cancelled = false;
  const bytes = typeof payload === 'string' ? new TextEncoder().encode(payload) : payload;
  const response = new Response(new ReadableStream({
    start(controller) { controller.enqueue(bytes); },
    cancel() { cancelled = true; return new Promise(() => {}); },
  }), { headers: { 'Content-Type': 'text/event-stream' } });
  return { response, get cancelled() { return cancelled; } };
}
async function promptly(promise) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Completion waited for transport EOF or cancellation')), 1000);
    })]);
  } finally { clearTimeout(timer); }
}

test('endpoint normalization and prohibited components', () => {
  const api = client();
  for (const [input, expected] of [
    ['https://api.example', 'https://api.example/v1/chat/completions'],
    ['https://api.example/', 'https://api.example/v1/chat/completions'],
    ['http://localhost:8000/v1/', 'http://localhost:8000/v1/chat/completions'],
    ['https://api.example/custom', 'https://api.example/custom/chat/completions'],
    ['https://api.example/v1/chat/completions/', 'https://api.example/v1/chat/completions'],
  ]) assert.equal(api.endpoint(input), expected);
  for (const input of ['no-url', 'file:///a', 'https://u:p@host', 'https://host/?key=secret', 'https://host/#secret', 'https://host/?', 'https://host/#']) assert.throws(() => api.endpoint(input));
});

test('JSON result and safe fetch options, tool mode gated', async () => {
  const seen = [];
  const api = client(async (url, options) => { seen.push({ url, ...options }); return json(wire()); });
  assert.deepEqual(plain(await request(api)), { role: 'assistant', content: '你好' });
  assert.equal(seen[0].credentials, 'omit');
  assert.equal(seen[0].referrerPolicy, 'no-referrer');
  assert.equal(seen[0].redirect, 'error');
  assert.equal(seen[0].headers.Authorization, 'Bearer secret-key');
  assert.equal(JSON.parse(seen[0].body).stream, false);
  assert.equal('tools' in JSON.parse(seen[0].body), false);
  assert.equal('timeoutSeconds' in JSON.parse(seen[0].body), false);
  assert.equal('contextTokens' in JSON.parse(seen[0].body), false);
  const tools = [{ type: 'function', function: { name: 'draw' } }];
  await api.complete({ config: { ...config, mode: 'tools', key: '' }, messages: [], tools });
  assert.deepEqual(JSON.parse(seen[1].body).tools, tools);
  assert.equal(JSON.parse(seen[1].body).tool_choice, 'auto');
  assert.equal('Authorization' in seen[1].headers, false);
});

test('JSON tool response and no wire metadata', async () => {
  const calls = [{ id: 'call_a', type: 'function', function: { name: 'draw', arguments: '{"x":1}' } }];
  const api = client(async () => json(wire(null, 'tool_calls', calls)));
  assert.deepEqual(plain(await request(api)), { role: 'assistant', content: null, tool_calls: calls });
});

test('SSE UTF-8 split bytes, CRLF split, multi data lines, usage and content callbacks', async () => {
  const first = 'data: {"choices":\r\ndata: [{"index":0,"delta":{"role":"assistant","content":"你好"},"finish_reason":null}]}\r\n\r\n';
  const payload = ': keepalive\r\n\r\n' + first + event({ content: '世界' }) + event({}, 'stop') + 'data: {"choices":[],"usage":{"total_tokens":9}}\r\n\r\ndata: [DONE]\r\n\r\n';
  const deltas = [];
  const result = await streamRequest(client(async () => stream(payload, [1, 2, 3, 7])), { onDelta: (part, full) => deltas.push([part, full]) });
  assert.deepEqual(plain(result), { role: 'assistant', content: '你好世界' });
  assert.deepEqual(deltas, [['你好', '你好'], ['世界', '你好世界']]);
});

test('SSE indexed tool fragments aggregate in index order and only content calls back', async () => {
  const payload = event({ role: 'assistant', tool_calls: [{ index: 1, id: 'call_b', type: 'function', function: { name: 'mov', arguments: '{' } }, { index: 0, id: 'call_a', type: 'function', function: { name: 'dr', arguments: '{"x":' } }] })
    + event({ tool_calls: [{ index: 0, function: { name: 'aw', arguments: '1}' } }, { index: 1, function: { name: 'e', arguments: '}' } }] })
    + event({}, 'tool_calls') + 'data: [DONE]\n\n';
  const deltas = [];
  const result = await streamRequest(client(async () => stream(payload)), { onDelta: (...args) => deltas.push(args) });
  assert.deepEqual(plain(result), { role: 'assistant', content: null, tool_calls: [
    { id: 'call_a', type: 'function', function: { name: 'draw', arguments: '{"x":1}' } },
    { id: 'call_b', type: 'function', function: { name: 'move', arguments: '{}' } },
  ] });
  assert.deepEqual(deltas, []);
});

test('SSE DONE completes and cancels a persistent body without waiting for cleanup', async () => {
  const connection = persistentStream(event({ content: '完成' }) + event({}, 'stop') + 'data: [DONE]\n\n: keepalive\n');
  const result = await promptly(streamRequest(client(async () => connection.response)));
  assert.deepEqual(plain(result), { role: 'assistant', content: '完成' });
  assert.equal(connection.cancelled, true);
  assert.equal(connection.response.body.locked, false);
});

test('persistent SSE still rejects invalid finishes and buffered data after DONE', async () => {
  const done = 'data: [DONE]\n\n';
  for (const [payload, message] of [
    [event({ content: 'partial' }) + done, /缺少结束标记/],
    [event({}, 'length') + done, /长度限制/],
    [event({}, 'content_filter') + done, /内容过滤/],
    [event({}, 'tool_calls') + done, /工具调用缺失/],
    [event({ tool_calls: [{ index: 0, function: { name: 'draw', arguments: '{}' } }] }, 'tool_calls') + done, /工具调用不完整/],
    [event({}, 'stop') + done + 'data: {}\n\n', /结束标记之后/],
    [event({}, 'stop') + done + 'data: {', /结束标记之后/],
    [event({}, 'stop') + done + 'event: error', /错误事件/],
  ]) {
    const connection = persistentStream(payload);
    await assert.rejects(promptly(streamRequest(client(async () => connection.response))), message);
    assert.equal(connection.cancelled, true);
    assert.equal(connection.response.body.locked, false);
  }
});

test('persistent SSE validates UTF-8 and byte limit of the complete buffered chunk', async () => {
  const prefix = new TextEncoder().encode(event({}, 'stop') + 'data: [DONE]\n\n');
  const partialUTF8 = new Uint8Array(prefix.length + 1);
  partialUTF8.set(prefix); partialUTF8[prefix.length] = 0xe4;
  const invalid = persistentStream(partialUTF8);
  await assert.rejects(promptly(streamRequest(client(async () => invalid.response))), /不完整的 UTF-8/);
  assert.equal(invalid.cancelled, true);
  const oversized = persistentStream(event({}, 'stop') + 'data: [DONE]\n\n:' + 'x'.repeat(100 * 1024 * 1024));
  await assert.rejects(promptly(streamRequest(client(async () => oversized.response))), /100MB/);
  assert.equal(oversized.cancelled, true);
});

test('rejects truncated SSE, errors and malformed protocol', async () => {
  for (const payload of [event({ content: 'partial' }), event({}, 'stop'), event({}) + 'data: [DONE]\n\n',
    'data: {"error":{"message":"secret-key"}}\n\n', 'event: error\ndata: {}\n\n', 'data: invalid\n\n',
    event({}, 'length') + 'data: [DONE]\n\n', event({}, 'content_filter') + 'data: [DONE]\n\n',
    event({ tool_calls: [{ index: 0, function: { name: 'draw', arguments: '{}' } }] }, 'tool_calls') + 'data: [DONE]\n\n',
    event({ tool_calls: [{ index: 100 }] }), event({}, 'stop') + 'data: [DONE]\n\ndata: {}\n\n',
  ]) await assert.rejects(streamRequest(client(async () => stream(payload, [65536]))), (error) => !error.message.includes('secret-key'));
});

test('rejects malformed JSON and interrupted completion reasons', async () => {
  for (const payload of [wire('partial', 'length'), wire('hidden', 'content_filter'), wire('partial', null), { error: { message: 'secret-key' } }, {}, wire([], 'stop'), wire(null, 'tool_calls', [])]) {
    await assert.rejects(request(client(async () => json(payload))), (error) => !error.message.includes('secret-key'));
  }
});

test('HTTP and network failures never echo credentials', async () => {
  for (const status of [401, 403, 404, 429, 500]) {
    await assert.rejects(request(client(async () => new Response('secret-key', { status }))), (error) => error.message.includes(String(status)) && !error.message.includes('secret-key'));
  }
  await assert.rejects(request(client(async () => { throw new Error('API secret-key connection error'); })), (error) => !error.message.includes('secret-key'));
});

test('initial fetch failure promptly explains likely CORS and points to the local relay safely', async () => {
  const api = client(async () => { throw new TypeError('Failed to fetch secret-key https://private.example/?token=private'); });
  await assert.rejects(promptly(request(api)), (error) => {
    assert.equal(error.code, 'NETWORK_OR_CORS');
    for (const text of ['最常见', 'CORS', '使用本地转发', '网络', 'HTTPS']) assert.ok(error.message.includes(text));
    for (const text of ['供应商', '当前网页来源', 'OPTIONS']) assert.equal(error.message.includes(text), false);
    assert.equal(error.message.includes('secret-key'), false);
    assert.equal(error.message.includes('private'), false);
    assert.equal(error.message.includes('Failed to fetch'), false);
    return true;
  });
});

test('transport failure while reading a response is not presented as CORS', async () => {
  for (const streaming of [false, true]) {
    const api = client(async () => new Response(new ReadableStream({
      start(controller) { controller.error(new TypeError('secret-key private upstream error')); },
    })));
    await assert.rejects(request(api, { config: { ...config, stream: streaming } }), (error) => {
      assert.match(error.message, /响应读取中断/);
      assert.equal(error.code, undefined);
      assert.equal(error.message.includes('CORS'), false);
      assert.equal(error.message.includes('secret-key'), false);
      return true;
    });
  }
});

test('abort signal forwarded and cancellation has safe message', async () => {
  const controller = new AbortController(); controller.abort();
  const api = client(async (_, options) => { assert.equal(options.signal, controller.signal); throw new DOMException('secret-key', 'AbortError'); });
  await assert.rejects(request(api, { signal: controller.signal }), (error) => {
    assert.match(error.message, /已取消或超时/);
    assert.equal(error.code, undefined);
    assert.equal(error.message.includes('CORS'), false);
    return true;
  });
});

test('response and tool argument size limits', async () => {
  await assert.rejects(request(client(async () => json(wire('x'.repeat(100 * 1024 * 1024))))), /100MB/);
  const calls = [{ id: 'a', type: 'function', function: { name: 'draw', arguments: 'x'.repeat(1024 * 1024 + 1) } }];
  await assert.rejects(request(client(async () => json(wire(null, 'tool_calls', calls)))), /1MB/);
  const payload = event({ tool_calls: [{ index: 0, id: 'a', function: { name: 'draw', arguments: 'x'.repeat(1024 * 1024 + 1) } }] }, 'tool_calls');
  await assert.rejects(streamRequest(client(async () => stream(payload, [65536]))), /1MB/);
});


test('invalid UTF-8 is rejected and incomplete indexed calls are rejected', async () => {
  const response = () => new Response(new Uint8Array([0xff, 0xfe]));
  await assert.rejects(streamRequest(client(async () => response())), /UTF-8/);
  await assert.rejects(request(client(async () => response())), /UTF-8/);
  const payload = event({ tool_calls: [{ index: 1, id: 'a', function: { name: 'draw', arguments: '{}' } }] }, 'tool_calls') + 'data: [DONE]\n\n';
  await assert.rejects(streamRequest(client(async () => stream(payload))), /序号不完整/);
  const calls = Array.from({ length: 101 }, (_, i) => ({ id: 'a' + i, type: 'function', function: { name: 'draw', arguments: '{}' } }));
  await assert.rejects(request(client(async () => json(wire(null, 'tool_calls', calls)))), /数量超过限制/);
});

test('relay URL validation prevents forwarding API credentials to a remote helper', () => {
  const api = client();
  assert.equal(api.relayEndpoint('http://127.0.0.1:18765/'), 'http://127.0.0.1:18765');
  assert.equal(api.relayEndpoint('http://localhost:1234'), 'http://localhost:1234');
  for (const value of ['https://127.0.0.1:18765', 'http://example.test:18765', 'http://192.168.1.1',
    'http://127.0.0.1.attacker.test', 'http://user:pass@localhost', 'http://localhost/proxy',
    'http://localhost/?', 'http://localhost/#', 'file:///tmp/socket']) assert.throws(() => api.relayEndpoint(value));
});

test('local forwarding separates upstream credentials, local token and model payload', async () => {
  const seen = [];
  const api = client(async (url, options) => { seen.push({ url, ...options }); return json(wire()); });
  const local = {...config, connection:'local', relayUrl:'http://127.0.0.1:18765', relayToken:'local-secret'};
  await api.complete({config:local,messages:[]});
  assert.equal(seen[0].url, 'http://127.0.0.1:18765/proxy');
  assert.equal(seen[0].headers['X-FlowSketch-Target'], 'https://api.example/v1/chat/completions');
  assert.equal(seen[0].headers['X-FlowSketch-Token'], 'local-secret');
  assert.equal(seen[0].headers.Authorization, 'Bearer secret-key');
  assert.equal(seen[0].targetAddressSpace, 'loopback');
  assert.equal(seen[0].credentials, 'omit');
  assert.equal(seen[0].redirect, 'error');
  assert.equal(seen[0].body.includes('secret'), false);
  await api.complete({config:{...local,connection:'direct'},messages:[]});
  assert.equal(seen[1].url, 'https://api.example/v1/chat/completions');
  assert.equal('X-FlowSketch-Token' in seen[1].headers, false);
  assert.equal('X-FlowSketch-Target' in seen[1].headers, false);
});

test('relay health probe sends only local token and checks service identity', async () => {
  const config = {relayUrl:'http://127.0.0.1:18765',relayToken:'local-secret',key:'never-send',apiUrl:'https://private.test'};
  const api = client(async (url, options) => {
    assert.equal(url, 'http://127.0.0.1:18765/health');
    assert.deepEqual(plain(options.headers), {'X-FlowSketch-Token':'local-secret'});
    assert.equal(options.targetAddressSpace, 'loopback');
    return json({service:'flowsketch-local-relay',version:1});
  });
  assert.equal(await api.checkRelay(config), true);
  await assert.rejects(client(async () => json({service:'other',version:1})).checkRelay(config), /不是兼容/);
  await assert.rejects(client(async () => json({service:'flowsketch-local-relay',version:2})).checkRelay(config), /不是兼容/);
  await assert.rejects(client(async () => new Response('',{status:403})).checkRelay(config), /来源及连接口令/);
});

test('local failures never fall back to direct API or leak credentials', async () => {
  let count = 0;
  const api = client(async () => { count++;throw Error('secret-key local-secret'); });
  await assert.rejects(api.complete({config:{...config,connection:'local',relayToken:'local-secret'},messages:[]}), error => {
    assert.equal(error.code, 'LOCAL_RELAY_UNAVAILABLE');
    assert.match(error.message, /回环网络/);
    assert.equal(error.message.includes('secret'), false);
    return true;
  });
  assert.equal(count, 1);
  for (const relayToken of ['', '\r\nsecret', 'a'.repeat(257)]) {
    await assert.rejects(api.complete({config:{...config,connection:'local',relayToken},messages:[]}), /连接口令/);
  }
  assert.equal(count, 1);
});

test('explicit image rejections are classified only for requests that carry images', async () => {
  const imageMessages = [{ role: 'user', content: [{ type: 'text', text: 'x' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }] }];
  const status = (code, body) => async () => new Response(JSON.stringify(body), { status: code, headers: { 'Content-Type': 'application/json' } });
  const bodies = [
    { error: { message: 'Invalid content type. image_url is only supported by certain models.' } },
    { error: { message: 'Failed to deserialize the JSON body into the target type: messages[0]: unknown variant `image_url`, expected `text`' } },
    { error: { message: 'The model is not a multimodal model' } },
    { error: { message: '该模型不支持图片输入' } },
  ];
  for (const body of bodies) {
    await assert.rejects(request(client(status(400, body)), { messages: imageMessages }), error => error.code === 'IMAGE_UNSUPPORTED' && /不支持图片/.test(error.message) && !error.message.includes('image_url'));
    await assert.rejects(request(client(status(400, body)), { messages: [] }), error => error.code === undefined && /HTTP 400/.test(error.message));
  }
  for (const code of [401, 429]) await assert.rejects(request(client(status(code, bodies[0])), { messages: imageMessages }), error => error.code === undefined && new RegExp('HTTP ' + code).test(error.message));
  await assert.rejects(request(client(status(400, { error: { message: 'Invalid image format' } })), { messages: imageMessages }), error => error.code === undefined);
  await assert.rejects(request(client(async () => json(bodies[0])), { messages: imageMessages }), error => error.code === 'IMAGE_UNSUPPORTED');
  const streamed = 'data: ' + JSON.stringify(bodies[2]) + '\n\n';
  await assert.rejects(streamRequest(client(async () => stream(streamed, [65536])), { messages: imageMessages }), error => error.code === 'IMAGE_UNSUPPORTED');
  await assert.rejects(streamRequest(client(async () => stream(streamed, [65536])), { messages: [] }), error => error.code === undefined && /流返回错误/.test(error.message));
});

test('streaming progress reports reasoning and partial tool arguments without adding them to the reply', async () => {
  const payload = event({ role: 'assistant', reasoning_content: '先' }) + event({ reasoning_content: '规划' }) + event({ reasoning: '布局' }) +
    event({ tool_calls: [{ index: 0, id: 'call', type: 'function', function: { name: 'edit_canvas', arguments: '{"operations":[' } }] }) +
    event({ tool_calls: [{ index: 0, function: { arguments: '{"op":"clear"}]}' } }] }, 'tool_calls') + 'data: [DONE]\n\n';
  const progress = [];
  const reply = await streamRequest(client(async () => stream(payload, [17])), { config: { ...config, stream: true, mode: 'tools' }, onProgress: item => progress.push(plain(item)) });
  assert.deepEqual(progress.filter(item => item.type === 'reasoning').map(item => item.text), ['先', '先规划', '先规划布局']);
  assert.deepEqual(progress.filter(item => item.type === 'tool').map(item => item.arguments), ['{"operations":[', '{"operations":[{"op":"clear"}]}']);
  assert.ok(progress.every(item => item.type !== 'tool' || (item.index === 0 && item.name === 'edit_canvas')));
  assert.equal(reply.content, null);
  assert.equal(JSON.stringify(reply).includes('规划'), false);
  assert.equal(reply.tool_calls[0].function.arguments, '{"operations":[{"op":"clear"}]}');
});

function directClient(fetch, location) {
  const context = { window: { location }, fetch, URL, TextEncoder, TextDecoder, Error, AbortController, setTimeout, clearTimeout };
  vm.runInNewContext(source, context);
  return context.window.FlowSketchAIClient;
}

test('direct connection check sends the real POST shape, stops at headers and reports the status', async () => {
  const calls = []; let cancelled = false;
  const api = directClient(async (url, options) => { calls.push([url, options]); return { ok: false, status: 401, body: { cancel: async () => { cancelled = true; } } }; }, { protocol: 'https:', origin: 'https://draw.example' });
  assert.deepEqual(plain(await api.checkDirect({ ...config }, undefined)), { ok: false, status: 401 });
  const [url, options] = calls[0];
  assert.equal(url, 'https://api.example/v1/chat/completions');
  assert.equal(options.method, 'POST');
  assert.equal(options.headers.Authorization, 'Bearer secret-key');
  assert.equal(options.headers['Content-Type'], 'application/json');
  assert.equal(options.credentials, 'omit');
  assert.equal(JSON.parse(options.body).model, 'model');
  assert.equal(JSON.parse(options.body).stream, true);
  assert.equal(calls.length, 1);
  assert.equal(cancelled, true);
});

test('blocked direct requests are told apart with an opaque no-cors probe', async () => {
  let probe;
  const cors = directClient(async (url, options) => { if (options.mode !== 'no-cors') throw new TypeError('Failed to fetch secret-key'); probe = options; return { type: 'opaque' }; }, { protocol: 'https:' });
  await assert.rejects(cors.checkDirect({ ...config }), error => error.code === 'CORS_BLOCKED' && /不允许浏览器跨域直连/.test(error.message) && !error.message.includes('secret'));
  assert.equal(probe.method, 'GET');
  assert.equal(probe.headers, undefined);
  assert.equal(probe.credentials, 'omit');
  const down = directClient(async () => { throw new TypeError('Failed to fetch'); }, { protocol: 'https:' });
  await assert.rejects(down.checkDirect({ ...config }), error => error.code === 'UNREACHABLE');
});

test('HTTPS pages flag plain HTTP endpoints as mixed content without sending, except loopback', async () => {
  let count = 0;
  const api = directClient(async () => { count++; return { ok: true, status: 200, body: null }; }, { protocol: 'https:' });
  await assert.rejects(api.checkDirect({ ...config, apiUrl: 'http://api.example/v1' }), error => error.code === 'MIXED_CONTENT');
  assert.equal(count, 0);
  assert.deepEqual(plain(await api.checkDirect({ ...config, apiUrl: 'http://127.0.0.1:11434/v1' })), { ok: true, status: 200 });
  await assert.rejects(api.checkDirect({ ...config, model: ' ' }), /模型名/);
  assert.equal(count, 1);
});

test('usage and prompt cache parameters: stream usage, per-conversation cache key, tool_choice none', async () => {
  const bodies = [];
  const payload = event({ content: '好' }, 'stop') + 'data: {"choices":[],"usage":{"prompt_tokens":1200,"completion_tokens":5,"prompt_tokens_details":{"cached_tokens":1024}}}\n\ndata: [DONE]\n\n';
  const api = client(async (_url, options) => { bodies.push(JSON.parse(options.body)); return stream(payload, [64]); });
  const reply = await api.complete({ config: { ...config, stream: true, mode: 'tools' }, messages: [], tools: [], toolChoice: 'none', cacheKey: 'flowsketch-abc' });
  assert.deepEqual(bodies[0].stream_options, { include_usage: true });
  assert.equal(bodies[0].prompt_cache_key, 'flowsketch-abc');
  assert.equal(bodies[0].tool_choice, 'none');
  assert.equal(reply.usage.prompt_tokens_details.cached_tokens, 1024);
  assert.deepEqual(plain(reply), { role: 'assistant', content: '好' }, 'usage is metadata and is never echoed back as history');
  const usage = await client(async () => json({ ...wire(), usage: { prompt_tokens: 7, completion_tokens: 1 } })).complete({ config, messages: [] });
  assert.equal(usage.usage.prompt_tokens, 7);
  await client(async (_url, options) => { bodies.push(JSON.parse(options.body)); return json(wire()); }).complete({ config, messages: [] });
  assert.equal('stream_options' in bodies.at(-1), false);assert.equal('prompt_cache_key' in bodies.at(-1), false);
});

test('an endpoint that rejects the optional cache parameters is retried once without them and remembered', async () => {
  const bodies = [];
  const reject = () => new Response(JSON.stringify({ error: { message: 'Unrecognized request argument supplied: prompt_cache_key' } }), { status: 400 });
  const api = client(async (_url, options) => { const body = JSON.parse(options.body); bodies.push(body); return 'prompt_cache_key' in body ? reject() : json(wire()); });
  assert.deepEqual(plain(await api.complete({ config, messages: [], cacheKey: 'k' })), { role: 'assistant', content: '你好' });
  assert.equal(bodies.length, 2);
  await api.complete({ config, messages: [], cacheKey: 'k' });
  assert.equal(bodies.length, 3);assert.equal('prompt_cache_key' in bodies[2], false);
  const other = client(async (_url, options) => { bodies.push(JSON.parse(options.body)); return new Response('{"error":{"message":"invalid model"}}', { status: 400 }); });
  const before = bodies.length;
  await assert.rejects(other.complete({ config, messages: [], cacheKey: 'k' }), /HTTP 400/);
  assert.equal(bodies.length - before, 1, 'unrelated 400 errors are not retried');
});

test('reasoning_effort is sent only when set and a rejection is reported without retrying or echoing upstream text', async () => {
  const bodies = [];
  const ok = client(async (_url, options) => { bodies.push(JSON.parse(options.body)); return json(wire()); });
  await ok.complete({ config, messages: [] });assert.equal('reasoning_effort' in bodies[0], false);
  await ok.complete({ config: { ...config, reasoningEffort: ' high ' }, messages: [] });assert.equal(bodies[1].reasoning_effort, 'high');
  const reply = (status, message) => async (_url, options) => { bodies.push(JSON.parse(options.body)); return new Response(JSON.stringify({ error: { message } }), { status }); };
  const before = bodies.length;
  await assert.rejects(client(reply(400, "Unsupported value: 'reasoning_effort' does not support 'xhigh' with this model. Supported values are: 'low', 'medium', and 'high'. secret-key")).complete({ config: { ...config, reasoningEffort: 'xhigh' }, messages: [], cacheKey: 'k' }),
    error => error.code === 'REASONING_UNSUPPORTED' && JSON.stringify(error.supported) === '["low","medium","high"]' && !error.message.includes('secret') && !error.message.includes('xhigh'));
  assert.equal(bodies.length - before, 1, 'not retried even though optional cache parameters were sent');
  await assert.rejects(client(reply(400, 'Unrecognized request argument supplied: reasoning_effort')).complete({ config: { ...config, reasoningEffort: 'low' }, messages: [], cacheKey: 'k' }),
    error => error.code === 'REASONING_UNSUPPORTED' && error.supported.length === 0);
  await assert.rejects(client(reply(400, 'reasoning is unavailable')).complete({ config, messages: [] }), error => error.code === undefined && /HTTP 400/.test(error.message), 'no effort sent: an ordinary error');
  await assert.rejects(client(async () => json({ error: { message: 'Invalid reasoning effort' } })).complete({ config: { ...config, reasoningEffort: 'turbo' }, messages: [] }), error => error.code === 'REASONING_UNSUPPORTED');
});

test('a direct 403 suggests trying the local relay; a 403 through the relay does not', async () => {
  await assert.rejects(request(client(async () => new Response('secret-key', { status: 403 }))),
    error => error.code === 'DIRECT_FORBIDDEN' && /HTTP 403/.test(error.message) && /可尝试改用本地转发（中转）方式/.test(error.message) && !error.message.includes('secret-key'));
  await assert.rejects(request(client(async () => new Response('', { status: 401 }))), error => error.code === undefined && /请检查 API Key 及访问权限。$/.test(error.message));
  const relayed = { config: { ...config, connection: 'local', relayUrl: 'http://127.0.0.1:18765', relayToken: 'token' } };
  await assert.rejects(request(client(async () => new Response('', { status: 403 })), relayed), error => error.code === undefined && /HTTP 403/.test(error.message) && !/本地转发（中转）/.test(error.message));
});

const responsesConfig = { ...config, protocol: 'responses', mode: 'tools' };
const responsesWire = (output, extra = {}) => ({ id: 'resp_1', status: 'completed', output, usage: { input_tokens: 2048, output_tokens: 30, input_tokens_details: { cached_tokens: 1920 } }, ...extra });

test('Responses endpoints are derived from the same API URL as Chat Completions', () => {
  const api = client(async () => json(wire()));
  for (const [input, expected] of [
    ['https://api.openai.com', 'https://api.openai.com/v1/responses'],
    ['https://api.openai.com/v1', 'https://api.openai.com/v1/responses'],
    ['https://api.openai.com/v1/chat/completions', 'https://api.openai.com/v1/responses'],
    ['https://gw.example/openai/v1/responses/', 'https://gw.example/openai/v1/responses'],
  ]) assert.equal(api.endpoint(input, 'responses'), expected);
  assert.equal(api.endpoint('https://api.openai.com/v1/responses'), 'https://api.openai.com/v1/chat/completions');
  assert.equal(api.endpoint('https://api.openai.com/v1'), 'https://api.openai.com/v1/chat/completions');
});

test('Responses requests convert the chat history: developer prompt, input items, function tools and reasoning', async () => {
  const seen = [];
  const api = client(async (url, options) => { seen.push({ url, body: JSON.parse(options.body) }); return json(responsesWire([{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '好' }] }])); });
  const tools = [{ type: 'function', function: { name: 'edit_canvas', description: '编辑', parameters: { type: 'object', properties: {} } } }];
  const messages = [
    { role: 'system', content: '规则' },
    { role: 'user', content: '画图' },
    { role: 'assistant', content: '好的', tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'edit_canvas', arguments: '{"operations":[]}' } }] },
    { role: 'tool', tool_call_id: 'call_1', content: '{"ok":true}' },
    { role: 'user', content: [{ type: 'text', text: '截图' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }] },
  ];
  await api.complete({ config: { ...responsesConfig, reasoningEffort: 'medium' }, messages, tools, cacheKey: 'flowsketch-v1-tools-vision' });
  const { url, body } = seen[0];
  assert.equal(url, 'https://api.example/v1/responses');
  assert.equal('messages' in body, false);assert.equal('stream_options' in body, false);assert.equal('reasoning_effort' in body, false);
  assert.deepEqual(body.input, [
    { role: 'developer', content: '规则' },
    { role: 'user', content: '画图' },
    { role: 'assistant', content: '好的' },
    { type: 'function_call', call_id: 'call_1', name: 'edit_canvas', arguments: '{"operations":[]}' },
    { type: 'function_call_output', call_id: 'call_1', output: '{"ok":true}' },
    { role: 'user', content: [{ type: 'input_text', text: '截图' }, { type: 'input_image', image_url: 'data:image/png;base64,AAAA', detail: 'auto' }] },
  ]);
  assert.deepEqual(body.tools, [{ type: 'function', name: 'edit_canvas', description: '编辑', parameters: { type: 'object', properties: {} }, strict: false }]);
  assert.equal(body.tool_choice, 'auto');assert.equal(body.store, false);
  assert.deepEqual(body.reasoning, { effort: 'medium', summary: 'auto' });
  assert.equal(body.prompt_cache_key, 'flowsketch-v1-tools-vision');
  await api.complete({ config: { ...responsesConfig, mode: 'json' }, messages: [], tools });
  assert.equal('tools' in seen[1].body, false);assert.equal('reasoning' in seen[1].body, false);
});

test('Responses JSON output becomes an assistant message and replays encrypted reasoning on the next request', async () => {
  const seen = [];
  const output = [
    { type: 'reasoning', id: 'rs_1', summary: [{ type: 'summary_text', text: '先想想' }], encrypted_content: 'ENC' },
    { type: 'message', id: 'msg_1', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: '我来画。' }] },
    { type: 'function_call', id: 'fc_1', call_id: 'call_9', name: 'edit_canvas', arguments: '{"operations":[]}', status: 'completed' },
  ];
  const api = client(async (_url, options) => { seen.push(JSON.parse(options.body)); return json(responsesWire(output)); });
  const reply = await api.complete({ config: responsesConfig, messages: [{ role: 'user', content: 'hi' }], tools: [] });
  assert.deepEqual(plain(reply), { role: 'assistant', content: '我来画。', tool_calls: [{ id: 'call_9', type: 'function', function: { name: 'edit_canvas', arguments: '{"operations":[]}' } }] });
  assert.equal(reply.usage.input_tokens_details.cached_tokens, 1920);
  await api.complete({ config: responsesConfig, messages: [{ role: 'user', content: 'hi' }, reply, { role: 'tool', tool_call_id: 'call_9', content: '{}' }], tools: [] });
  assert.deepEqual(seen[1].input.slice(1), [
    { type: 'reasoning', id: 'rs_1', summary: [{ type: 'summary_text', text: '先想想' }], encrypted_content: 'ENC' },
    { role: 'assistant', content: '我来画。' },
    { type: 'function_call', call_id: 'call_9', name: 'edit_canvas', arguments: '{"operations":[]}' },
    { type: 'function_call_output', call_id: 'call_9', output: '{}' },
  ]);
  await assert.rejects(client(async () => json(responsesWire([], { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } }))).complete({ config: responsesConfig, messages: [] }), /长度限制截断/);
  await assert.rejects(client(async () => json({ error: { message: 'secret-key' } })).complete({ config: responsesConfig, messages: [] }), error => !error.message.includes('secret-key'));
});

test('Responses SSE streams text, reasoning summaries and function arguments, finishing on response.completed', async () => {
  const ev = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  const final = responsesWire([
    { type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'ENC' },
    { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '好的。' }] },
    { type: 'function_call', call_id: 'call_1', name: 'edit_canvas', arguments: '{"operations":[]}' },
  ]);
  const payload = ev('response.created', { response: { id: 'resp_1', status: 'in_progress' } })
    + ev('response.reasoning_summary_part.added', {}) + ev('response.reasoning_summary_text.delta', { delta: '规划' })
    + ev('response.reasoning_summary_part.added', {}) + ev('response.reasoning_summary_text.delta', { delta: '布局' })
    + ev('response.output_text.delta', { delta: '好的' }) + ev('response.output_text.delta', { delta: '。' })
    + ev('response.output_item.added', { output_index: 2, item: { type: 'function_call', call_id: 'call_1', name: 'edit_canvas', arguments: '' } })
    + ev('response.function_call_arguments.delta', { output_index: 2, delta: '{"operations":' }) + ev('response.function_call_arguments.delta', { output_index: 2, delta: '[]}' })
    + ev('response.completed', { response: final });
  const deltas = [], progress = [];
  const reply = await client(async () => stream(payload, [5, 17, 3])).complete({ config: { ...responsesConfig, stream: true }, messages: [], tools: [], onDelta: (_d, full) => deltas.push(full), onProgress: event => progress.push(event) });
  assert.deepEqual(deltas, ['好的', '好的。']);
  assert.deepEqual(progress.filter(e => e.type === 'reasoning').map(e => e.text), ['规划', '规划\n\n布局']);
  assert.deepEqual(progress.filter(e => e.type === 'tool').map(e => [e.index, e.name, e.arguments]), [[0, 'edit_canvas', ''], [0, 'edit_canvas', '{"operations":'], [0, 'edit_canvas', '{"operations":[]}']]);
  assert.deepEqual(plain(reply), { role: 'assistant', content: '好的。', tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'edit_canvas', arguments: '{"operations":[]}' } }] });
  assert.equal(reply.usage.input_tokens, 2048);
  await assert.rejects(client(async () => stream(ev('response.output_text.delta', { delta: '半截' }))).complete({ config: { ...responsesConfig, stream: true }, messages: [] }), /意外中断或缺少结束标记/);
  await assert.rejects(client(async () => stream(ev('error', { code: 'unsupported_value', message: "Unsupported value: 'reasoning.effort' does not support 'none' with this model. Supported values are: 'low', 'medium', and 'high'." })))
    .complete({ config: { ...responsesConfig, stream: true, reasoningEffort: 'none' }, messages: [] }), error => error.code === 'REASONING_UNSUPPORTED' && JSON.stringify(error.supported) === '["low","medium","high"]');
});

test('the connection test uses the configured protocol', async () => {
  const calls = [];
  const api = directClient(async (url, options) => { calls.push([url, JSON.parse(options.body)]); return { ok: true, status: 200, body: null }; }, { protocol: 'https:' });
  await api.checkDirect({ ...config, protocol: 'responses' });
  assert.equal(calls[0][0], 'https://api.example/v1/responses');
  assert.deepEqual(calls[0][1], { model: 'model', input: '连接测试，请只回复 OK。', stream: true, store: false });
});

test('reasoning_content returned by DeepSeek-style APIs is passed back only on requests that carry tools', async () => {
  const bodies = [];
  const payload = event({ reasoning_content: '先' }) + event({ reasoning_content: '想' }) + event({ content: '好' }, 'stop') + 'data: [DONE]\n\n';
  const api = client(async (_url, options) => { bodies.push(JSON.parse(options.body)); return bodies.length === 1 ? stream(payload) : json(wire()); });
  const reply = await api.complete({ config: { ...config, stream: true, mode: 'tools' }, messages: [{ role: 'user', content: 'a' }], tools: [] });
  assert.equal(reply.reasoningContent, '先想');
  assert.deepEqual(plain(reply), { role: 'assistant', content: '好' }, 'kept as metadata, not as an enumerable field');
  await api.complete({ config: { ...config, mode: 'tools' }, messages: [{ role: 'user', content: 'a' }, reply, { role: 'user', content: 'b' }], tools: [] });
  assert.deepEqual(bodies[1].messages[1], { role: 'assistant', content: '好', reasoning_content: '先想' });
  await api.complete({ config: { ...config, mode: 'json' }, messages: [{ role: 'user', content: 'a' }, reply], tools: [] });
  assert.equal('reasoning_content' in bodies[2].messages[1], false);
  const openRouterStyle = await client(async () => stream(event({ reasoning: '想' }) + event({ content: '好' }, 'stop') + 'data: [DONE]\n\n')).complete({ config: { ...config, stream: true }, messages: [] });
  assert.equal(openRouterStyle.reasoningContent, undefined, 'only the reasoning_content field is echoed back');
  const viaJson = await client(async () => json({ choices: [{ message: { role: 'assistant', content: '好', reasoning_content: '想' }, finish_reason: 'stop' }] })).complete({ config, messages: [] });
  assert.equal(viaJson.reasoningContent, '想');
});
