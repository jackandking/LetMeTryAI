/**
 * DeepSeek HTTP Tool - 走自有后端 letmetry.cn /ai/chat 的 provider
 * 背景：本机无 copilot/kimi CLI，自有后端已托管 DeepSeek key（服务端持有，本机零密钥）。
 * 契约对齐 copilotTool 的 json 模式：从回复文本提取 ```json 块或直接 JSON.parse，
 * 失败则返回 content 字符串（与 parseCopilotOutput 行为一致）。
 */
import { Tool, ToolResult } from '../types/index.js';
import { logger } from '../utils/logger.js';

const ENDPOINT = process.env.DEEPSEEK_HTTP_ENDPOINT || 'https://letmetry.cn/ai/chat';

interface DeepseekHttpArgs {
  prompt: string;
  outputFormat?: 'json' | 'text';
}

export function extractJsonFromContent(content: string): unknown {
  const jsonMatch =
    content.match(/```json\s*([\s\S]*?)```/) ||
    content.match(/```\s*([\s\S]*?)```/);
  let raw = jsonMatch ? jsonMatch[1].trim() : content.trim();
  // 贪心提取最外层大括号：容忍 JSON 前后的说明文字（DeepSeek 常见行为）
  if (!jsonMatch && raw.startsWith('{') === false) {
    const first = raw.indexOf('{');
    const last = raw.lastIndexOf('}');
    if (first !== -1 && last > first) raw = raw.slice(first, last + 1);
  }
  try {
    return JSON.parse(raw);
  } catch {
    return content;
  }
}

export const deepseekHttpTool: Tool = {
  name: 'deepseek.generate',
  description: 'Generate content via DeepSeek through the self-hosted letmetry.cn /ai/chat endpoint (no local credentials needed)',
  schema: {
    type: 'object',
    properties: {
      prompt: { type: 'string', description: 'The prompt to send' },
      outputFormat: { type: 'string', enum: ['json', 'text'], default: 'text' },
    },
    required: ['prompt'],
  },
  retryPolicy: {
    maxRetries: 2,
    backoff: 'exponential',
    initialDelay: 2000,
  },
  timeout: 180000, // 3 minutes

  async execute(args: unknown): Promise<ToolResult> {
    const { prompt, outputFormat = 'text' } = args as DeepseekHttpArgs;

    logger.info('Calling DeepSeek HTTP endpoint', { promptLength: prompt.length });

    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: prompt }),
      signal: AbortSignal.timeout(170000),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`/ai/chat returned ${res.status}: ${body.slice(0, 200)}`);
    }

    const j = (await res.json()) as { success?: boolean; response?: string; error?: string };
    const content = typeof j.response === 'string' ? j.response : '';
    if (!content) {
      throw new Error(`/ai/chat empty response: ${JSON.stringify(j).slice(0, 200)}`);
    }

    logger.info('DeepSeek HTTP response received', { contentLength: content.length });

    if (outputFormat === 'json') {
      const parsed = extractJsonFromContent(content);
      return { success: true, data: parsed, metadata: {} };
    }
    return { success: true, data: content, metadata: {} };
  },
};
