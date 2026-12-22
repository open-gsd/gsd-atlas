/** One value read from a repository file, as written, and where it was read. */
export interface Evidence {
  /** Repo-relative path of the file. */
  readonly file: string;
  /** The JSON key path inside the file; empty when the value is the file's own line (`.nvmrc`). */
  readonly key: string;
  readonly raw: string | readonly string[];
  /**
   * sha256 of the file's bytes (of the UTF-8 encoding of the text read, the same for a UTF-8 file). Never the
   * normalised config hash that keys cached edges.
   */
  readonly fileSha256: string;
  /** For a compiler option: the config that was asked, then every config it extends. */
  readonly chain?: readonly string[];
}

export interface ProfileField {
  /** Null unless `state` is `known`: a declared range is never given as the value. */
  readonly value: string | readonly string[] | null;
  readonly state: 'known' | 'unknown' | 'declared_not_installed';
  readonly evidence: readonly Evidence[];
}

export type ProfileFieldName = 'node_floor' | 'node_line' | 'typescript' | 'types_node' | 'ts_target' | 'ts_lib' | 'rule_packs';

export type ProfileConflictReason =
  | 'types_node_line_below_engines_floor'
  | 'nvmrc_line_below_engines_floor'
  | 'installed_outside_declared_range';

/** Inputs that disagree. The proposal keeps each value as read; a person decides. */
export interface ProfileConflict {
  readonly fields: readonly ProfileFieldName[];
  readonly reason: ProfileConflictReason;
}

/** What Atlas proposes as the environment profile. It is never written; only a person's confirmation is. */
export interface ProfileProposal {
  readonly kind: 'typescript';
  readonly platform: 'node';
  readonly fields: Readonly<Record<ProfileFieldName, ProfileField>>;
  readonly conflicts: readonly ProfileConflict[];
  /**
   * Fixed codes for inputs that exist and could not be read: project-model's (`package_json_unreadable`,
   * `nvmrc_unreadable`, `typescript_install_unreadable`, `types_node_install_unreadable`), `tsconfig_unreadable`
   * and `tsconfig_extends_incomplete`. Never repository text.
   */
  readonly notes: readonly string[];
  /** sha256 of the sorted evidence list. A confirmed profile records it, so that a changed input shows (PROF-07). */
  readonly inputs_sha256: string;
}
