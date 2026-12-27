import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  handleApproveAssistanceRequest,
  handleCreateAssistanceRequest,
  handleGetAssistanceRequest,
  handleListAssistanceRequests,
  handleRecordPayment,
  handleRejectAssistanceRequest,
} from '../controllers/assistance-request.controller.js';
import {
  handleGetFundingSummary,
  handleListFundingSources,
} from '../controllers/funding.controller.js';
import {
  handleGetParticipant,
  handleListParticipants,
} from '../controllers/participant.controller.js';
import { TOOL_DEFINITIONS } from '../mcp/tool-definitions.js';
import { executeTool, type ServerDependencies } from '../mcp/tool-handler.js';

/**
 * Registers all 10 Community Bridge MCP tools onto the server, routing each tool call
 * through the shared execution wrapper to its corresponding domain controller.
 */
export function registerToolRoutes(server: McpServer, deps: ServerDependencies): void {
  // Participant routes
  server.registerTool('list_participants', TOOL_DEFINITIONS.list_participants, (args) =>
    executeTool(deps, 'list_participants', args, handleListParticipants),
  );
  server.registerTool('get_participant', TOOL_DEFINITIONS.get_participant, (args) =>
    executeTool(deps, 'get_participant', args, handleGetParticipant),
  );

  // Funding routes
  server.registerTool('list_funding_sources', TOOL_DEFINITIONS.list_funding_sources, (args) =>
    executeTool(deps, 'list_funding_sources', args, handleListFundingSources),
  );
  server.registerTool('get_funding_summary', TOOL_DEFINITIONS.get_funding_summary, (args) =>
    executeTool(deps, 'get_funding_summary', args, handleGetFundingSummary),
  );

  // Assistance request routes
  server.registerTool(
    'list_assistance_requests',
    TOOL_DEFINITIONS.list_assistance_requests,
    (args) => executeTool(deps, 'list_assistance_requests', args, handleListAssistanceRequests),
  );
  server.registerTool('get_assistance_request', TOOL_DEFINITIONS.get_assistance_request, (args) =>
    executeTool(deps, 'get_assistance_request', args, handleGetAssistanceRequest),
  );
  server.registerTool(
    'create_assistance_request',
    TOOL_DEFINITIONS.create_assistance_request,
    (args) => executeTool(deps, 'create_assistance_request', args, handleCreateAssistanceRequest),
  );
  server.registerTool(
    'approve_assistance_request',
    TOOL_DEFINITIONS.approve_assistance_request,
    (args) => executeTool(deps, 'approve_assistance_request', args, handleApproveAssistanceRequest),
  );
  server.registerTool(
    'reject_assistance_request',
    TOOL_DEFINITIONS.reject_assistance_request,
    (args) => executeTool(deps, 'reject_assistance_request', args, handleRejectAssistanceRequest),
  );
  server.registerTool('record_payment', TOOL_DEFINITIONS.record_payment, (args) =>
    executeTool(deps, 'record_payment', args, handleRecordPayment),
  );
}
