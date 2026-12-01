(function (root) {
  'use strict';

  const RESPONSE_LIMIT = 100 * 1024 * 1024;
  const ARGUMENT_LIMIT = 1024 * 1024;
  const CALL_LIMIT = 100;
  const encoder = new TextEncoder();
  const localErrors = new WeakSet();
  const fail = (message) => { const error = new Error(message); localErrors.add(error); return error; };
  const IMAGE_TOPIC = 'image|vision|multi-?modal|图片|图像|视觉|多模态';
  const IMAGE_REFUSAL = "not support|unsupported|doesn'?t support|does not accept|only supported|unknown variant|at most 0|not enabled|不支持|无法处理|未开通";
  const IMAGE_REJECTED = new RegExp(`(?:${IMAGE_TOPIC})[\\s\\S]{0,120}(?:${IMAGE_REFUSAL})|(?:${IMAGE_REFUSAL})[\\s\\S]{0,120}(?:${IMAGE_TOPIC})|not a multi-?modal model|invalid type: sequence, expected a string|content[\\s\\S]{0,40}(?:must be|expected|should be) (?:a |of type )?string`, 'i');
  // Classification only: upstream error text is never shown because it may echo request data.
  const imageRejected = (text) => IMAGE_REJECTED.test(String(text || '').slice(0, 65536));
  const hasImages = (messages) => messages.some((item) => Array.isArray(item && item.content) && item.content.some((part) => part && part.type === 'image_url'));
  // Optional usage/cache parameters. An endpoint that rejects them is retried once without them and remembered for this page.
  const OPTIONAL_REJECTED = /stream_options|include_usage|prompt_cache_key|unrecognized|unknown (?:field|param|argument|key|name)|extra (?:fields|inputs|parameters)|additional propert|not (?:permitted|allowed)/i;
  const plainEndpoints = new Set();
  // reasoning_effort is sent only when the user sets it; a rejection is reported to the user, never retried.
  const REASONING_REJECTED = /reasoning|effort/i;
  const reasoningRejected = (text) => REASONING_REJECTED.test(String(text || '').slice(0, 65536));
  // Only bare words from a "Supported values are: ..." hint are kept, so no upstream text is echoed.
  function supportedValues(text) {
    const match = /\bsupported values?(?:\s+(?:are|is))?\s*:?\s*([^.\n]{0,200})/i.exec(String(text || '').slice(0, 65536));
    const words = match ? match[1].match(/[A-Za-z][A-Za-z0-9_-]{0,15}/g) || [] : [];
    return [...new Set(words.filter((word) => !/^(?:and|or|are|is|the|values?|with|this|model)$/i.test(word)))].slice(0, 8);
  }
  function reasoningError(text) {
    const error = fail('接口不支持当前的思考强度设置。');
    error.code = 'REASONING_UNSUPPORTED';
    error.supported = supportedValues(text);
    return error;
  }
  function apiError(text, images, effort, message) {
    return effort && reasoningRejected(text) ? reasoningError(text) : images && imageRejected(text) ? imageError() : fail(message);
  }
  function imageError() {
    const error = fail('所选模型不支持图片输入：接口明确拒绝了图片内容。');
    error.code = 'IMAGE_UNSUPPORTED';
    return error;
  }

  // Chat Completions or Responses endpoint. A base URL gets the protocol path; a full path of the other
  // protocol is swapped, so switching protocols keeps working with the same API URL.
  function endpoint(value, protocol = 'chat') {
    let url;
    try { url = new URL(value); } catch (_) { throw fail('API 地址无效，请输入完整的 HTTP 或 HTTPS 地址。'); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.href.includes('?') || url.href.includes('#')) {
      throw fail('API 地址仅支持 HTTP/HTTPS，且不能包含用户名、密码、查询参数或片段。');
    }
    const path = url.pathname.replace(/\/+$/, ''), suffix = protocol === 'responses' ? '/responses' : '/chat/completions';
    url.pathname = !path ? '/v1' + suffix : path.replace(/\/(?:chat\/completions|responses)$/, '') + suffix;
    return url.href;
  }

  // Some providers answer browser requests with 403 even when CORS is allowed, while the same request
  // through the local relay succeeds, so a direct 403 also suggests the relay.
  const DIRECT_FORBIDDEN = '请检查 API Key 及访问权限；部分服务商即使允许跨域，也会拒绝浏览器直连，可尝试改用本地转发（中转）方式。';
  function httpError(status, direct = false) {
    if (direct && status === 403) {
      const error = fail('API 请求失败（HTTP 403）。' + DIRECT_FORBIDDEN);
      error.code = 'DIRECT_FORBIDDEN';
      return error;
    }
    const advice = status === 401 || status === 403 ? '请检查 API Key 及访问权限。'
      : status === 429 ? '请求过于频繁或额度不足，请稍后重试并检查额度。'
      : status === 404 ? '请检查 API 地址和模型名称。'
      : status >= 500 ? '服务暂时异常，请稍后重试。' : '请检查请求参数和服务配置。';
    return fail('API 请求失败（HTTP ' + status + '）。' + advice);
  }

  function relayEndpoint(value = 'http://127.0.0.1:18765') {
    let url;
    try { url = new URL(value); } catch (_) { throw fail('本地转发地址无效，请填写 http://127.0.0.1:18765。'); }
    if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname) ||
        url.username || url.password || url.pathname !== '/' || url.href.includes('?') || url.href.includes('#')) {
      throw fail('本地转发仅支持本机 HTTP 地址（127.0.0.1 或 localhost，可指定端口），不能包含路径、用户名或查询参数。');
    }
    return url.origin;
  }

  function relayHeaders(config) {
    if (typeof config.relayToken !== 'string' || !config.relayToken.trim() || config.relayToken.length > 256 || /[^\x21-\x7e]/.test(config.relayToken)) {
      throw fail('请粘贴本地转发脚本启动时显示的连接口令。');
    }
    return { 'X-FlowSketch-Token': config.relayToken };
  }

  async function checkRelay(config, signal) {
    const url = relayEndpoint(config.relayUrl) + '/health';
    const headers = relayHeaders(config);
    try {
      const response = await fetch(url, { method: 'GET', headers, signal, targetAddressSpace: 'loopback',
        credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' });
      if (!response.ok) throw fail('本地转发连接失败（HTTP ' + response.status + '），请检查启动参数中的网页来源及连接口令。');
      let text = '';
      await readBody(response, chunk => { text += chunk; });
      const data = JSON.parse(text);
      if (data.service !== 'flowsketch-local-relay' || data.version !== 1) throw fail('该地址不是兼容的 FlowSketch 本地转发服务。');
      return true;
    } catch (error) {
      if (signal?.aborted) throw fail('本地转发连接测试已取消或超时。');
      if (localErrors.has(error)) throw error;
      throw fail('无法连接本地转发。请先运行脚本，核对网页来源和口令，并允许浏览器的本地网络／回环网络访问权限；站点策略也可能限制连接。');
    }
  }

  const loopbackHost = (host) => host === 'localhost' || host === '[::1]' || /^127\./.test(host);
  function coded(message, code) { const error = fail(message); error.code = code; return error; }

  // Browsers hide why a cross-origin fetch failed. Send the same POST a real request uses (so the
  // CORS preflight is identical), stop at the response headers, and on failure probe the server
  // with an opaque no-cors GET: an answer means it is reachable and CORS blocked the real request.
  async function checkDirect(config, signal) {
    if (!config || typeof config.model !== 'string' || !config.model.trim()) throw fail('请先填写模型名。');
    const responses = config.protocol === 'responses';
    const target = endpoint(config.apiUrl, responses ? 'responses' : 'chat'), url = new URL(target);
    if (root.location && root.location.protocol === 'https:' && url.protocol === 'http:' && !loopbackHost(url.hostname)) {
      throw coded('当前网页使用 HTTPS，浏览器会拦截发往普通 HTTP 接口的请求（混合内容）。请改用 HTTPS 接口地址，或选择本地转发。', 'MIXED_CONTENT');
    }
    const headers = { 'Content-Type': 'application/json', Accept: 'text/event-stream' };
    if (config.key) headers.Authorization = 'Bearer ' + config.key;
    let response;
    try {
      response = await fetch(target, { method: 'POST', headers, signal, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
        body: JSON.stringify(responses ? { model: config.model, input: '连接测试，请只回复 OK。', stream: true, store: false }
          : { model: config.model, messages: [{ role: 'user', content: '连接测试，请只回复 OK。' }], stream: true }) });
    } catch (_) {
      if (signal && signal.aborted) throw fail('连接测试超时或已取消。');
      const probe = new AbortController(), timer = setTimeout(() => probe.abort(), 8000);
      let reachable = false;
      try { await fetch(target, { method: 'GET', mode: 'no-cors', signal: probe.signal, credentials: 'omit', referrerPolicy: 'no-referrer' }); reachable = true; } catch (_) { /* unreachable */ }
      finally { clearTimeout(timer); }
      if (signal && signal.aborted) throw fail('连接测试超时或已取消。');
      throw reachable ? coded('接口服务器可以访问，但它不允许浏览器跨域直连（CORS），请求被浏览器拦截。', 'CORS_BLOCKED')
        : coded('无法连接到接口服务器。请检查 API 地址、网络、HTTPS 证书和代理设置。', 'UNREACHABLE');
    }
    // Headers are enough; cancelling the body stops the short test generation.
    try { if (response.body && typeof response.body.cancel === 'function') Promise.resolve(response.body.cancel()).catch(() => {}); } catch (_) { /* already closed */ }
    return { ok: response.ok, status: response.status };
  }

  function finish(reason) {
    if (reason === 'length') throw fail('模型输出被长度限制截断，未执行任何操作。请提高输出限额或缩短请求。');
    if (reason === 'content_filter') throw fail('模型输出被内容过滤中断，未执行任何操作。');
    if (reason !== 'stop' && reason !== 'tool_calls') throw fail('API 响应缺少有效的结束原因，未执行任何操作。');
  }

  function validateCalls(calls) {
    if (calls === undefined || calls === null) return undefined;
    if (!Array.isArray(calls) || calls.length > CALL_LIMIT) throw fail('API 工具调用格式无效或数量超过限制。');
    let bytes = 0;
    const ids = new Set();
    return calls.map((call) => {
      if (!call || typeof call.id !== 'string' || !call.id || ids.has(call.id) || call.type !== 'function' ||
        !call.function || typeof call.function.name !== 'string' || !call.function.name || typeof call.function.arguments !== 'string') {
        throw fail('API 工具调用不完整或格式无效，未执行任何操作。');
      }
      ids.add(call.id);
      bytes += encoder.encode(call.function.arguments).byteLength;
      if (bytes > ARGUMENT_LIMIT) throw fail('API 工具参数超过 1MB 限制。');
      return { id: call.id, type: 'function', function: { name: call.function.name, arguments: call.function.arguments } };
    });
  }

  function result(content, calls, reason, usage, reasoningContent) {
    finish(reason);
    if (content !== null && typeof content !== 'string') throw fail('API 消息内容格式无效。');
    const normalized = validateCalls(calls);
    if (reason === 'tool_calls' && (!normalized || !normalized.length)) throw fail('API 工具调用缺失，未执行任何操作。');
    const message = { role: 'assistant', content };
    if (normalized && normalized.length) message.tool_calls = normalized;
    // Token usage is metadata for context estimates; non-enumerable so it is never sent back as history.
    if (usage && typeof usage === 'object' && !Array.isArray(usage)) Object.defineProperty(message, 'usage', { value: usage });
    // Providers that return reasoning_content (e.g. DeepSeek) require it back on later requests that carry tools.
    if (typeof reasoningContent === 'string') Object.defineProperty(message, 'reasoningContent', { value: reasoningContent, configurable: true });
    return message;
  }

  async function readBody(response, onChunk) {
    if (!response.body || typeof response.body.getReader !== 'function') throw fail('API 响应正文缺失。');
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let bytes = 0;
    let completed = false;
    let semanticEnd = false;
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        bytes += part.value.byteLength;
        if (bytes > RESPONSE_LIMIT) throw fail('API 响应超过 100MB 限制。');
        let text;
        try { text = decoder.decode(part.value, { stream: true }); } catch (_) { throw fail('API 响应不是有效的 UTF-8 文本。'); }
        // The consumer inspects the whole decoded chunk before signalling its
        // protocol terminator. SSE completion need not close the HTTP body.
        if (onChunk(text) === true) { semanticEnd = true; break; }
      }
      let tail;
      try { tail = decoder.decode(); } catch (_) { throw fail('API 响应包含不完整的 UTF-8 文本。'); }
      onChunk(tail);
      completed = true;
    } finally {
      if (semanticEnd || !completed) {
        // Cancellation can itself wait on a persistent transport. Initiate it
        // without making the completed response depend on its cleanup promise.
        try { Promise.resolve(reader.cancel()).catch(() => {}); } catch (_) { /* preserve the original error */ }
      }
      reader.releaseLock();
    }
  }

  async function readErrorText(response) {
    try {
      if (!response.body || typeof response.body.getReader !== 'function') return '';
      const reader = response.body.getReader(), decoder = new TextDecoder();
      let text = '';
      try {
        while (text.length < 65536) {
          const part = await reader.read();
          if (part.done) break;
          text += decoder.decode(part.value, { stream: true });
        }
      } finally { Promise.resolve(reader.cancel()).catch(() => {}); reader.releaseLock(); }
      return text;
    } catch (_) { return ''; }
  }

  async function readJSON(response, images, effort) {
    let body = '';
    await readBody(response, (text) => { body += text; });
    let data;
    try { data = JSON.parse(body); } catch (_) { throw fail('API 返回的 JSON 无效，未执行任何操作。'); }
    if (data && data.error) throw apiError(JSON.stringify(data.error), images, effort, 'API 返回错误，未执行任何操作。请检查服务配置。');
    const choice = data && Array.isArray(data.choices) && data.choices[0];
    if (!choice || !choice.message || choice.message.role !== 'assistant') throw fail('API 响应缺少有效的助手消息。');
    const thought = typeof choice.message.reasoning_content === 'string' ? choice.message.reasoning_content : undefined;
    return result(choice.message.content == null ? null : choice.message.content, choice.message.tool_calls, choice.finish_reason, data.usage, thought);
  }

  async function readSSE(response, onDelta, images, onProgress, effort) {
    let buffer = '';
    let dataLines = [];
    let text = '';
    let hasContent = false;
    let done = false;
    let finishReason = null;
    let argumentBytes = 0;
    let reasoning = '';
    let reasoningField = false;
    let usage = null;
    const calls = new Map();
    function dispatch() {
      if (!dataLines.length) return;
      const data = dataLines.join('\n');
      dataLines = [];
      if (done) throw fail('API 流在结束标记之后仍返回数据。');
      if (data === '[DONE]') { done = true; return; }
      let chunk;
      try { chunk = JSON.parse(data); } catch (_) { throw fail('API 流包含无效的 JSON，未执行任何操作。'); }
      if (chunk && chunk.error) throw apiError(JSON.stringify(chunk.error), images, effort, 'API 流返回错误，未执行任何操作。请检查服务配置。');
      if (!chunk || !Array.isArray(chunk.choices)) throw fail('API 流响应格式无效。');
      if (chunk.usage) usage = chunk.usage;
      if (!chunk.choices.length) {
        if (!chunk.usage) throw fail('API 流缺少消息数据。');
        return;
      }
      const choice = chunk.choices.find((item) => item && item.index === 0);
      if (!choice || !choice.delta || typeof choice.delta !== 'object' || Array.isArray(choice.delta)) throw fail('API 流缺少有效的消息增量。');
      const delta = choice.delta;
      if (delta.role !== undefined && delta.role !== 'assistant') throw fail('API 流消息角色无效。');
      if (finishReason !== null) throw fail('API 流在消息结束后仍返回消息增量。');
      // Reasoning deltas are display-only progress and are never added to the conversation.
      if (typeof delta.reasoning_content === 'string') reasoningField = true;
      const thought = typeof delta.reasoning_content === 'string' ? delta.reasoning_content : typeof delta.reasoning === 'string' ? delta.reasoning : '';
      if (thought) { reasoning += thought; if (onProgress) onProgress({ type: 'reasoning', text: reasoning }); }
      if (delta.content !== undefined && delta.content !== null) {
        if (typeof delta.content !== 'string') throw fail('API 流消息内容格式无效。');
        hasContent = true;
        text += delta.content;
        if (delta.content && onDelta) onDelta(delta.content, text);
      }
      if (delta.tool_calls !== undefined) {
        if (!Array.isArray(delta.tool_calls)) throw fail('API 流工具调用格式无效。');
        for (const part of delta.tool_calls) {
          if (!part || !Number.isInteger(part.index) || part.index < 0 || part.index >= CALL_LIMIT) throw fail('API 流工具调用索引无效或数量超过限制。');
          let call = calls.get(part.index);
          if (!call) {
            call = { id: '', type: 'function', function: { name: '', arguments: '' } };
            calls.set(part.index, call);
          }
          if (part.type !== undefined && part.type !== 'function') throw fail('API 流工具类型无效。');
          if (part.id !== undefined) {
            if (typeof part.id !== 'string') throw fail('API 流工具标识格式无效。');
            call.id += part.id;
          }
          if (part.function !== undefined) {
            if (!part.function || typeof part.function !== 'object' || Array.isArray(part.function)) throw fail('API 流工具参数格式无效。');
            for (const field of ['name', 'arguments']) {
              if (part.function[field] !== undefined) {
                if (typeof part.function[field] !== 'string') throw fail('API 流工具参数格式无效。');
                call.function[field] += part.function[field];
                if (field === 'arguments') argumentBytes += encoder.encode(part.function[field]).byteLength;
              }
            }
            if (argumentBytes > ARGUMENT_LIMIT) throw fail('API 工具参数超过 1MB 限制。');
          }
          if (onProgress) onProgress({ type: 'tool', index: part.index, name: call.function.name, arguments: call.function.arguments });
        }
      }
      if (choice.finish_reason !== undefined && choice.finish_reason !== null) {
        finish(choice.finish_reason);
        finishReason = choice.finish_reason;
      }
    }
    function line(value) {
      if (!value) { dispatch(); return; }
      if (value.startsWith(':')) return;
      const colon = value.indexOf(':');
      const field = colon < 0 ? value : value.slice(0, colon);
      let valueText = colon < 0 ? '' : value.slice(colon + 1);
      if (valueText.startsWith(' ')) valueText = valueText.slice(1);
      if (field === 'data') dataLines.push(valueText);
      else if (field === 'event' && valueText === 'error') throw fail('API 流返回错误事件，未执行任何操作。');
    }
    await readBody(response, (chunk) => {
      buffer += chunk;
      let start = 0;
      for (let i = 0; i < buffer.length; i++) {
        if (buffer[i] !== '\r' && buffer[i] !== '\n') continue;
        if (buffer[i] === '\r' && i === buffer.length - 1) break;
        line(buffer.slice(start, i));
        if (buffer[i] === '\r' && buffer[i + 1] === '\n') i++;
        start = i + 1;
      }
      buffer = buffer.slice(start);
      return done;
    });
    if (buffer) line(buffer.endsWith('\r') ? buffer.slice(0, -1) : buffer);
    dispatch();
    if (!done || finishReason === null) throw fail('API 流意外中断或缺少结束标记，未执行任何操作。');
    const indices = [...calls.keys()].sort((a, b) => a - b);
    if (indices.some((index, position) => index !== position)) throw fail('API 流工具调用序号不完整，未执行任何操作。');
    return result(hasContent ? text : null, indices.map((index) => calls.get(index)), finishReason, usage, reasoningField ? reasoning : undefined);
  }

  // ---- Responses API (OpenAI GPT-6 family needs it for tool calling) ----
  // History stays in Chat Completions form inside the app and is converted per request: the system prompt
  // becomes the first developer message (top-level instructions would be billed uncached after input on
  // GPT-6.2), images become input_image, tool calls and results become function_call items.
  function responsesInput(messages) {
    const input = [];
    for (const item of messages) {
      if (!item) continue;
      if (item.role === 'system') input.push({ role: 'developer', content: String(item.content ?? '') });
      else if (item.role === 'tool') input.push({ type: 'function_call_output', call_id: item.tool_call_id, output: String(item.content ?? '') });
      else if (item.role === 'assistant') {
        // Replay reasoning items exactly (encrypted, since nothing is stored server-side) so the model keeps its thinking.
        if (Array.isArray(item.responsesOutput)) { input.push(...item.responsesOutput); continue; }
        if (typeof item.content === 'string' && item.content) input.push({ role: 'assistant', content: item.content });
        for (const call of item.tool_calls || []) input.push({ type: 'function_call', call_id: call.id, name: call.function.name, arguments: call.function.arguments });
      } else input.push({ role: 'user', content: Array.isArray(item.content)
        ? item.content.map((part) => part && part.type === 'image_url' ? { type: 'input_image', image_url: part.image_url.url, detail: 'auto' } : { type: 'input_text', text: String(part && part.text || '') })
        : String(item.content ?? '') });
    }
    return input;
  }
  // strict:false keeps the same best-effort schema handling as Chat Completions (our schemas have optional fields).
  const responsesTool = (tool) => ({ type: 'function', name: tool.function.name, description: tool.function.description, parameters: tool.function.parameters, strict: false });
  function responsesResult(data) {
    if (!data || !Array.isArray(data.output)) throw fail('API 响应缺少有效的输出，未执行任何操作。');
    if (data.status === 'incomplete') throw fail(data.incomplete_details && data.incomplete_details.reason === 'content_filter' ? '模型输出被内容过滤中断，未执行任何操作。' : '模型输出被长度限制截断，未执行任何操作。请提高输出限额或缩短请求。');
    if (data.status && data.status !== 'completed') throw fail('API 响应未正常完成，未执行任何操作。请检查服务配置。');
    let text = '', hasText = false;
    const calls = [], replay = [];
    for (const item of data.output) {
      if (!item || typeof item !== 'object') throw fail('API 响应输出格式无效。');
      if (item.type === 'message') {
        let part = '';
        for (const content of item.content || []) if (content && (content.type === 'output_text' || content.type === 'refusal')) part += String(content.type === 'refusal' ? content.refusal : content.text ?? '');
        text += part; hasText = true;
        if (part) replay.push({ role: 'assistant', content: part });
      } else if (item.type === 'function_call') {
        calls.push({ id: item.call_id, type: 'function', function: { name: item.name, arguments: item.arguments } });
        replay.push({ type: 'function_call', call_id: item.call_id, name: item.name, arguments: item.arguments });
      } else if (item.type === 'reasoning' && typeof item.encrypted_content === 'string') {
        replay.push({ type: 'reasoning', id: item.id, summary: Array.isArray(item.summary) ? item.summary : [], encrypted_content: item.encrypted_content });
      }
    }
    const message = result(hasText ? text : null, calls.length ? calls : undefined, calls.length ? 'tool_calls' : 'stop', data.usage);
    Object.defineProperty(message, 'responsesOutput', { value: replay, configurable: true });
    return message;
  }
  async function readResponsesJSON(response, images, effort) {
    let body = '';
    await readBody(response, (text) => { body += text; });
    let data;
    try { data = JSON.parse(body); } catch (_) { throw fail('API 返回的 JSON 无效，未执行任何操作。'); }
    if (data && data.error) throw apiError(JSON.stringify(data.error), images, effort, 'API 返回错误，未执行任何操作。请检查服务配置。');
    return responsesResult(data);
  }
  async function readResponsesSSE(response, onDelta, images, onProgress, effort) {
    let buffer = '', dataLines = [], eventName = '', done = false, final = null, text = '', reasoning = '', argumentBytes = 0;
    const calls = new Map();
    const progress = (outputIndex) => {
      const call = calls.get(outputIndex);
      if (onProgress && call) onProgress({ type: 'tool', index: [...calls.keys()].indexOf(outputIndex), name: call.name, arguments: call.arguments });
    };
    function dispatch() {
      const name = eventName; eventName = '';
      if (!dataLines.length) return;
      const data = dataLines.join('\n');
      dataLines = [];
      if (done || data === '[DONE]') return;
      let event;
      try { event = JSON.parse(data); } catch (_) { throw fail('API 流包含无效的 JSON，未执行任何操作。'); }
      const type = event && typeof event.type === 'string' ? event.type : name;
      if (type === 'error' || type === 'response.failed') throw apiError(JSON.stringify(event.error || (event.response && event.response.error) || event), images, effort, 'API 流返回错误，未执行任何操作。请检查服务配置。');
      if (type === 'response.output_text.delta' && typeof event.delta === 'string') { text += event.delta; if (event.delta && onDelta) onDelta(event.delta, text); }
      else if ((type === 'response.reasoning_summary_text.delta' || type === 'response.reasoning_text.delta') && typeof event.delta === 'string') { reasoning += event.delta; if (onProgress) onProgress({ type: 'reasoning', text: reasoning }); }
      else if (type === 'response.reasoning_summary_part.added' && reasoning) reasoning += '\n\n';
      else if (type === 'response.output_item.added' && event.item && event.item.type === 'function_call') {
        if (calls.size >= CALL_LIMIT) throw fail('API 工具调用格式无效或数量超过限制。');
        calls.set(event.output_index, { name: String(event.item.name || ''), arguments: String(event.item.arguments || '') });
        progress(event.output_index);
      } else if (type === 'response.function_call_arguments.delta' && typeof event.delta === 'string') {
        const call = calls.get(event.output_index);
        if (call) {
          call.arguments += event.delta; argumentBytes += encoder.encode(event.delta).byteLength;
          if (argumentBytes > ARGUMENT_LIMIT) throw fail('API 工具参数超过 1MB 限制。');
          progress(event.output_index);
        }
      } else if (type === 'response.completed' || type === 'response.incomplete') { final = event.response; done = true; }
    }
    function line(value) {
      if (!value) { dispatch(); return; }
      if (value.startsWith(':')) return;
      const colon = value.indexOf(':');
      const field = colon < 0 ? value : value.slice(0, colon);
      let valueText = colon < 0 ? '' : value.slice(colon + 1);
      if (valueText.startsWith(' ')) valueText = valueText.slice(1);
      if (field === 'data') dataLines.push(valueText);
      else if (field === 'event') eventName = valueText;
    }
    await readBody(response, (chunk) => {
      buffer += chunk;
      let start = 0;
      for (let i = 0; i < buffer.length; i++) {
        if (buffer[i] !== '\r' && buffer[i] !== '\n') continue;
        if (buffer[i] === '\r' && i === buffer.length - 1) break;
        line(buffer.slice(start, i));
        if (buffer[i] === '\r' && buffer[i + 1] === '\n') i++;
        start = i + 1;
      }
      buffer = buffer.slice(start);
      return done;
    });
    if (buffer) line(buffer.endsWith('\r') ? buffer.slice(0, -1) : buffer);
    dispatch();
    if (!done || !final) throw fail('API 流意外中断或缺少结束标记，未执行任何操作。');
    return responsesResult(final);
  }

  async function complete({ config, messages, tools, toolChoice, cacheKey, signal, onDelta, onProgress }) {
    if (!config || typeof config.model !== 'string' || !config.model.trim() || !Array.isArray(messages)) throw fail('请配置模型并提供有效的消息列表。');
    const responses = config.protocol === 'responses';
    const target = endpoint(config.apiUrl, responses ? 'responses' : 'chat');
    const local = config.connection === 'local';
    const url = local ? relayEndpoint(config.relayUrl) + '/proxy' : target;
    const headers = { 'Content-Type': 'application/json', Accept: config.stream ? 'text/event-stream' : 'application/json' };
    if (config.key) headers.Authorization = 'Bearer ' + config.key;
    if (local) Object.assign(headers, relayHeaders(config), { 'X-FlowSketch-Target': target });
    const effort = typeof config.reasoningEffort === 'string' && config.reasoningEffort.trim() ? config.reasoningEffort.trim() : '';
    const withTools = config.mode === 'tools';
    let body;
    if (responses) {
      // store:false keeps conversations off the provider; reasoning comes back encrypted for replay.
      body = { model: config.model, input: responsesInput(messages), stream: !!config.stream, store: false };
      if (withTools) { body.tools = (tools || []).map(responsesTool); body.tool_choice = toolChoice === 'none' ? 'none' : 'auto'; }
      if (effort) body.reasoning = { effort, summary: 'auto' };
    } else {
      const sent = withTools ? messages.map((item) => item && item.role === 'assistant' && typeof item.reasoningContent === 'string' ? { ...item, reasoning_content: item.reasoningContent } : item) : messages;
      body = { model: config.model, messages: sent, stream: !!config.stream };
      if (withTools) { body.tools = tools || []; body.tool_choice = toolChoice === 'none' ? 'none' : 'auto'; }
      if (effort) body.reasoning_effort = effort;
    }
    const extras = {};
    if (config.stream && !responses) extras.stream_options = { include_usage: true };
    if (typeof cacheKey === 'string' && cacheKey) extras.prompt_cache_key = cacheKey.slice(0, 64);
    const extrasKey = target + '\n' + config.model;
    let useExtras = Object.keys(extras).length > 0 && !plainEndpoints.has(extrasKey);
    let responseReceived = false;
    const images = hasImages(messages);
    try {
      let response;
      for (;;) {
        responseReceived = false;
        response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(useExtras ? { ...body, ...extras } : body), signal,
          credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', ...(local ? { targetAddressSpace: 'loopback' } : {}) });
        responseReceived = true;
        if (local && !response.ok && response.headers.get('X-FlowSketch-Relay-Error')) {
          throw fail('本地转发未完成请求（HTTP ' + response.status + '）。请检查脚本、网页来源、连接口令及上游网络；API URL 仍需填写供应商的真实地址。');
        }
        if (response.ok) break;
        const status = response.status;
        const readable = status === 500 || (status >= 400 && status < 500 && ![401, 403, 408, 429].includes(status));
        const text = readable && (useExtras || images || effort) ? await readErrorText(response) : '';
        if (effort && (status === 400 || status === 422) && reasoningRejected(text)) throw reasoningError(text);
        if (useExtras && (status === 400 || status === 422) && OPTIONAL_REJECTED.test(text)) { plainEndpoints.add(extrasKey); useExtras = false; continue; }
        if (images && readable && imageRejected(text)) throw imageError();
        throw httpError(status, !local);
      }
      if (responses) return await (config.stream ? readResponsesSSE(response, onDelta, images, onProgress, effort) : readResponsesJSON(response, images, effort));
      return await (config.stream ? readSSE(response, onDelta, images, onProgress, effort) : readJSON(response, images, effort));
    } catch (error) {
      if ((signal && signal.aborted) || (error && error.name === 'AbortError')) throw fail('API 请求已取消或超时。');
      // Only our fixed, local messages are shown; network/server errors may contain credentials.
      if (error && localErrors.has(error)) throw error;
      if (!responseReceived) {
        if (local) {
          const error = fail('无法连接本地转发。请在本机运行脚本并保持终端开启，检查地址和口令，并允许浏览器的本地网络／回环网络访问权限。站点的连接策略也可能拦截本机请求。');
          error.code = 'LOCAL_RELAY_UNAVAILABLE';
          throw error;
        }
        const connectionError = fail('浏览器无法直连 API，最常见的原因是接口不允许浏览器跨域访问（CORS）。请点击下方「使用本地转发」，按说明启动本机转发服务后重新发送；如果仍然失败，再检查网络、API 地址和 HTTPS 配置。');
        connectionError.code = 'NETWORK_OR_CORS';
        throw connectionError;
      }
      throw fail('API 响应读取中断，未执行任何操作。请检查网络连接或联系 API 供应商。');
    }
  }

  root.FlowSketchAIClient = Object.freeze({ endpoint, relayEndpoint, checkRelay, checkDirect, complete });
})(typeof window !== 'undefined' ? window : globalThis);
