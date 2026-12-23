/**
 * The Node path `init` registers in the agents' settings (D-26). A package manager that keeps each Node version in a
 * folder of its own gives the running Node a path that the next upgrade removes. A `PATH` entry often holds a link that
 * stays, such as Homebrew's `bin`; that link is registered when it leads to the running Node.
 *
 * What is stored runs at every session start, with this user's rights. So no path is registered that another account
 * could point elsewhere, and anything uncertain keeps `execPath`, the path of the running Node.
 */
import fs from 'node:fs';
import path from 'node:path';

export interface NodePathInput {
  /** The running Node, and its version. */
  readonly execPath: string;
  readonly version: string;
  readonly platform: NodeJS.Platform;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Where `init` runs: nothing inside the repository around it is registered. */
  readonly cwd: string;
  /** Folders whose content does not last. */
  readonly temporary: readonly string[];
  /** TEST HOOK. The owner and mode of a folder. Default: the file system's. */
  readonly access?: (folder: string) => Pick<fs.Stats, 'uid' | 'mode'>;
}

const WRITABLE_BY_ALL = 0o002;

/** More links than any real installation chains. */
const LINK_LIMIT = 40;

/** Which file or folder a path names, a link itself and not what it leads to. However it is spelled, this is the same. */
function identityOf(place: string): string {
  const { dev, ino } = fs.lstatSync(place, { bigint: true });
  return `${String(dev)}:${String(ino)}`;
}

/** `folder` without any link on the way; as written when it cannot be read. */
function realFolder(folder: string): string {
  try {
    return fs.realpathSync.native(folder);
  } catch {
    return path.resolve(folder);
  }
}

/** The working tree around `cwd`: the first folder upwards that holds `.git`, or null. */
function repositoryAround(cwd: string): string | null {
  for (let folder = realFolder(cwd); ; folder = path.dirname(folder)) {
    if (fs.existsSync(path.join(folder, '.git'))) return folder;
    if (folder === path.dirname(folder)) return null;
  }
}

/**
 * Every place that decides which file the absolute path `file` opens: each link on the way, and the file at the end,
 * each under its real folder. Whoever can write to one of them can point the path elsewhere. Throws when the path
 * leads nowhere.
 */
function placesOnTheWay(file: string): string[] {
  const places: string[] = [];
  let reached = path.parse(file).root;
  const ahead = file.slice(reached.length).split(path.sep);
  while (ahead.length > 0) {
    const next = path.join(reached, ahead.shift() as string);
    if (!fs.lstatSync(next).isSymbolicLink()) {
      reached = next;
      continue;
    }
    if (places.push(next) > LINK_LIMIT) throw new Error(`too many links: ${file}`);
    const target = fs.readlinkSync(next);
    if (path.isAbsolute(target)) reached = path.parse(target).root;
    ahead.unshift(...target.slice(path.isAbsolute(target) ? reached.length : 0).split(path.sep));
  }
  places.push(reached);
  return places;
}

/** `place`'s folder and every folder above it, up to the root. */
function foldersAbove(place: string): string[] {
  const folder = path.dirname(place);
  return folder === place ? [] : [folder, ...foldersAbove(folder)];
}

/** The folders that nothing registered may lie in or lead through, by identity. One that does not exist holds nothing. */
function refusedFolders(input: NodePathInput): ReadonlySet<string> {
  const folders = input.temporary.filter((folder) => path.isAbsolute(folder)).map(realFolder);
  const repository = repositoryAround(input.cwd);
  if (repository !== null) folders.push(repository);
  // fnm's folder of one shell is itself a link, so it is named where it lies and not by where it leads.
  const shell = input.env['FNM_MULTISHELL_PATH'];
  if (shell !== undefined && path.isAbsolute(shell)) folders.push(path.join(realFolder(path.dirname(shell)), path.basename(shell)));
  return new Set(folders.filter((folder) => fs.existsSync(folder)).map(identityOf));
}

/**
 * An absolute path of the running Node that does not name its version, taken from the first `PATH` entry that offers
 * one, or else `execPath`. It never throws.
 */
export function stableNodePath(input: NodePathInput): string {
  const { execPath, version, access = fs.statSync } = input;
  if (input.platform === 'win32' || !execPath.includes(version)) return execPath;
  try {
    const running = fs.statSync(execPath, { bigint: true });
    const refused = refusedFolders(input);
    const lasts = (place: string): boolean => {
      // On a volume that ignores letter case, so does the name of a folder.
      const segments = place.toLowerCase().split(path.sep);
      if (segments.includes('node_modules') || segments.includes('fnm_multishells')) return false;
      return ![place, ...foldersAbove(place)].some((each) => refused.has(identityOf(each)));
    };
    const uid = process.getuid?.();
    /** Only this user and root can change what the folder holds. Its group may too: Homebrew's `bin` is like that. */
    const isOurs = (folder: string): boolean => {
      const { uid: owner, mode } = access(folder);
      return (owner === uid || owner === 0) && (mode & WRITABLE_BY_ALL) === 0;
    };
    const holds = (place: string): boolean => lasts(place) && foldersAbove(place).every(isOurs);
    const qualifies = (candidate: string): boolean => {
      try {
        const found = fs.statSync(candidate, { bigint: true });
        // The same file, decided by the system, so letter case and Unicode form do not matter.
        return found.dev === running.dev && found.ino === running.ino && !candidate.includes(version) && placesOnTheWay(candidate).every(holds);
      } catch {
        return false;
      }
    };
    for (const entry of (input.env['PATH'] ?? '').split(path.delimiter)) {
      // An empty or relative entry means another folder in each working directory.
      if (!path.isAbsolute(entry)) continue;
      const candidate = path.join(entry, 'node');
      if (qualifies(candidate)) return candidate;
    }
  } catch {
    // Nothing could be established about this machine's paths.
  }
  return execPath;
}
