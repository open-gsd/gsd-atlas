/**
 * The code of a JavaScript or TypeScript file, without its comments and without the text of its strings, templates and
 * regular expressions. It answers one question: whether a name stands in code, or in a comment or a string only. It is
 * no parser. Where it can not tell, it gives null, and the caller says nothing.
 */

/** After one of these, a `/` starts a regular expression; after anything else it divides. */
const BEFORE_PATTERN = /[(,=:[!&|?{};+\-*%<>^~]$/;
const WORD_BEFORE_PATTERN = /(?:^|[^$\p{ID_Continue}])(?:return|typeof|instanceof|in|of|new|delete|void|throw|case|yield|await|else|do)$/u;

const startsPattern = (code: string): boolean => {
  const before = code.slice(-16).trimEnd();
  return before === '' || BEFORE_PATTERN.test(before) || WORD_BEFORE_PATTERN.test(before);
};

/** Where the string or the pattern that starts at `from` ends; -1 where it does not end on its line. */
function closing(text: string, from: number): number {
  const end = text[from];
  let inClass = false;
  for (let at = from + 1; at < text.length; at += 1) {
    const char = text[at];
    if (char === '\\') {
      at += 1;
      continue;
    }
    if (char === '\n') return -1;
    if (end === '/' && (char === '[' || char === ']')) inClass = char === '[';
    else if (char === end && !inClass) return at;
  }
  return -1;
}

/** Where the text of a template that goes on at `from` stops: at its end, or at a `${`; -1 where it does neither. */
function templateStop(text: string, from: number): number {
  for (let at = from; at < text.length; at += 1) {
    if (text[at] === '\\') at += 1;
    else if (text[at] === '`' || (text[at] === '$' && text[at + 1] === '{')) return at;
  }
  return -1;
}

export function codeOf(text: string): string | null {
  let code = '';
  let depth = 0;
  /** The depth of braces at which each open template goes on. */
  const templates: number[] = [];
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at] as string;
    const next = text[at + 1];
    if (char === '/' && next === '/') {
      const end = text.indexOf('\n', at);
      at = (end === -1 ? text.length : end) - 1;
    } else if (char === '/' && next === '*') {
      const end = text.indexOf('*/', at + 2);
      if (end === -1) return null;
      at = end + 1;
      code += ' ';
    } else if (char === '"' || char === "'" || (char === '/' && startsPattern(code))) {
      at = closing(text, at);
      if (at === -1) return null;
      code += ' ';
    } else if (char === '`' || (char === '}' && templates.at(-1) === depth)) {
      if (char === '}') templates.pop();
      const stop = templateStop(text, at + 1);
      if (stop === -1) return null;
      code += ' ';
      if (text[stop] === '`') at = stop;
      else {
        templates.push(depth);
        at = stop + 1;
      }
    } else {
      if (char === '{') depth += 1;
      else if (char === '}') depth -= 1;
      code += char;
    }
  }
  return templates.length === 0 ? code : null;
}
