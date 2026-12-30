/** Every text that an agent reads (FOUND-08). Not written yet: the tests of this list come first. */
import type { TextForm } from './ste100.ts';

export interface AgentText {
  readonly id: string;
  readonly form: TextForm;
  readonly quotations?: readonly { readonly text: string; readonly why: string }[];
  read(): string;
}

export function tableTexts(_file: string, _name: string, _value: unknown): AgentText[] {
  return [];
}

export function sourceTexts(_root: string, _file: string): AgentText[] {
  return [];
}

export function fileTexts(_root: string): AgentText[] {
  return [];
}

export function faultsOf(_texts: readonly AgentText[], _pending: readonly string[]): string[] {
  return [];
}

export const AGENT_TEXTS: readonly AgentText[] = [];

export const PENDING: readonly string[] = [];
