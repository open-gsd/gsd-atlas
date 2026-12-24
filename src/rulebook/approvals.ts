/**
 * The approvals a diff of rule files needs (RULE-14, RULE-11; D-13, D-26; plan 05-33).
 */
import type { FileChange, Finding, RuleId } from './judge.ts';

export const APPROVAL_RULE_ID: RuleId = 'atlas/unreviewed-approval';

/** One OKF file before and after. A file that did not change is given too: it says which rule a name belonged to. */
export interface ApprovalChange extends Pick<FileChange, 'path' | 'before' | 'after'> {
  /** Why the caller could not read a side. The file is then named and never taken for removed. */
  readonly unread?: string;
}

/** One approval the change gives, lacks or takes away. The host's note has the same shape. */
export interface ApprovalNote {
  readonly kind: 'rule' | 'checklist' | 'profile' | 'exception' | 'lowering';
  readonly path: string;
  readonly by: string | null;
  readonly state: 'new' | 'renewed' | 'missing' | 'outdated' | 'removed';
}

export interface ApprovalFindings {
  readonly breaks: readonly Finding[];
  readonly notes: readonly ApprovalNote[];
  /** At least one changed file is one this rule looks at, so the rule was decided. */
  readonly concerned: boolean;
}

export async function approvalFindings(changes: readonly ApprovalChange[]): Promise<ApprovalFindings> {
  void changes;
  return { breaks: [], notes: [], concerned: false };
}
