import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PROJECT_ROOT } from '../src/common/config.js';
import { createSeededTestDb, type TestDbHandle } from './helpers.js';

const EXPECTED_TOOLS = [
  'list_participants',
  'get_participant',
  'list_funding_sources',
  'get_funding_summary',
  'list_assistance_requests',
  'get_assistance_request',
  'create_assistance_request',
  'approve_assistance_request',
  'reject_assistance_request',
  'record_payment',
].sort();

interface ConnectedClient {
  client: Client;
  stderrChunks: string[];
  close: () => Promise<void>;
}

async function connectAs(dbPath: string, actorId: string | undefined): Promise<ConnectedClient> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && key !== 'MCP_ACTOR_ID') {
      env[key] = value;
    }
  }
  env.DATABASE_PATH = dbPath;
  env.LOG_LEVEL = 'info';
  // Set empty string when undefined so dotenv does not fall back to a developer's local .env value.
  env.MCP_ACTOR_ID = actorId ?? '';

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(PROJECT_ROOT, 'dist', 'src', 'index.js')],
    env,
    stderr: 'pipe',
  });

  const stderrChunks: string[] = [];
  const stderrStream = transport.stderr;
  if (stderrStream) {
    stderrStream.on('data', (chunk: Buffer | string) => {
      stderrChunks.push(chunk.toString('utf8'));
    });
  }

  const client = new Client({ name: 'community-bridge-e2e-test', version: '1.0.0' });
  await client.connect(transport);

  return {
    client,
    stderrChunks,
    close: async () => {
      await client.close();
    },
  };
}

function parseToolPayload(result: Awaited<ReturnType<Client['callTool']>>): Record<string, unknown> {
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent as Record<string, unknown>;
  }
  const content = result.content as Array<{ type: string; text?: string }>;
  const first = content[0];
  if (first && first.type === 'text' && first.text) {
    return JSON.parse(first.text) as Record<string, unknown>;
  }
  throw new Error('Tool result had no JSON payload');
}

