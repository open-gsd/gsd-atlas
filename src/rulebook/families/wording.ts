export const WORDING: Readonly<Record<string, string>> = {};

export const BUILTIN_FAMILIES: readonly {
  readonly id: string;
  readonly title: string;
  readonly platforms: readonly string[];
  readonly approved_way: { readonly text: string; readonly example?: string } | null;
  readonly class: 'exact_fact';
}[] = [];
