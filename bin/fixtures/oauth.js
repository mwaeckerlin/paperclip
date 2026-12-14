import { consumeMcpDeviceMintContext, assertCurrentMcpDeviceMint } from "./device-mint-authority.js";
import { requiresMcpDeviceBroker } from "./device-cutover.js";
import { prepareMcpClientMutation, recordMcpClientChange } from "./client-mirror-mutations.js";
import { DELIVERY_QUEUES, notifyDeliveryWork } from "../delivery-work-notifications.js";
import { authorizeExternalBotOperator, externalBotEnabled } from "../external-bot-authority.js";
import { updateAgentConfigurationInTransaction } from "../agent-configuration-transaction.js";
import { instanceSettingsService } from "../instance-settings.js";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { canConfigureAgentConnection } from "../../modules/agent-lifecycle/index.js";
import { and, eq, gt, inArray, isNull, lt, lte, notExists, sql } from "drizzle-orm";
import { z } from "zod";
import { activityLog, agents, authUsers, companies, companyLogos, dotAgentBindings, museAgentBindings, mcpOauthClients, mcpOauthGrants, mcpOauthRequests, mcpOauthTokens, mcpOauthDeviceRequests, mcpOauthMetadataAdmissions, } from "@paperclipai/db";
import { DOT_RUNNER_MCP_PATH, DOT_RUNNER_MCP_SCOPES, PUBLIC_MCP_PATH, PUBLIC_MCP_SCOPES, MUSE_RESOURCE_PATH, MUSE_OAUTH_PATH, MUSE_OAUTH_SCOPES } from "@paperclipai/shared";
import { HttpError } from "../../errors.js";
import { withExternalAdmissionGuard } from "../../modules/external-agents/index.js";
import { assertMuseCurrentAuthority, revokeMuseOAuthGrant } from "../muse-identity.js";
import { boardAuthService } from "../board-auth.js";
import { logActivity } from "../activity-log.js";
import { createClientMetadataResolver, mcpRedirectMatches, validMcpRedirect as validRedirect } from "./client-metadata.js";
import { beginMuseCodeExchange, decideMuseCodeExchange, observeMuseCodeBinding, publishMuseCodeActivities, recordMuseCodeRejection, recordMuseCodeSuccess } from "./muse-oauth-diagnostics.js";
const minute = 60_000;
const accessLifetime = 15 * minute;
const refreshLifetime = 30 * 24 * 60 * minute;
export const hashMcpSecret = (value) => createHash("sha256").update(value).digest("hex");
const invalidGrant = () => new McpOAuthError("invalid_grant", "Authorization is expired, revoked, or invalid.");
export function createPublicMcpOAuth(db, config, options = {}) {
    const mode = options.mode ?? (new URL(config.resource).pathname === DOT_RUNNER_MCP_PATH ? "openai_dot_agent" : "personal");
    const museAgentConnection = mode === "muse_agent", dotAgentConnection = mode === "openai_dot_agent";
    const agentConnection = museAgentConnection || dotAgentConnection;
    async function actorForGrant(grant, queryDb = db) {
        if (grant.revokedAt || grant.resource !== config.resource)
            throw invalidGrant();
        const access = await boardAuthService(queryDb).resolveBoardAccess(grant.userId);
        const membership = access.memberships.find((m) => m.companyId === grant.companyId && m.status === "active");
        const [company] = await queryDb.select({ status: companies.status }).from(companies).where(eq(companies.id, grant.companyId));
        if (!access.user || !membership || !company || company.status === "archived")
            throw invalidGrant();
        if (agentConnection) {
            if (grant.purpose !== "agent" || !grant.scopes.includes("paperclip:agent"))
                throw invalidGrant();
            if (membership.membershipRole === "viewer")
                throw invalidGrant();
            if (!grant.agentId) {
                if (museAgentConnection)
                    throw invalidGrant();
                return { type: "none", source: "mcp_oauth", companyId: grant.companyId };
            }
            const [agent] = await queryDb.select().from(agents).where(and(eq(agents.id, grant.agentId), eq(agents.companyId, grant.companyId)));
            // Paused Dot connections retain only the broker's fence inbox and ack
            // authority. Each task/tool method independently rejects paused agents.
            if (!agent || ["terminated", "pending_approval"].includes(agent.status))
                throw invalidGrant();
            if (museAgentConnection) {
                if (!grant.scopes.includes("offline_access"))
                    throw invalidGrant();
                const [binding] = await queryDb.select().from(museAgentBindings).where(and(eq(museAgentBindings.grantId, grant.id), eq(museAgentBindings.companyId, grant.companyId), eq(museAgentBindings.agentId, agent.id), eq(museAgentBindings.operatorId, grant.userId), isNull(museAgentBindings.revokedAt)));
                if (!binding || !binding.workerActivityAt || binding.workerActivityAt.getTime() + refreshLifetime <= Date.now())
                    throw invalidGrant();
                await assertMuseCurrentAuthority(queryDb, binding, true, true);
            }
            return { type: "agent", source: "mcp_oauth", agentId: agent.id, companyId: grant.companyId };
        }
        if (grant.purpose !== "personal")
            throw invalidGrant();
        return {
            type: "board", source: "mcp_oauth", userId: grant.userId,
            userName: access.user.name, userEmail: access.user.email,
            // Even instance administrators get only the explicitly consented company.
            companyIds: [grant.companyId], memberships: [membership], isInstanceAdmin: false,
        };
    }
    return { actorForGrant };
}
