import { and, eq, inArray, ne, notInArray, sql } from "drizzle-orm";
import { agents, companyMemberships, companySecretBindings, companySecrets, connectionGrantDelegations, connectionGrantMembers, connectionGrants, instanceUserRoles, issues, principalPermissionGrants, toolAccessAuditEvents, toolConnections, userSecretDeclarations, } from "@paperclipai/db";
import { conflict } from "../errors.js";
import { authorizationService } from "./authorization.js";
export function accessService(db) {
    const authorization = authorizationService(db);
    async function memberAccessTransaction(operation) {
        for (let attempt = 0;; attempt++) {
            try {
                return await db.transaction(operation);
            }
            catch (error) {
                const failure = error;
                if ((failure?.cause?.code ?? failure?.code) !== "55P03")
                    throw error;
                if (attempt >= 2)
                    throw conflict("Member access changed during cleanup. Try again.", { retryable: true });
            }
        }
    }
    return {
        isInstanceAdmin,
        decide,
        decideReads: authorization.decideReads,
        projectDiscoveryCandidateIds: authorization.projectDiscoveryCandidateIds,
        canUser,
        hasPermission,
        getMembership,
        getMemberById,
        ensureMembership,
        listMembers,
        listActiveUserMemberships,
        copyActiveUserMemberships,
        ensureRoleDefaultGrants,
        archiveMember,
        setMemberPermissions,
        updateMemberAndPermissions,
        promoteInstanceAdmin,
        demoteInstanceAdmin,
        listUserCompanyAccess,
        setUserCompanyAccess,
        setPrincipalGrants,
        listPrincipalGrants,
        setPrincipalPermission,
        updateMember,
    };
}
//# sourceMappingURL=access.js.map
