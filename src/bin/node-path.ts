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
  /** Folders whose content does not last. */
  readonly temporary: readonly string[];
  /** TEST HOOK. The owner and mode of a folder. Default: the file system's. */
  readonly access?: (folder: string) => Pick<fs.Stats, 'uid' | 'mode'>;
  /** TEST HOOK. The one repository that is not refused on macOS. Default: {@link HOMEBREW}. */
  readonly homebrew?: string;
}

/**
 * Homebrew's default prefix on Apple silicon, which is itself the working tree of Homebrew's repository. It is the only
 * repository a registered path may lie in or lead through, and only on macOS: on an Intel Mac and on Linux, Homebrew
 * keeps its repository in a folder beside `bin`, so `bin/node` is in none.
 *
 * This is safe because the place decides, and nothing a repository holds, such as its name, remote or files:
 * - `/opt` belongs to root, so no clone, submodule or package puts a repository there without an administrator.
 * - The folder itself is meant. Repositories below it (taps) and above it are refused, and so is one that a link at
 *   this place leads to. The rules on owner, mode and the rest hold here too.
 * - Whoever can change this repository already decides what the `node` it installed is, and what `brew` runs.
 */
const HOMEBREW = '/opt/homebrew';

const WRITABLE_BY_ALL = 0o002;

/** More steps than any real installation chains. */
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

/** Whether `folder` is the top of a git working tree. A linked worktree and a submodule have a `.git` file. */
function isRepository(folder: string): boolean {
  return fs.lstatSync(path.join(folder, '.git'), { throwIfNoEntry: false }) !== undefined;
}

/**
 * Every place that decides which file the absolute path `file` opens: each link on the way, each folder left again by
 * `..`, and the file at the end, each under its real folder. Whoever can replace one of them can point the path
 * elsewhere. Throws when the path leads nowhere.
 */
function placesOnTheWay(file: string): string[] {
  const places: string[] = [];
  let reached = path.parse(file).root;
  const ahead = file.slice(reached.length).split(path.sep);
  while (ahead.length > 0) {
    const segment = ahead.shift() as string;
    const next = path.join(reached, segment);
    const isLink = fs.lstatSync(next).isSymbolicLink();
    if (isLink || segment === '..') places.push(isLink ? next : reached);
    if (places.length > LINK_LIMIT) throw new Error(`too many links: ${file}`);
    if (!isLink) {
      reached = next;
      continue;
    }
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
    // By identity, so letter case does not matter, and a link at that place is not the folder it leads to.
    const homebrew = input.platform === 'darwin' && fs.existsSync(input.homebrew ?? HOMEBREW) ? identityOf(input.homebrew ?? HOMEBREW) : null;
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
    /** What a repository holds changes with a checkout or a pull, which can bring in what others wrote. */
    const isOutside = (folder: string): boolean => !isRepository(folder) || identityOf(folder) === homebrew;
    const holds = (place: string): boolean => lasts(place) && foldersAbove(place).every((folder) => isOurs(folder) && isOutside(folder));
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
