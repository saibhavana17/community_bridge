import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PROJECT_ROOT } from '../src/common/config.js';
import { resetDatabaseFile } from './reset-db.js';

async function connectRole(dbPath: string, actorId: string): Promise<Client> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined) {
      env[k] = v;
    }
  }
  env.DATABASE_PATH = dbPath;
  env.MCP_ACTOR_ID = actorId;
  env.LOG_LEVEL = 'silent';

  const compiledEntry = path.join(PROJECT_ROOT, 'dist', 'src', 'index.js');
  const useCompiled = fs.existsSync(compiledEntry);

  const transport = new StdioClientTransport({
    command: useCompiled ? process.execPath : 'pnpm',
    args: useCompiled ? [compiledEntry] : ['exec', 'tsx', path.join(PROJECT_ROOT, 'src', 'index.ts')],
    env,
    stderr: 'inherit',
  });

  const client = new Client({ name: `community-bridge-demo-${actorId}`, version: '1.0.0' });
  await client.connect(transport);
  return client;
}

function readStructured(result: Awaited<ReturnType<Client['callTool']>>): Record<string, unknown> {
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent as Record<string, unknown>;
  }
  throw new Error('Expected structuredContent in MCP tool result');
}

async function main(): Promise<void> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'community-bridge-demo-'));
  const dbPath = path.join(tmpDir, 'demo.sqlite');
  resetDatabaseFile(dbPath);

  console.log('=== Community Bridge MCP Server Demo ===');
  console.log(`Temporary demo database: ${dbPath}\n`);

  const caseWorker = await connectRole(dbPath, 'case-worker-1');
  const programManager = await connectRole(dbPath, 'program-manager-1');
  const finance = await connectRole(dbPath, 'finance-1');

  try {
    // 1. Tool discovery
    const tools = await caseWorker.listTools();
    console.log(`1. Discovered ${tools.tools.length} MCP tools:`);
    console.log(`   ${tools.tools.map((t) => t.name).join(', ')}\n`);

    // 2. Initial funding summary (Harbor Aid - Rapid Transit Support: $1,000.00)
    const initialSummaryRes = readStructured(
      await caseWorker.callTool({ name: 'get_funding_summary', arguments: { fundingSourceId: 'fund-harbor-transit' } }),
    );
    const initial = (initialSummaryRes.data as { summary: Record<string, unknown> }).summary;
    console.log('2. Initial summary (fund-harbor-transit):');
    console.log(`   Allocation=$${initial.allocationAmount} Committed=$${initial.committedAmount} Paid=$${initial.paidAmount} Available=$${initial.availableAmount}\n`);

    // 3. Case Worker creates a $300.00 request (PENDING, does not reserve funds)
    const createdRes = readStructured(
      await caseWorker.callTool({
        name: 'create_assistance_request',
        arguments: {
          participantId: 'part-harbor-1',
          fundingSourceId: 'fund-harbor-transit',
          amount: '300.00',
          purpose: 'Monthly commuter transit pass',
        },
      }),
    );
    const createdData = createdRes.data as { request: { id: string; status: string }; fundingSummary: Record<string, unknown> };
    const requestId = createdData.request.id;
    console.log(`3. Case Worker created request ${requestId} (status=${createdData.request.status})`);
    console.log(`   Available after CREATE: $${createdData.fundingSummary.availableAmount} (unchanged)\n`);

    // 4. Program Manager approves the request (reserves $300.00)
    const approvedRes = readStructured(
      await programManager.callTool({ name: 'approve_assistance_request', arguments: { requestId } }),
    );
    const approvedData = approvedRes.data as { request: { status: string }; fundingSummary: Record<string, unknown> };
    console.log(`4. Program Manager approved request ${requestId} (status=${approvedData.request.status})`);
    console.log(`   Committed=$${approvedData.fundingSummary.committedAmount} Paid=$${approvedData.fundingSummary.paidAmount} Available=$${approvedData.fundingSummary.availableAmount}\n`);

    // 5. Finance records simulated payment (moves $300.00 from committed to paid)
    const paidRes = readStructured(
      await finance.callTool({
        name: 'record_payment',
        arguments: { requestId, paymentReference: 'SIM-DEMO-2026' },
      }),
    );
    const paidData = paidRes.data as { request: { status: string; paymentReference: string }; fundingSummary: Record<string, unknown> };
    console.log(`5. Finance recorded payment (status=${paidData.request.status}, ref=${paidData.request.paymentReference})`);
    console.log(`   Committed=$${paidData.fundingSummary.committedAmount} Paid=$${paidData.fundingSummary.paidAmount} Available=$${paidData.fundingSummary.availableAmount} InvariantValid=${paidData.fundingSummary.invariantValid}\n`);

    // 6. Cross-tenant access denial check
    const crossTenant = readStructured(
      await caseWorker.callTool({ name: 'get_participant', arguments: { participantId: 'part-valley-1' } }),
    );
    const crossErr = crossTenant.error as { code: string; message: string };
    console.log(`6. Cross-tenant access check (Harbor Aid -> Valley Care): ok=${crossTenant.ok}, code=${crossErr.code}`);

    console.log('\n=== Demo completed successfully ===');
  } finally {
    await Promise.all([caseWorker.close(), programManager.close(), finance.close()]);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err: unknown) => {
  console.error('Demo failed:', err);
  process.exit(1);
});
