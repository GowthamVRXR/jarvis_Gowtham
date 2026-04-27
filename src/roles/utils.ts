/**
 * Utility functions for working with roles
 */

import type { RoleDefinition } from './types.ts';
import type { ActionCategory } from './authority.ts';
import { canPerform, listAllowedActions } from './authority.ts';

/**
 * Find roles that can perform a specific action
 */
export function findRolesWithPermission(
  roles: Map<string, RoleDefinition>,
  action: ActionCategory
): RoleDefinition[] {
  const result: RoleDefinition[] = [];

  for (const role of roles.values()) {
    if (canPerform(role, action)) {
      result.push(role);
    }
  }

  return result.sort((a, b) => a.authority_level - b.authority_level);
}

/**
 * Find the least privileged role that can perform an action
 */
export function findMinimalRoleForAction(
  roles: Map<string, RoleDefinition>,
  action: ActionCategory
): RoleDefinition | null {
  const capable = findRolesWithPermission(roles, action);
  return capable.length > 0 ? capable[0]! : null;
}

/**
 * Compare two roles and show permission differences
 */
export function compareRoles(
  role1: RoleDefinition,
  role2: RoleDefinition
): {
  onlyInRole1: ActionCategory[];
  onlyInRole2: ActionCategory[];
  inBoth: ActionCategory[];
} {
  const actions1 = new Set(listAllowedActions(role1));
  const actions2 = new Set(listAllowedActions(role2));

  const onlyInRole1: ActionCategory[] = [];
  const onlyInRole2: ActionCategory[] = [];
  const inBoth: ActionCategory[] = [];

  for (const action of actions1) {
    if (actions2.has(action)) {
      inBoth.push(action);
    } else {
      onlyInRole1.push(action);
    }
  }

  for (const action of actions2) {
    if (!actions1.has(action)) {
      onlyInRole2.push(action);
    }
  }

  return { onlyInRole1, onlyInRole2, inBoth };
}

/**
 * Get a summary of role hierarchy based on authority levels
 */
export function getRoleHierarchy(roles: Map<string, RoleDefinition>): string {
  const sorted = Array.from(roles.values()).sort(
    (a, b) => b.authority_level - a.authority_level
  );

  const lines: string[] = [];
  let currentLevel = -1;

  for (const role of sorted) {
    if (role.authority_level !== currentLevel) {
      currentLevel = role.authority_level;
      lines.push(`\nLevel ${currentLevel}:`);
    }
    lines.push(`  - ${role.name} (${role.id})`);
  }

  return lines.join('\n').trim();
}

/**
 * Check if a role can spawn a specific sub-role
 */
export function canSpawnRole(
  role: RoleDefinition,
  subRoleId: string
): boolean {
  return role.sub_roles.some(sr => sr.role_id === subRoleId);
}

/**
 * Get all roles that can spawn a specific role
 */
export function findSpawnersOfRole(
  roles: Map<string, RoleDefinition>,
  targetRoleId: string
): RoleDefinition[] {
  const spawners: RoleDefinition[] = [];

  for (const role of roles.values()) {
    if (canSpawnRole(role, targetRoleId)) {
      spawners.push(role);
    }
  }

  return spawners;
}

/**
 * Validate role hierarchy (check for circular dependencies)
 */
export function validateRoleHierarchy(
  roles: Map<string, RoleDefinition>
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  for (const [id, role] of roles) {
    // Check if sub-roles exist
    for (const subRole of role.sub_roles) {
      if (!roles.has(subRole.role_id)) {
        errors.push(
          `Role '${id}' references non-existent sub-role '${subRole.role_id}'`
        );
      }

      // Check for self-spawning
      if (subRole.role_id === id) {
        errors.push(`Role '${id}' attempts to spawn itself`);
      }

      // Check authority levels (parent should have higher authority)
      const subRoleDef = roles.get(subRole.role_id);
      if (subRoleDef && subRoleDef.authority_level > role.authority_level) {
        errors.push(
          `Role '${id}' (level ${role.authority_level}) attempts to spawn ` +
          `'${subRole.role_id}' (level ${subRoleDef.authority_level}) with higher authority`
        );
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Get statistics about a role collection
 */
export function getRoleStats(roles: Map<string, RoleDefinition>): {
  totalRoles: number;
  averageAuthorityLevel: number;
  totalTools: number;
  totalKPIs: number;
  rolesWithSubRoles: number;
  authorityDistribution: Record<number, number>;
} {
  let totalAuthority = 0;
  let totalTools = 0;
  let totalKPIs = 0;
  let rolesWithSubRoles = 0;
  const authorityDistribution: Record<number, number> = {};

  for (const role of roles.values()) {
    totalAuthority += role.authority_level;
    totalTools += role.tools.length;
    totalKPIs += role.kpis.length;

    if (role.sub_roles.length > 0) {
      rolesWithSubRoles++;
    }

    authorityDistribution[role.authority_level] =
      (authorityDistribution[role.authority_level] || 0) + 1;
  }

  return {
    totalRoles: roles.size,
    averageAuthorityLevel: roles.size > 0 ? totalAuthority / roles.size : 0,
    totalTools,
    totalKPIs,
    rolesWithSubRoles,
    authorityDistribution,
  };
}

/**
 * Clamp an authority level to the valid 1-10 range and return an integer.
 * Non-finite or out-of-range values fall back to the role's own declared level.
 */
export function clampAuthorityLevel(level: number, fallback: number): number {
  if (!Number.isFinite(level)) return fallback;
  const rounded = Math.round(level);
  if (rounded < 1) return 1;
  if (rounded > 10) return 10;
  return rounded;
}

/**
 * Apply per-role authority level overrides from `authority.role_levels` config.
 * Returns a new RoleDefinition with the overridden level, or the original role
 * if no override exists for its id. Pure — never mutates the input.
 *
 * Logging: when an override actually changes the level, emits a single
 * `[Authority]` line so the operator can see the effective level at startup.
 */
export function applyRoleLevelOverride(
  role: RoleDefinition,
  overrides?: Record<string, number>,
): RoleDefinition {
  if (!overrides) return role;
  const raw = overrides[role.id];
  if (raw === undefined || raw === null) return role;

  const nextLevel = clampAuthorityLevel(Number(raw), role.authority_level);
  if (nextLevel === role.authority_level) return role;

  console.log(
    `[Authority] Role '${role.id}' level ${role.authority_level} -> ${nextLevel} (config override)`
  );
  return { ...role, authority_level: nextLevel };
}

/**
 * Apply overrides across a whole specialist map. Returns a new Map.
 */
export function applyRoleLevelOverridesToMap(
  roles: Map<string, RoleDefinition>,
  overrides?: Record<string, number>,
): Map<string, RoleDefinition> {
  if (!overrides || Object.keys(overrides).length === 0) return roles;

  const out = new Map<string, RoleDefinition>();
  for (const [id, role] of roles) {
    out.set(id, applyRoleLevelOverride(role, overrides));
  }
  return out;
}
