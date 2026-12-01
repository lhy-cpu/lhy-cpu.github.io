// 常用模型列表：AI 设置中「常用模型」下拉框的数据。
// 以脚本加载（而不是 fetch JSON），直接用 file:// 打开 index.html 时也能读取。
// 每项字段：id 模型 ID，name 显示名，provider 服务商，protocol 推荐接口协议（chat / responses），
// contextTokens 默认上下文（tokens），maxContextTokens 最大上下文，toolCalls 是否支持工具调用，
// chatToolCalls / chatToolCallsEffort 在 Chat Completions 下调用工具的限制，vision 是否支持图片，
// reasoningEffort 默认思考强度，reasoningEfforts 可选思考强度，note 说明。字段不合法的条目会被忽略。
(function (root) {
  'use strict';
  const models = {
    "version": 1,
    "updated": "2026-11-30",
    "sources": [
      "https://developers.openai.com/api/docs/models",
      "https://developers.openai.com/api/docs/guides/latest-model",
      "Codex 模型清单（codex-models.json）：可选思考强度与 272K 上下文档位",
      "https://api-docs.deepseek.com/quick_start/pricing/",
      "https://api-docs.deepseek.com/guides/thinking_mode"
    ],
    "models": [
      {
        "id": "gpt-6.2-astra",
        "name": "GPT-6.2 Astra",
        "provider": "OpenAI",
        "protocol": "responses",
        "contextTokens": 272000,
        "maxContextTokens": 1050000,
        "toolCalls": true,
        "chatToolCalls": false,
        "vision": true,
        "reasoningEffort": "medium",
        "reasoningEfforts": [
          "low",
          "medium",
          "high",
          "xhigh",
          "max",
          "ultra"
        ],
        "note": "OpenAI 能力最强的模型。工具调用需要 Responses API。输入超过 272K tokens 的请求整次按 2 倍输入、1.5 倍输出计费，默认上下文取 272K 以免额外计费。"
      },
      {
        "id": "gpt-6.2-sol",
        "name": "GPT-6.2 Sol",
        "provider": "OpenAI",
        "protocol": "responses",
        "contextTokens": 272000,
        "maxContextTokens": 1050000,
        "toolCalls": true,
        "chatToolCalls": false,
        "vision": true,
        "reasoningEffort": "medium",
        "reasoningEfforts": [
          "low",
          "medium",
          "high",
          "xhigh",
          "max",
          "ultra"
        ],
        "note": "兼顾能力与成本的日常模型。工具调用需要 Responses API。输入超过 272K tokens 的请求整次按 2 倍输入、1.5 倍输出计费，默认上下文取 272K 以免额外计费。"
      },
      {
        "id": "gpt-6.1-terra",
        "name": "GPT-6.1 Terra",
        "provider": "OpenAI",
        "protocol": "responses",
        "contextTokens": 272000,
        "maxContextTokens": 1050000,
        "toolCalls": true,
        "chatToolCalls": false,
        "vision": true,
        "reasoningEffort": "medium",
        "reasoningEfforts": [
          "low",
          "medium",
          "high",
          "xhigh",
          "max",
          "ultra"
        ],
        "note": "快速高效，擅长视觉理解。工具调用需要 Responses API。输入超过 272K tokens 的请求整次按 2 倍输入、1.5 倍输出计费，默认上下文取 272K 以免额外计费。"
      },
      {
        "id": "gpt-6-luna",
        "name": "GPT-6 Luna",
        "provider": "OpenAI",
        "protocol": "responses",
        "contextTokens": 272000,
        "maxContextTokens": 1050000,
        "toolCalls": true,
        "chatToolCallsEffort": "none",
        "vision": true,
        "reasoningEffort": "medium",
        "reasoningEfforts": [
          "low",
          "medium",
          "high",
          "xhigh",
          "max"
        ],
        "note": "最具性价比。Chat Completions 下仅在思考强度为 none 时支持工具调用，Responses API 无此限制。输入超过 272K tokens 的请求整次按 2 倍输入、1.5 倍输出计费，默认上下文取 272K 以免额外计费。"
      },
      {
        "id": "deepseek-flash",
        "name": "DeepSeek V4.1 Flash",
        "provider": "DeepSeek",
        "protocol": "chat",
        "contextTokens": 1048576,
        "toolCalls": true,
        "vision": true,
        "reasoningEffort": "high",
        "reasoningEfforts": [
          "low",
          "high",
          "max"
        ],
        "note": "DeepSeek 官方接口的模型名为 deepseek-flash，默认开启思考模式；工具调用时会自动回传思考内容。"
      }
    ]
  };
  if (typeof module === 'object' && module.exports) module.exports = models;
  if (root) root.FlowSketchNormalModels = models;
})(typeof window !== 'undefined' ? window : globalThis);