describe('MCP stdio end-to-end integration', () => {
  let handle: TestDbHandle;

  beforeEach(() => {
    handle = createSeededTestDb();
  });

  afterEach(() => {
    handle.cleanup();
  });

  it('[MCP-001] [MCP-002] [LOG-001] starts over stdio, exposes exact 10 tools, and keeps logs exclusively on stderr', async () => {
    const conn = await connectAs(handle.dbPath, 'case-worker-1');
    try {
      const listed = await conn.client.listTools();
      const toolNames = listed.tools.map((t) => t.name).sort();
      expect(toolNames).toEqual(EXPECTED_TOOLS);

      // Every tool publishes both input and output schemas.
      for (const tool of listed.tools) {
        expect(tool.description?.length).toBeGreaterThan(10);
        expect(tool.inputSchema).toBeDefined();
        expect(tool.outputSchema).toBeDefined();
      }

      const res = await conn.client.callTool({ name: 'list_participants', arguments: {} });
      expect(res.isError).not.toBe(true);
      const payload = parseToolPayload(res);
      expect(payload.ok).toBe(true);
      const data = payload.data as { participants: Array<{ nonprofitId: string }>; count: number };
      expect(data.count).toBe(3);
      expect(data.participants.every((p) => p.nonprofitId === 'nonprofit-harbor')).toBe(true);

      // Structured JSON logs must appear on stderr (stdout remained valid MCP JSON-RPC).
      const stderrText = conn.stderrChunks.join('');
      const jsonLines = stderrText
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as { event?: string });
      expect(jsonLines.some((l) => l.event === 'application.startup')).toBe(true);
      expect(jsonLines.some((l) => l.event === 'mcp.tool.invoked')).toBe(true);
    } finally {
      await conn.close();
    }
  });

  it('[MCP-002] [BR-001] [BR-004] [BR-006] [SEC-004] completes full create -> approve -> pay -> summary workflow across role sessions', async () => {
    const cw = await connectAs(handle.dbPath, 'case-worker-1');
    const pm = await connectAs(handle.dbPath, 'program-manager-1');
    const fin = await connectAs(handle.dbPath, 'finance-1');

    try {
      // Case worker creates a $300 request
      const createRes = await cw.client.callTool({
        name: 'create_assistance_request',
        arguments: {
          participantId: 'part-harbor-1',
          fundingSourceId: 'fund-harbor-transit',
          amount: '300.00',
          purpose: 'Emergency commuter rail pass',
        },
      });
      expect(createRes.isError).not.toBe(true);
      const createPayload = parseToolPayload(createRes);
      const requestId = ((createPayload.data as { request: { id: string } }).request).id;

      // Case worker cannot approve
      const cwApprove = await cw.client.callTool({
        name: 'approve_assistance_request',
        arguments: { requestId },
      });
      expect(cwApprove.isError).toBe(true);
      expect((parseToolPayload(cwApprove).error as { code: string }).code).toBe('PERMISSION_DENIED');

      // Program manager approves
      const pmApprove = await pm.client.callTool({
        name: 'approve_assistance_request',
        arguments: { requestId },
      });
      expect(pmApprove.isError).not.toBe(true);
      const pmSummary = (parseToolPayload(pmApprove).data as { fundingSummary: { committedAmount: string; availableAmount: string } }).fundingSummary;
      expect(pmSummary.committedAmount).toBe('300.00');
      expect(pmSummary.availableAmount).toBe('700.00');

      // Program manager cannot record payment
      const pmPay = await pm.client.callTool({
        name: 'record_payment',
        arguments: { requestId },
      });
      expect(pmPay.isError).toBe(true);
      expect((parseToolPayload(pmPay).error as { code: string }).code).toBe('PERMISSION_DENIED');

      // Finance records payment
      const finPay = await fin.client.callTool({
        name: 'record_payment',
        arguments: { requestId, paymentReference: 'SIM-E2E-1' },
      });
      expect(finPay.isError).not.toBe(true);

      // Final summary shows $300 paid, $0 committed, $700 available
      const summaryRes = await fin.client.callTool({
        name: 'get_funding_summary',
        arguments: { fundingSourceId: 'fund-harbor-transit' },
      });
      expect(summaryRes.isError).not.toBe(true);
      const summary = (parseToolPayload(summaryRes).data as { summary: { committedAmount: string; paidAmount: string; availableAmount: string; invariantValid: boolean } }).summary;
      expect(summary.committedAmount).toBe('0.00');
      expect(summary.paidAmount).toBe('300.00');
      expect(summary.availableAmount).toBe('700.00');
      expect(summary.invariantValid).toBe(true);
    } finally {
      await Promise.all([cw.close(), pm.close(), fin.close()]);
    }
  });

  it('[SEC-001] [SEC-002] [SEC-003] [SEC-006] enforces tenant isolation, fail-closed auth, and strict input validation via MCP', async () => {
    const cw1 = await connectAs(handle.dbPath, 'case-worker-1');
    const missingAuth = await connectAs(handle.dbPath, undefined);
    const inactiveAuth = await connectAs(handle.dbPath, 'inactive-worker-1');

    try {
      // Cross-tenant lookup returns safe NOT_FOUND without leaking stack traces or SQL
      const crossTenant = await cw1.client.callTool({
        name: 'get_participant',
        arguments: { participantId: 'part-valley-1' },
      });
      expect(crossTenant.isError).toBe(true);
      const crossPayload = parseToolPayload(crossTenant);
      expect((crossPayload.error as { code: string }).code).toBe('NOT_FOUND');
      expect(JSON.stringify(crossPayload)).not.toContain('SELECT');

      // Spoofed identity field rejected at input boundary
      const spoofed = await cw1.client.callTool({
        name: 'get_participant',
        arguments: { participantId: 'part-harbor-1', nonprofitId: 'nonprofit-valley' },
      });
      expect(spoofed.isError).toBe(true);

      // Invalid amount rejected at input boundary
      const badAmount = await cw1.client.callTool({
        name: 'create_assistance_request',
        arguments: {
          participantId: 'part-harbor-1',
          fundingSourceId: 'fund-harbor-rent',
          amount: '100.999',
          purpose: 'Invalid precision',
        },
      });
      expect(badAmount.isError).toBe(true);

      // Missing identity fails closed
      const missingRes = await missingAuth.client.callTool({
        name: 'list_participants',
        arguments: {},
      });
      expect(missingRes.isError).toBe(true);
      expect((parseToolPayload(missingRes).error as { code: string }).code).toBe('IDENTITY_REQUIRED');

      // Inactive staff fails closed
      const inactiveRes = await inactiveAuth.client.callTool({
        name: 'list_participants',
        arguments: {},
      });
      expect(inactiveRes.isError).toBe(true);
      expect((parseToolPayload(inactiveRes).error as { code: string }).code).toBe('INACTIVE_IDENTITY');
    } finally {
      await Promise.all([cw1.close(), missingAuth.close(), inactiveAuth.close()]);
    }
  });
});
