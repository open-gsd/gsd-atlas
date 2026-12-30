// The identity contract (./contract.ts) over each back-end. First subject: a fake that gives the ids of its own.
import fs from 'node:fs';
import path from 'node:path';

import { makeTempDir } from '../../test-kit/index.ts';
import type { BackEnd, MapItem } from '../types.ts';
import { defineIdentityContract } from './contract.ts';
import type { MakeIdentitySubject } from './contract.ts';

const NODE = `function:${'0123456789abcdef'.repeat(2)}`;
const SPAN = { startLine: 0, startColumn: 0, endLine: 0, endColumn: 1 };
const READ = { watermark: { seq: 1, stalePaths: [] }, degraded: [] };

/** A back-end that hands on the ids it keeps a symbol under. */
const fake: BackEnd = {
  id: 'alpha',
  status: () => Promise.resolve({ id: 'alpha', state: 'ready' }),
  resolve: () => Promise.resolve({ ...READ, targets: [{ identity: null, name: 'a.ts', kind: 'file', path: 'a.ts', confidence: 'EXTRACTED', handle: NODE }], capped: false }),
  dependents: () => Promise.resolve({ ...READ, uses: [], capped: false }),
  answer: () => {
    const item: MapItem = { name: 'load', identity: null, kind: 'file', path: 'a.ts', span: SPAN, tier: 'grammar', confidence: 'EXTRACTED', handle: NODE };
    return Promise.resolve({ ...READ, targets: [], items: [item], capped: false });
  },
};

const makeFake: MakeIdentitySubject = (files) => {
  const tmp = makeTempDir();
  const write = (changed: Readonly<Record<string, string>>): Promise<void> => {
    for (const [name, text] of Object.entries(changed)) {
      fs.mkdirSync(path.dirname(path.join(tmp.path, name)), { recursive: true });
      fs.writeFileSync(path.join(tmp.path, name), text);
    }
    return Promise.resolve();
  };
  void write(files);
  return Promise.resolve({
    backEnd: fake,
    worktree: tmp.path,
    knows: { functionOverloads: 'each', methodOverloads: 'each' },
    write,
    move: (from, to) => {
      fs.mkdirSync(path.dirname(path.join(tmp.path, to)), { recursive: true });
      fs.renameSync(path.join(tmp.path, from), path.join(tmp.path, to));
      return Promise.resolve();
    },
    reindex: () => Promise.resolve(),
    close: () => {
      tmp.cleanup();
      return Promise.resolve();
    },
  });
};

defineIdentityContract('a back-end that gives its own ids', makeFake);
