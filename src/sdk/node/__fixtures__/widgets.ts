/**
 * Synthetic Node API documents for the parser's tests. Every module, API name and sentence here is invented: none comes
 * from Node's documentation. Only the shape is that of a whole document: module pages, their nested sections and classes,
 * the global object's members and the `process` page.
 */
export type Entry = Record<string, unknown>;

/** The lists a whole document has at its top, each replaced as a whole by an override. */
export interface NodeDocument {
  miscs: Entry[];
  modules: Entry[];
  classes: Entry[];
  globals: Entry[];
  methods: Entry[];
}

const sourceOf = (stem: string): string => `doc/api/${stem}.md`;

export const method = (textRaw: string, extra: Entry = {}): Entry => ({ type: 'method', textRaw, ...extra });
/** A property's `type` is the type of its value and its `name` is not always its name. */
export const property = (textRaw: string, extra: Entry = {}): Entry => ({ type: 'number', name: 'Type', textRaw, ...extra });
export const event = (textRaw: string, extra: Entry = {}): Entry => ({ type: 'event', textRaw, ...extra });
export const klass = (textRaw: string, parts: Entry = {}): Entry => ({ type: 'class', textRaw, ...parts });
/** A nested section: a heading with prose, which may hold APIs of its own. */
export const section = (textRaw: string, parts: Entry = {}): Entry => ({ type: 'module', name: textRaw.toLowerCase(), textRaw, ...parts });
/** A page about a module, from `doc/api/<stem>.md`. Its `name` is a title, not an import name. */
export const page = (stem: string, parts: Entry = {}): Entry => ({
  type: 'module',
  name: `${stem}_title`,
  textRaw: `The ${stem} page`,
  source: sourceOf(stem),
  ...parts,
});
export const added = (...versions: string[]): Entry => ({ meta: { added: versions.length === 1 ? versions[0] : versions } });

const widgets = (): Entry =>
  page('widgets', {
    stability: 2,
    methods: [method('`widgets.spin(a[, b])`', added('v20.1.0')), method('`gear.turn()`')],
    classes: [
      klass('Class: `widgets.Gear`', {
        ...added('v20.1.0'),
        classMethods: [method('Static method: `Gear.make(teeth)`', added('v21.0.0'))],
        methods: [method('`gear.mesh(other)`')],
        properties: [property('`teeth` Type: {number}'), property('`Gear.defaultTeeth` Type: {number}')],
        events: [event("Event: `'jam'`")],
      }),
    ],
    properties: [property('`rpm` Type: {number}')],
    modules: [section('Promises API', { methods: [method('`widgetsPromises.spin(a)`', added('v22.0.0'))] })],
  });

const gadgets = (): Entry => page('gadgets', { stability: 1, methods: [method('`gadgets.wind()`')] });

const processPage = (): Entry => ({
  type: 'global',
  name: 'Process',
  textRaw: 'Process',
  source: sourceOf('process'),
  methods: [method('`process.spinDown()`', added('v20.2.0'))],
});

export function nodeDocument(overrides: Partial<NodeDocument> = {}): NodeDocument {
  return {
    miscs: [],
    modules: [widgets(), gadgets()],
    classes: [],
    globals: [processPage()],
    methods: [method('`sprocket(callback)`', { source: sourceOf('globals'), ...added('v20.3.0') })],
    ...overrides,
  };
}
