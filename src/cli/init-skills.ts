/** Atlas's skills in an agent host's user skill folder. Not built yet. */
export interface SkillResult {
  readonly file: string;
  readonly action: 'created' | 'updated' | 'unchanged' | 'removed' | 'skipped' | 'refused';
  readonly reason?: string;
}

export interface SkillOptions {
  readonly home: string;
  readonly target: 'claude';
  readonly dryRun?: boolean;
}

export async function installSkills(_options: SkillOptions & { readonly sourceDir: string }): Promise<SkillResult[]> {
  return [];
}

export async function removeSkills(_options: SkillOptions): Promise<SkillResult[]> {
  return [];
}
