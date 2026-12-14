import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, asc, eq, gt, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { activityLog, agentApiKeys, agents, authUsers, boardApiKeys, cliAuthChallenges, companies, companyMemberships, instanceUserRoles, } from "@paperclipai/db";
import { AGENT_ROLES, deriveAgentUrlKey, } from "@paperclipai/shared";
import { badRequest, conflict, forbidden, notFound } from "../errors.js";
import { logActivity, publishActivity } from "./activity-log.js";
import { createHeadlessAgentInTransaction } from "./agent-lifecycle.js";
import { authorizationService } from "./authorization.js";
import { logger } from "../middleware/logger.js";
export const BOARD_API_KEY_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const CLI_AUTH_CHALLENGE_TTL_MS = 10 * 60 * 1000;
const BOARD_API_KEY_TOUCH_DEBOUNCE_MS = 60_000;
const BOARD_API_KEY_TOUCH_CACHE_MAX = 1_000;
export function boardAuthService(db) {
    const touchedBoardApiKeys = new Map();
    async function findBoardApiKeyByToken(token) {
        const tokenHash = hashBearerToken(token);
        const now = new Date();
        return db
            .select()
            .from(boardApiKeys)
            .where(and(eq(boardApiKeys.keyHash, tokenHash), isNull(boardApiKeys.revokedAt)))
            .then((rows) => rows.find((row) => !row.expiresAt || row.expiresAt.getTime() > now.getTime()) ?? null);
    }
}
