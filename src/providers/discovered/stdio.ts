// MCP servers the owner adds as a program on their own computer.
//
// The engine runs on the owner's machine, so a stdio MCP server is a child process of
// this process: the command the owner typed, nothing more. It is spawned only when a
// tool from it is listed or called, it is closed after a minute of quiet, and nothing
// starts it at boot.
import { createHash } from 'node:crypto';
import type { DiscoveredCatalog, DiscoveredTool, DiscoveredTransport } from '../../ports/discovered.ts';
import { withoutSchemaPatterns } from '../../shared/json-schema.ts';
import { mcpFiles } from '../app-files.ts';

export interface StdioServerSpec {
  command: string;
  args: string[];
  env?: Record<string, string>;
  cwd?: string;
}

const idleMs = 60_000;
const requestTimeoutMs = 600_000;

interface Pooled {
  ready: Promise<unknown>;
  active: number;
  timer?: NodeJS.Timeout;
  closed?: boolean;
}

type Sdk = {
  Client: typeof import('@modelcontextprotocol/sdk/client/index.js').Client;
  StdioClientTransport: typeof import('@modelcontextprotocol/sdk/client/stdio.js').StdioClientTransport;
};

let sdkPromise: Promise<Sdk> | undefined;
function loadSdk() {
  sdkPromise ??= Promise.all([
    import('@modelcontextprotocol/sdk/client/index.js'),
    import('@modelcontextprotocol/sdk/client/stdio.js'),
  ])
    .then(([index, stdio]) => ({
      Client: index.Client,
      StdioClientTransport: stdio.StdioClientTransport,
    }))
    .catch((error) => {
      sdkPromise = undefined;
      throw error;
    });
  return sdkPromise;
}

const pools = new Map<string, Pooled>();

function specKey(spec: StdioServerSpec) {
  return createHash('sha256')
    .update(JSON.stringify([spec.command, spec.args, spec.env ?? {}, spec.cwd ?? '']))
    .digest('hex');
}

function release(key: string, entry: Pooled) {
  if (pools.get(key) === entry) pools.delete(key);
  clearTimeout(entry.timer);
  if (entry.closed) return;
  entry.closed = true;
  void (entry.ready as Promise<{ close(): Promise<void> }>)
    .then((client) => client.close())
    .catch(() => {});
}

async function connect(spec: StdioServerSpec) {
  const { Client, StdioClientTransport } = await loadSdk();
  const client = new Client({ name: 'nod', version: '0.1.0' });
  const transport = new StdioClientTransport({
    command: spec.command,
    args: spec.args,
    ...(spec.env ? { env: { ...process.env, ...spec.env } as Record<string, string> } : {}),
    ...(spec.cwd ? { cwd: spec.cwd } : {}),
    stderr: 'pipe',
  });
  await client.connect(transport, { timeout: 60_000 });
  return client;
}

async function withServer<T>(
  spec: StdioServerSpec,
  operation: (
    client: { listTools(input?: { cursor?: string }, options?: unknown): Promise<unknown>; callTool(input: { name: string; arguments: Record<string, unknown> }, schema?: unknown, options?: unknown): Promise<unknown>; getInstructions?(): string | undefined },
    options: Record<string, unknown>,
  ) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  signal?.throwIfAborted();
  const key = specKey(spec);
  let entry = pools.get(key);
  if (!entry) {
    const created: Pooled = { ready: connect(spec), active: 0 };
    (created.ready as Promise<unknown>).catch(() => release(key, created));
    pools.set(key, (entry = created));
  }
  const current = entry;
  current.active++;
  clearTimeout(current.timer);
  try {
    const client = (await (signal
      ? Promise.race([
          current.ready,
          new Promise<never>((_resolve, reject) =>
            signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
          ),
        ])
      : current.ready)) as Parameters<typeof operation>[0];
    signal?.throwIfAborted();
    const result = await operation(client, {
      ...(signal ? { signal } : {}),
      timeout: requestTimeoutMs,
      onprogress: () => {},
      resetTimeoutOnProgress: true,
      maxTotalTimeout: 3_600_000,
    });
    signal?.throwIfAborted();
    return result;
  } catch (error) {
    release(key, current);
    throw error;
  } finally {
    current.active--;
    if (!current.active) {
      if (pools.get(key) !== current) release(key, current);
      else {
        current.timer = setTimeout(() => release(key, current), idleMs);
        current.timer.unref();
      }
    }
  }
}

// The exact command line the owner approved, for the log and the dialog.
export function stdioCommandLine(spec: StdioServerSpec) {
  const quote = (value: string) => (/^[A-Za-z0-9_@%+=:,./\\-]+$/.test(value) ? value : `"${value}"`);
  return [spec.command, ...spec.args].map(quote).join(' ');
}

export function createStdioMcpTransport(spec: StdioServerSpec): DiscoveredTransport {
  return {
    async validateEndpoint(endpoint) {
      // Nothing to check in the address; prove the program answers by listing its tools.
      await withServer(spec, (client, options) => client.listTools({}, options));
      return endpoint;
    },
    async http() {
      throw new Error('This MCP server is a program on your computer, not an address.');
    },
    listTools: (_endpoint, _headers, signal) =>
      withServer(
        spec,
        async (client, options) => {
          const tools: DiscoveredTool[] = [];
          let cursor: string | undefined;
          for (let page = 0; page < 20; page += 1) {
            const listed = (await client.listTools(cursor ? { cursor } : {}, options)) as {
              tools: {
                name: string;
                description?: string;
                inputSchema: unknown;
                annotations?: Record<string, unknown>;
              }[];
              nextCursor?: string;
            };
            tools.push(
              ...listed.tools.map((tool) => ({
                name: tool.name,
                ...(tool.description ? { description: tool.description } : {}),
                inputSchema: withoutSchemaPatterns(tool.inputSchema),
                ...(tool.annotations ? { annotations: tool.annotations } : {}),
              })),
            );
            cursor = listed.nextCursor;
            if (!cursor) break;
          }
          const instructions = client.getInstructions?.();
          const catalog: DiscoveredCatalog = { tools, ...(instructions ? { instructions } : {}) };
          return catalog;
        },
        signal,
      ),
    async callTool(_endpoint, _headers, name, input, signal) {
      const result = (await withServer(
        spec,
        (client, options) => client.callTool({ name, arguments: input }, undefined, options),
        signal,
      )) as { isError?: boolean; content?: unknown; structuredContent?: unknown };
      if (result.isError) {
        const blocks = Array.isArray(result.content)
          ? (result.content as Array<{ text?: string }>)
          : [];
        const text = blocks
          .map((block) => block.text ?? '')
          .join('\n')
          .trim();
        throw new Error(
          `The MCP tool failed: ${(text || JSON.stringify(result.content ?? null)).slice(0, 40_000)}`,
        );
      }
      const compact = result.structuredContent
        ? { structuredContent: result.structuredContent, content: result.content }
        : { content: result.content };
      return mcpFiles(compact);
    },
  };
}
