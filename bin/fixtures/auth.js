import { createHash, timingSafeEqual } from "node:crypto";
import { and, eq, exists, isNull, sql } from "drizzle-orm";
import { activityLog, agentApiKeys, agents, authUsers, companies, companyMemberships, heartbeatRuns, instanceUserRoles, principalPermissionGrants, } from "@paperclipai/db";
import { boardAuthService } from "../services/board-auth.js";
import { forbidden, unauthorized, unprocessable } from "../errors.js";
export function actorMiddleware(db, opts) {
    const boardAuth = boardAuthService(db);
        const token = authHeader.slice("bearer".length).trim();
        if (!token) {
            next(unauthorized("Empty bearer token; provide valid agent credentials and retry"));
            return;
        }
        const verifiedClaims = verifyLocalAgentJwt(token);
        const boardKey = verifiedClaims ? null : await boardAuth.findBoardApiKeyByToken(token);
        if (boardKey) {
            const access = await boardAuth.resolveBoardAccess(boardKey.userId);
            if (access.user) {
                await boardAuth.touchBoardApiKey(boardKey.id);
                const scopedCompanyIds = boardKey.companyId
                    ? access.companyIds.filter((id) => id === boardKey.companyId)
                    : access.companyIds;
                const scopedMemberships = boardKey.companyId
                    ? access.memberships.filter((m) => m.companyId === boardKey.companyId)
                    : access.memberships;
                const hasKeyRestriction = Boolean(boardKey.companyId || boardKey.lockedProfile || boardKey.scopes);
                req.actor = {
                    type: "board",
                    userId: boardKey.userId,
                    userName: access.user?.name ?? null,
                    userEmail: access.user?.email ?? null,
                    companyIds: scopedCompanyIds,
                    memberships: scopedMemberships,
                    isInstanceAdmin: hasKeyRestriction ? false : access.isInstanceAdmin,
                    ignoreInstanceAdmin: hasKeyRestriction ? true : undefined,
                    keyId: boardKey.id,
                    keyCompanyId: boardKey.companyId ?? null,
                    keyLockedProfile: boardKey.lockedProfile ?? null,
                    keyScopes: boardKey.scopes ?? null,
                    runId: runIdHeader || undefined,
                    source: "board_key",
                };
                if (isCloudManagedInstance() && (!hasKeyRestriction && access.isInstanceAdmin || scopedCompanyIds.length)) {
                    _res.once("finish", () => { if (_res.statusCode >= 200 && _res.statusCode < 400)
                        idleApiActivity.record(); });
                }
                next();
                return;
            }
        }
        const key = verifiedClaims ? null : await db
            .select()
            .from(agentApiKeys)
            .where(and(eq(agentApiKeys.keyHash, hashToken(token)), isNull(agentApiKeys.revokedAt)))
            .then((rows) => rows.find((row) => !row.expiresAt || row.expiresAt.getTime() > Date.now()) ?? null);
}
