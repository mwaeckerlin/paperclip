import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { agentApiKeyScopeSchema } from "@paperclipai/shared";
import { agentApiKeys, agents, authSessions, boardApiKeys, dotAgentBindings, heartbeatRuns, mcpOauthGrants, museAgentBindings } from "@paperclipai/db";
import { forbidden } from "../errors.js";
import { resolveDeploymentMode } from "../config-file.js";
import { isCloudManagedInstance } from "./cloud-instance.js";
import { boardAuthService } from "./board-auth.js";
export async function restoreCaseHandoffActor(db, row, issue, sourceAuthorizer, cloudAuthority) {
    const parsed = actorContextSchema.safeParse(row.actorContext);
    if (!parsed.success || parsed.data.actorType !== row.actorType || parsed.data.actorId !== row.actorId ||
        parsed.data.companyId !== row.companyId || !parsed.data.source)
        throw forbidden("Handoff original actor context is unavailable");
    const context = parsed.data;
    const source = context.source;
    if (!source)
        throw forbidden("Handoff original actor context is unavailable");
    if (row.actorType === "user") {
        if (source === "local_implicit") {
            if (isCloudManagedInstance() || resolveDeploymentMode() !== "local_trusted")
                throw forbidden("Handoff local board authority is unavailable");
            return { type: "board", userId: row.actorId, source: "local_implicit" };
        }
        if (!["session", "board_key", "mcp_oauth", "cloud_tenant"].includes(source))
            throw forbidden("Handoff board authority is unavailable");
        if (source === "cloud_tenant") {
            if (!isCurrentCloudTenantAuthority(row.actorId, cloudAuthority))
                throw forbidden("Current Cloud tenant authority is unavailable");
            if (cloudAuthority.role === "viewer")
                throw forbidden("Current Cloud tenant membership does not allow task assignment");
        }
        const access = await boardAuthService(db).resolveBoardAccess(row.actorId);
        if (!access.user)
            throw forbidden("Handoff original user is unavailable");
        if (source === "cloud_tenant" && !access.companyIds.includes(row.companyId))
            throw forbidden("Handoff original user is not a current company member");
        if (source === "board_key") {
            if (!context.keyId)
                throw forbidden("Handoff board key context is unavailable");
            const [key] = await db.select().from(boardApiKeys).where(and(eq(boardApiKeys.id, context.keyId), eq(boardApiKeys.userId, row.actorId), isNull(boardApiKeys.revokedAt)));
            if (!key || (key.expiresAt && key.expiresAt.getTime() <= Date.now()))
                throw forbidden("Handoff board key was revoked or expired");
        }
        if (source === "session") {
            if (!context.sessionId)
                throw forbidden("Handoff board session context is unavailable");
            const [session] = await db.select().from(authSessions).where(and(eq(authSessions.id, context.sessionId), eq(authSessions.userId, row.actorId)));
            if (!session || session.expiresAt.getTime() <= Date.now())
                throw forbidden("Handoff board session was revoked or expired");
        }
        // Cloud/MCP authority cannot be elevated by a local instance-admin row.
        const isInstanceAdmin = source === "cloud_tenant" ? await isCurrentCloudOwnerInstanceAdmin(db, row.actorId, cloudAuthority)
            : source !== "mcp_oauth" && access.isInstanceAdmin;
        if (source === "cloud_tenant" && !isCurrentCloudTenantAuthority(row.actorId, cloudAuthority))
            throw forbidden("Current Cloud tenant authority is unavailable");
        return { type: "board", userId: row.actorId, source, companyIds: access.companyIds, isInstanceAdmin };
    }
}
