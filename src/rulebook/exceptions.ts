/**
 * Which rules take no exception (D-18, D-26, D-34, D-35): the one list that `rules allow` and `rules lower` refuse by and
 * that a block and a check read before they say how to ask for one.
 */
import { APPROVAL_RULE_ID } from './approvals.ts';
import { PROTECTED_RULE_ID } from './protected.ts';

/** The built-in rules that are not opened: an exception to them would allow the change that only a person makes. */
export const NO_EXCEPTION_RULE_IDS: readonly string[] = [PROTECTED_RULE_ID, APPROVAL_RULE_ID];

/** Whether anything in the repository can allow a break of this rule. A rule of a shared bundle is opened only there. */
export const takesException = ({ id, bundle }: { readonly id: string; readonly bundle?: string | undefined }): boolean =>
  !NO_EXCEPTION_RULE_IDS.includes(id) && bundle === undefined;
