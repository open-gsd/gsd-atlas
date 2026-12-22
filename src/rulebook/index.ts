/** The Rulebook (ADR 30 and ADR 32, both Proposed): the environment profile now, rules later. */
export { proposeProfile } from './profile/propose.ts';
export type {
  Evidence,
  ProfileConflict,
  ProfileConflictReason,
  ProfileField,
  ProfileFieldName,
  ProfileProposal,
} from './profile/types.ts';
