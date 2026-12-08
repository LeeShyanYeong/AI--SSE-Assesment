/**
 * Asset Management, public interface (blueprint §4.3): register, get, replace
 * and resolveAssignment. Other modules and the API call only what this file
 * exports.
 */
import type { Queryable } from '../../platform/db/index.js';
import type { Instant } from '../../platform/time/index.js';
import {
  assetDetails,
  registerInverter,
  replaceSource,
  resolveAssignment,
  type AssetDetails,
  type AssetsDependencies,
  type RegistrationRequest,
  type RegistrationResult,
  type ReplacementRequest,
  type ReplacementResult,
  type ResolvedAssignment,
} from './application.js';

export type {
  AssetDetails,
  AssetsDependencies,
  RegisteredAsset,
  RegistrationRequest,
  RegistrationResult,
  Replacement,
  ReplacementRefusal,
  ReplacementRequest,
  ReplacementResult,
  ResolvedAssignment,
} from './application.js';
export type { AssignmentWindow } from './domain/assignment.js';
export type { RegistrationRefusal } from './domain/registration.js';

/** The part of Asset Management that ingestion uses (§4.3). */
export interface AssignmentResolver {
  /**
   * The source's assignments, locked FOR SHARE inside the caller's transaction
   * `tx`, and the one whose window holds `measuredAt`, if any; undefined for a
   * source never assigned.
   */
  resolveAssignment(
    tx: Queryable,
    telemetrySourceId: string,
    measuredAt: Instant,
  ): Promise<ResolvedAssignment | undefined>;
}

export interface AssetsModule extends AssignmentResolver {
  /** Flow A: register an inverter under a plant of the caller's tenant. */
  register(request: RegistrationRequest): Promise<RegistrationResult>;
  /** Asset details and assignment history; undefined outside the caller's tenant. */
  get(tenantId: string, assetId: string): Promise<AssetDetails | undefined>;
  /** Flow D: replace the telemetry source of an asset of the caller's tenant. */
  replace(request: ReplacementRequest): Promise<ReplacementResult>;
}

export function createAssetsModule(deps: AssetsDependencies): AssetsModule {
  return {
    register: (request) => registerInverter(deps, request),
    get: (tenantId, assetId) => assetDetails(deps, tenantId, assetId),
    replace: (request) => replaceSource(deps, request),
    resolveAssignment,
  };
}
