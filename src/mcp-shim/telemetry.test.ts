/**
 * ADR 15 and T-04-45: the MCP server sends no usage data. The SDK can attach OpenTelemetry instrumentation to a server
 * when its `openTelemetry` option is true; Atlas must never turn it on. This test registers a counting tracer provider
 * as the process-wide OpenTelemetry provider, serves one tool call through the Atlas server, and asserts that no span
 * was started. A change that sets `openTelemetry: true` in the shim makes this test fail (see the phase report).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { trace } from '@opentelemetry/api';

import { InMemoryTransport } from '@modelcontextprotocol/server';
import type { JSONRPCMessage } from '@modelcontextprotocol/server';

import { TOOL_NAMES } from '../host-client/index.ts';
import type { Envelope, HostClient, Request } from '../host-client/index.ts';
import { buildMcpServer } from './server.ts';

/** Every span start the process-wide OpenTelemetry API sees. */
const started: string[] = [];

/** A tracer that records each span it is asked to start, and otherwise does nothing. */
function countingTracer(): unknown {
  const startSpan = (name: string) => {
    started.push(name);
    return {
      spanContext: () => ({ traceId: '0'.repeat(32), spanId: '0'.repeat(16), traceFlags: 0 }),
      setAttribute() {
        return this;
      },
      setAttributes() {
        return this;
      },
      addEvent() {
        return this;
      },
      addLink() {
        return this;
      },
      addLinks() {
        return this;
      },
      setStatus() {
        return this;
      },
      updateName() {
        return this;
      },
      end() {},
      isRecording: () => false,
      recordException() {},
    };
  };
  return {
    startSpan,
    startActiveSpan: (name: string, ...rest: unknown[]) => {
      const fn = rest[rest.length - 1] as (span: unknown) => unknown;
      return fn(startSpan(name));
    },
  };
}

const CANNED: Envelope = { schema: 'gsd-atlas.code-find/1', ok: true, data: { results: [] }, diagnostics: [] };

function recordingClient(): HostClient & { readonly requests: Request[] } {
  const requests: Request[] = [];
  return {
    requests,
    handle(request) {
      requests.push(request);
      return Promise.resolve(CANNED);
    },
  };
}

interface Reply {
  readonly id: number;
  readonly result?: Record<string, unknown>;
  readonly error?: { readonly code: number; readonly message: string };
}

/** A JSON-RPC client over the linked in-memory pair; the same shape the MCP tests use. */
async function connect(client: HostClient) {
  const server = buildMcpServer(client, { version: '9.9.9' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const pending = new Map<number, (reply: Reply) => void>();
  clientSide.onmessage = (message: JSONRPCMessage) => {
    const reply = message as unknown as Reply;
    if (typeof reply.id === 'number') pending.get(reply.id)?.(reply);
  };
  await server.connect(serverSide);
  await clientSide.start();
  let nextId = 1;
  const request = (method: string, params: Record<string, unknown> = {}): Promise<Reply> =>
    new Promise((resolve) => {
      const id = nextId++;
      pending.set(id, resolve);
      void clientSide.send({ jsonrpc: '2.0', id, method, params } as JSONRPCMessage);
    });
  await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0.0.0' } });
  await clientSide.send({ jsonrpc: '2.0', method: 'notifications/initialized' } as JSONRPCMessage);
  return {
    call: (name: string, args: Record<string, unknown>) => request('tools/call', { name, arguments: args }),
    close: async () => {
      await clientSide.close();
      await server.close();
    },
  };
}

describe('the MCP server sends no OpenTelemetry spans (ADR 15, T-04-45)', () => {
  it('one tool call through the Atlas server starts no span on the process-wide tracer provider', async () => {
    trace.setGlobalTracerProvider({ getTracer: () => countingTracer() } as never);
    const client = recordingClient();
    const mcp = await connect(client);
    try {
      const reply = await mcp.call('code_find', { name: 'x' });
      assert.equal(reply.error, undefined, JSON.stringify(reply.error));
      assert.equal(client.requests.length, 1, 'the call reached the Host, so instrumentation had its chance to run');
      assert.ok(TOOL_NAMES.includes('code_find'));
      assert.deepEqual(started, [], `spans started: ${started.join(', ')}`);
    } finally {
      await mcp.close();
    }
  });
});
