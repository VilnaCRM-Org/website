/**
 * The image-root filter and the retention planner of the static-web-server image (S19.3,
 * T19.3.5): which files of `out/` may be served, which hashed `_next/static` chunks of the
 * previous releases stay in the image beside the current ones, and the listing test that
 * proves both.
 *
 * Split from the `build-served-root.mjs` CLI for the reason `sitemap.mjs` was split from
 * `generate-sitemap.mjs`: a module that resolves its own paths through `import.meta` and
 * exits the process cannot be driven by a spec, so the rules would only ever be exercised
 * against the one committed input. Everything here takes its inputs as arguments and
 * THROWS on bad input; the CLI owns `process.exit` and the repository-relative defaults.
 *
 * Every path is a POSIX path with a leading slash, relative to the served root
 * (`/_next/static/chunks/a.js`), the same spelling `config/serving-policy.json` and the
 * rewrite table use.
 *
 * Retention (ADR W-2, greenfield build ADR W-23):
 *  - the window counts from the END OF SERVICE of a release, never its release date;
 *  - no build knows that end. The first build on a predecessor sees that every release before the
 *    predecessor was replaced, and records its own time plus ROLLOUT_MARGIN_DAYS, the longest
 *    rollout to prod that the window allows for. The predecessor still serves, has no end and
 *    does not expire (docs/serving.md, "The predecessor of a published image");
 *  - `servingRelease` is the release that prod was seen to serve. Its entry is open again for
 *    this build, so a held promotion or a rollback in prod cannot lose its chunks. It is kept
 *    in addition to the two releases of the next rule;
 *  - the two most recent previous releases (by end of service) are always kept, however old;
 *    a release aborted before any user weight never counts toward that minimum;
 *  - pruning removes only paths that no current or retained release indexes, because the
 *    listing of the image alone cannot say which release owns a content-hashed path;
 *  - a `.br` or `.gz` sibling follows its original and is never itself indexed.
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import { Annotation, RewriteSources, UNMAPPED_ROUTES } from './serving-config.mjs';

export { Annotation };

const CHUNK_PREFIX = '/_next/static/';
const SIBLING_SUFFIXES = Object.freeze(['.br', '.gz']);
const COMPRESSIBLE_EXTENSIONS = Object.freeze([
  'css',
  'html',
  'js',
  'json',
  'svg',
  'txt',
  'webmanifest',
  'xml',
]);
const REFUSED_EXTENSIONS = Object.freeze(['json', 'map']);
const MANIFEST_SCHEMA = 1;
const DAY_MS = 86_400_000;
const ROLLOUT_MARGIN_DAYS = 7;
/**
 * Above one of these the build warns and still keeps every chunk. A release every day gives 24
 * builds (docs/serving.md), so more means that the releases come faster or that none expires.
 */
const LARGE_ROOT = Object.freeze({ builds: 30, bytes: 400_000_000 });
const DIRECTORY_MODE = 0o755;
const FILE_MODE = 0o644;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f\\%]/;
const IMAGE_DIGEST = /^(?:sha256:)?[0-9a-f]{64}$/;
const COMMIT_SHA = /^[0-9a-f]{40}$/;

export class UriPath {
  /**
   * A path the served root can name at all: leading slash, no empty or dot segment, no
   * percent-escape, backslash or control character. Mirrors `isUnsafeUri` of
   * `scripts/cloudfront_routing.js`, which rejects rather than decodes.
   */
  static isSafe(value) {
    if (typeof value !== 'string' || !value.startsWith('/') || CONTROL_CHARACTERS.test(value)) {
      return false;
    }
    return value
      .split('/')
      .slice(1)
      .every(segment => segment !== '' && segment !== '.' && segment !== '..');
  }

  /** Lower-cased extension of the last segment, `''` when it has none. */
  static extension(value) {
    const segment = value.slice(value.lastIndexOf('/') + 1);
    const dot = segment.lastIndexOf('.');
    return dot === -1 ? '' : segment.slice(dot + 1).toLowerCase();
  }
}

export class Siblings {
  /** The original of a `.br` / `.gz` sibling, `null` when the path is not a sibling. */
  static originalOf(value) {
    const suffix = SIBLING_SUFFIXES.find(candidate => value.endsWith(candidate));
    if (suffix === undefined) {
      return null;
    }
    const original = value.slice(0, -suffix.length);
    return SIBLING_SUFFIXES.some(candidate => original.endsWith(candidate)) ? null : original;
  }

  static of(value) {
    return SIBLING_SUFFIXES.map(suffix => `${value}${suffix}`);
  }

  static isCompressible(value) {
    return COMPRESSIBLE_EXTENSIONS.includes(UriPath.extension(value));
  }
}

export class Timestamp {
  /**
   * Epoch milliseconds of a canonical UTC date-time (`2026-12-20T00:00:00Z`, with optional
   * `.sss`); throws on anything else. Canonical means the value equals the `toISOString()`
   * of what it parses to, so shape, ranges and offsets need no pattern of their own.
   */
  static parse(value, label) {
    const refusal = new Error(
      `${label} must be an ISO 8601 date-time, got ${JSON.stringify(value)}`
    );
    const milliseconds = Date.parse(value);
    if (Number.isNaN(milliseconds)) {
      throw refusal;
    }
    const canonical = new Date(milliseconds).toISOString();
    if (value !== canonical && value !== canonical.replace('.000Z', 'Z')) {
      throw refusal;
    }
    return milliseconds;
  }
}

/**
 * Whether a path may be served, mirroring `isAllowedAsset` of `scripts/cloudfront_routing.js`:
 * an exact file, or a file under an allowed top-level directory with an allowed extension.
 * Unsafe paths and any dot-segment (`.env`, `.git/`) are refused unless the exact file is
 * listed (`/.well-known/security.txt`).
 */
export class AllowList {
  #directories;
  #files;
  #extensions;

  constructor(policy) {
    const directories = AllowList.#strings(policy, 'directories');
    const files = AllowList.#strings(policy, 'files');
    const extensions = AllowList.#strings(policy, 'extensions');
    for (const directory of directories) {
      if (directory.includes('/') || directory.startsWith('.')) {
        throw new Error(`policy directory ${JSON.stringify(directory)} must be one plain segment`);
      }
    }
    for (const file of files) {
      if (!UriPath.isSafe(file)) {
        throw new Error(`policy file ${JSON.stringify(file)} is not a safe path`);
      }
    }
    for (const extension of extensions) {
      if (!/^[a-z0-9]+$/.test(extension) || REFUSED_EXTENSIONS.includes(extension)) {
        throw new Error(`policy extension ${JSON.stringify(extension)} is not allowed`);
      }
    }
    this.#directories = new Set(directories);
    this.#files = new Set(files);
    this.#extensions = new Set(extensions);
  }

  static #strings(policy, key) {
    const value = policy?.[key];
    if (
      !Array.isArray(value) ||
      value.length === 0 ||
      value.some(item => typeof item !== 'string')
    ) {
      throw new Error(`policy.${key} must be a non-empty array of strings`);
    }
    return value;
  }

  /** The exact files of the policy, sorted. */
  get files() {
    return [...this.#files].sort();
  }

  /** Whether an ORIGINAL (not a `.br` / `.gz` sibling) is served. */
  isServed(value) {
    if (!UriPath.isSafe(value)) {
      return false;
    }
    if (this.#files.has(value)) {
      return true;
    }
    const segments = value.split('/').slice(1);
    if (segments.some(segment => segment.startsWith('.'))) {
      return false;
    }
    return this.#directories.has(segments[0]) && this.#extensions.has(UriPath.extension(value));
  }

  /** Whether a path is kept: a served original, or the sibling of one. */
  isKept(value) {
    return this.isServed(Siblings.originalOf(value) ?? value);
  }
}

export class ChunkIndex {
  static isChunk(value) {
    return value.startsWith(CHUNK_PREFIX);
  }

  /** The sorted, de-duplicated hashed `_next/static` paths of a listing, siblings excluded. */
  static of(paths) {
    const chunks = paths.filter(
      value => ChunkIndex.isChunk(value) && Siblings.originalOf(value) === null
    );
    return [...new Set(chunks)].sort();
  }

  /** Throws unless `value` is exactly what `ChunkIndex.of` would produce for itself. */
  static validate(value, label) {
    if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) {
      throw new Error(`${label} must be an array of paths`);
    }
    const unsafe = value.find(item => !UriPath.isSafe(item) || !ChunkIndex.isChunk(item));
    if (unsafe !== undefined) {
      throw new Error(`${label} holds ${JSON.stringify(unsafe)}, not a safe ${CHUNK_PREFIX} path`);
    }
    const canonical = ChunkIndex.of(value);
    if (canonical.length !== value.length || canonical.some((item, i) => item !== value[i])) {
      throw new Error(`${label} must be sorted, unique and free of .br/.gz siblings`);
    }
    return value;
  }
}

class ManifestEntry {
  static parse(value, label) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error(`${label} must be an object`);
    }
    if (typeof value.release !== 'string' || value.release.trim() === '') {
      throw new Error(`${label}.release must be a non-empty string`);
    }
    Timestamp.parse(value.releaseDate, `${label}.releaseDate`);
    if (value.endOfService !== null) {
      Timestamp.parse(value.endOfService, `${label}.endOfService`);
    }
    if (typeof value.abortedBeforeUserWeight !== 'boolean') {
      throw new Error(`${label}.abortedBeforeUserWeight must be a boolean`);
    }
    return {
      release: value.release,
      releaseDate: value.releaseDate,
      endOfService: value.endOfService,
      abortedBeforeUserWeight: value.abortedBeforeUserWeight,
      chunkIndex: [...ChunkIndex.validate(value.chunkIndex, `${label}.chunkIndex`)],
    };
  }
}

export class RetentionManifest {
  /** Validates a manifest read from a predecessor image and returns a normalised copy. */
  static parse(value) {
    if (value?.schema !== MANIFEST_SCHEMA) {
      throw new Error(`retention manifest must be an object with schema ${MANIFEST_SCHEMA}`);
    }
    if (value.predecessorDigest !== null && typeof value.predecessorDigest !== 'string') {
      throw new Error('retention manifest predecessorDigest must be a string or null');
    }
    if (!Array.isArray(value.entries)) {
      throw new Error('retention manifest entries must be an array');
    }
    const entries = value.entries.map((entry, i) =>
      ManifestEntry.parse(entry, `retention manifest entries[${i}]`)
    );
    const releases = new Set(entries.map(entry => entry.release));
    if (releases.size !== entries.length) {
      throw new Error('retention manifest holds a release twice');
    }
    return { schema: MANIFEST_SCHEMA, predecessorDigest: value.predecessorDigest, entries };
  }
}

export class RetentionPlanner {
  /**
   * Plans the retained set of one build.
   *
   * The last entry of the predecessor manifest is the predecessor itself and stays open; an open
   * entry before it is closed. `predecessorAborted` marks the predecessor as aborted before any
   * user weight, which takes it out of the two-release minimum. `servingRelease` names the entry
   * that prod still serves, which is open too. Returns the new manifest, the
   * sorted chunk paths to keep, the sorted paths to delete (originals only; their siblings
   * follow) and the expired release ids.
   */
  static plan({
    current,
    predecessorManifest,
    predecessorDigest,
    predecessorAborted = false,
    servingRelease = null,
    now,
    windowDays = 14,
    minPrevious = 2,
  }) {
    const nowMs = Timestamp.parse(now, 'now');
    if (!(windowDays > 0) || !Number.isFinite(windowDays)) {
      throw new Error('windowDays must be a positive number');
    }
    if (!Number.isInteger(minPrevious) || minPrevious < 0) {
      throw new Error('minPrevious must be a non-negative integer');
    }
    const currentEntry = ManifestEntry.parse(
      {
        release: current.release,
        releaseDate: current.releaseDate,
        endOfService: null,
        abortedBeforeUserWeight: false,
        chunkIndex: current.chunkIndex,
      },
      'current'
    );
    const prior = RetentionPlanner.#prior(predecessorManifest, predecessorDigest);
    if (prior.some(entry => entry.release === currentEntry.release)) {
      throw new Error(`release ${currentEntry.release} is already in the predecessor manifest`);
    }
    const previous = RetentionPlanner.#closeReplaced(prior, predecessorAborted, nowMs);

    // An open entry still serves, so it ranks as the most recent one.
    const endOf = entry =>
      entry.endOfService === null ? Number.MAX_SAFE_INTEGER : Date.parse(entry.endOfService);
    const ranked = previous
      .filter(entry => !entry.abortedBeforeUserWeight)
      .map(entry => ({
        entry,
        endMs: endOf(entry),
        dateMs: Date.parse(entry.releaseDate),
      }))
      .sort((a, b) => b.endMs - a.endMs || b.dateMs - a.dateMs);
    const guaranteed = new Set(ranked.slice(0, minPrevious).map(item => item.entry));
    const windowMs = windowDays * DAY_MS;
    const expired = previous.filter(
      entry =>
        !guaranteed.has(entry) &&
        entry.release !== servingRelease &&
        nowMs - endOf(entry) > windowMs
    );
    // Reopened only after the ranking: what prod serves is kept in addition to the two most recent
    // releases and never takes the place of one.
    const retained = previous
      .filter(entry => !expired.includes(entry))
      .map(entry => (entry.release === servingRelease ? { ...entry, endOfService: null } : entry));

    const keep = new Set([...currentEntry.chunkIndex, ...retained.flatMap(e => e.chunkIndex)]);
    const remove = new Set(
      expired.flatMap(entry => entry.chunkIndex).filter(value => !keep.has(value))
    );
    return {
      manifest: {
        schema: MANIFEST_SCHEMA,
        predecessorDigest,
        entries: [...retained, currentEntry],
      },
      keepPaths: [...keep].sort(),
      deletePaths: [...remove].sort(),
      expired: expired.map(entry => entry.release),
    };
  }

  static #prior(predecessorManifest, predecessorDigest) {
    if (predecessorManifest === null) {
      if (predecessorDigest !== null) {
        throw new Error('a predecessor digest needs the predecessor manifest it belongs to');
      }
      return [];
    }
    if (typeof predecessorDigest !== 'string' || predecessorDigest === '') {
      throw new Error('a predecessor manifest needs the digest of the image it came from');
    }
    return RetentionManifest.parse(predecessorManifest).entries;
  }

  static #closeReplaced(prior, aborted, nowMs) {
    const predecessor = prior.at(-1);
    if (aborted && predecessor?.endOfService !== null) {
      throw new Error('the predecessor manifest has no open entry to mark as aborted');
    }
    const endOfService = new Date(nowMs + ROLLOUT_MARGIN_DAYS * DAY_MS).toISOString();
    return prior.map(entry => {
      if (entry === predecessor) {
        return { ...entry, abortedBeforeUserWeight: entry.abortedBeforeUserWeight || aborted };
      }
      return entry.endOfService === null ? { ...entry, endOfService } : entry;
    });
  }
}

export class ServedRoutes {
  /**
   * The rewrite sources and the page documents of `config/routes.json`. A route in
   * `unrouted` keeps its document (it is still a route target) but has no rewrite source.
   */
  static of(routes, unrouted = UNMAPPED_ROUTES) {
    if (routes === null || typeof routes !== 'object' || Array.isArray(routes)) {
      throw new Error('routes must be an object of route to page document');
    }
    const entries = Object.entries(routes);
    for (const [route, target] of entries) {
      if (!(route === '/' || UriPath.isSafe(route)) || !UriPath.isSafe(target)) {
        throw new Error(`route ${JSON.stringify(route)} is not a safe route to document pair`);
      }
      if (UriPath.extension(target) !== 'html') {
        throw new Error(`route ${route} must target an .html document, got ${target}`);
      }
    }
    const sources = entries
      .map(([route]) => route)
      .filter(route => !unrouted.includes(route))
      .flatMap(route => RewriteSources.forRoute(route))
      .sort();
    return { sources, targets: [...new Set(entries.map(([, target]) => target))].sort() };
  }

  /**
   * The exact deny sources of the top-level `.html` files whose bare form (`/offline`) is
   * not a route source: the server would otherwise serve `/X` from `X.html` (spike Q2).
   */
  static denySources(files, sources) {
    const denied = RewriteSources.denied(files, sources);
    return [...new Set(denied)].sort();
  }
}

export class ListingVerifier {
  /**
   * The listing test. `listing` is every file of the served root; `allowListedCurrent` the
   * allow-listed originals of the current build; `manifest` the new retention manifest.
   * The listing must equal allow-listed current + union of the indexes + the siblings of
   * those, and every served `.html` must be a route target or have its bare form denied.
   */
  static verify({
    listing,
    allowListedCurrent,
    manifest,
    routeTargets,
    denyRewriteSources,
    requireSiblings = false,
    allowList,
  }) {
    const errors = [];
    const present = new Set(listing);
    const originals = [...present].filter(value => Siblings.originalOf(value) === null).sort();
    const originalSet = new Set(originals);
    const indexed = new Set(manifest.entries.flatMap(entry => entry.chunkIndex));
    const expected = [...new Set([...allowListedCurrent, ...indexed])].sort();
    const expectedSet = new Set(expected);

    for (const value of originals.filter(item => !expectedSet.has(item))) {
      errors.push(`unindexed extra path ${value}`);
    }
    for (const value of expected.filter(item => !originalSet.has(item))) {
      errors.push(`${indexed.has(value) ? 'indexed' : 'current'} path ${value} is missing`);
    }
    for (const value of [...present].sort()) {
      const original = Siblings.originalOf(value);
      if (original !== null && !originalSet.has(original)) {
        errors.push(`sibling ${value} has no original`);
      }
    }
    for (const value of expected.filter(item => !allowList.isServed(item))) {
      errors.push(
        `${indexed.has(value) ? 'indexed' : 'current'} path ${value} is outside the allow-list`
      );
    }
    if (requireSiblings) {
      for (const value of originals.filter(item => Siblings.isCompressible(item))) {
        for (const sibling of Siblings.of(value).filter(item => !present.has(item))) {
          errors.push(`compressible file ${value} lacks its sibling ${sibling}`);
        }
      }
    }
    const targets = new Set(routeTargets);
    const denied = new Set(denyRewriteSources);
    for (const value of originals.filter(item => UriPath.extension(item) === 'html')) {
      const bare = value.slice(0, -'.html'.length);
      if (!targets.has(value) && !denied.has(bare)) {
        errors.push(`served document ${value} is neither a route target nor denied at ${bare}`);
      }
    }
    for (const value of [...targets].sort().filter(item => !originalSet.has(item))) {
      errors.push(`route target ${value} is missing from the served root`);
    }
    return errors;
  }
}

/** What follows `<dest>.staging-`: the owner's pid, then the six characters of `mkdtemp`. */
const STAGING_SUFFIX = /^([1-9]\d*)-[A-Za-z0-9]{6}$/;

class Fs {
  static isInside(parent, child) {
    const relative = path.relative(parent, child);
    return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  }

  /** Every regular file under `root` as a sorted `/relative` path; refuses links. */
  static walk(root) {
    const found = [];
    const visit = (directory, prefix) => {
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const relative = `${prefix}/${entry.name}`;
        if (entry.isDirectory()) {
          visit(path.join(directory, entry.name), relative);
        } else if (entry.isFile()) {
          found.push(relative);
        } else {
          throw new Error(`${relative} is a link or special file; refusing to follow it`);
        }
      }
    };
    visit(root, '');
    return found.sort();
  }

  /** True when a process with this id exists (EPERM: it exists but is not ours to signal). */
  static isAlive(pid) {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return error.code === 'EPERM';
    }
  }

  /**
   * Removes the staging directories (`<dest>.staging-<pid>-<six characters>`) an interrupted
   * earlier build left beside `dest`: a Ctrl-C or a kill skips the `finally` that cleans them,
   * and nothing else would ever delete a full copy of the site. Only what is provably an
   * abandoned staging directory goes: a real directory with the exact name `mkdtemp` gives it,
   * whose owner process is gone, and that holds none of `inputs` (the trees the caller asked to
   * build from). Anything else that merely shares the prefix belongs to somebody else.
   */
  static sweepStaging(dest, inputs) {
    const parent = fs.realpathSync(path.dirname(dest));
    const prefix = `${path.basename(dest)}.staging-`;
    const realInputs = inputs.map(input => fs.realpathSync(input));
    for (const name of fs.readdirSync(parent)) {
      const owner = name.startsWith(prefix)
        ? STAGING_SUFFIX.exec(name.slice(prefix.length))?.[1]
        : undefined;
      const target = path.join(parent, name);
      if (
        owner !== undefined &&
        !Fs.isAlive(Number(owner)) &&
        !realInputs.some(input => Fs.isInside(target, input)) &&
        Fs.isRealDirectory(target)
      ) {
        fs.rmSync(target, { recursive: true, force: true });
      }
    }
  }

  /** A real directory: a symlink to one is refused, so a root can never lead elsewhere. */
  static isRealDirectory(target) {
    return fs.lstatSync(target, { throwIfNoEntry: false })?.isDirectory() === true;
  }

  static isFile(target) {
    return fs.lstatSync(target, { throwIfNoEntry: false })?.isFile() === true;
  }

  /**
   * True when `relative` is a regular file of the tree at `root` reached without a single link:
   * its resolved path must be the literal one under the resolved root, so a linked directory on
   * the way cannot bring in a file from outside the tree (or from elsewhere inside it).
   */
  static isFileOf(root, relative) {
    const target = path.join(fs.realpathSync(root), relative);
    return Fs.isFile(target) && fs.realpathSync(target) === target;
  }

  /** True when the predecessor holds `value` with exactly the bytes of the current build. */
  static isSameFile({ out, predecessorDir, value }) {
    return (
      Fs.isFileOf(predecessorDir, value) &&
      fs
        .readFileSync(path.join(out, value))
        .equals(fs.readFileSync(path.join(predecessorDir, value)))
    );
  }

  static copy(source, destination) {
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL);
  }

  /**
   * Gives every directory under `root` (and `root` itself) mode 0755 and every file 0644,
   * whatever the builder's umask or the mode of the source: the image user is not the
   * builder, so the published root must be world-readable and never writable.
   */
  static normalizeModes(root) {
    fs.chmodSync(root, DIRECTORY_MODE);
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      const child = path.join(root, entry.name);
      if (entry.isDirectory()) {
        Fs.normalizeModes(child);
      } else {
        fs.chmodSync(child, FILE_MODE);
      }
    }
  }
}

export class ServedRootBuilder {
  /**
   * Copies the allow-listed subset of `outDir` plus the retained predecessor chunks into
   * `destDir`, verifies the listing and, only when it is clean, writes the retention
   * manifest to `manifestPath` (outside `destDir`). Deletes nothing of the caller's: the
   * destination must be empty or absent, and expired chunks are simply never copied. The
   * root is staged beside `destDir` and renamed into place only once verified, so `destDir`
   * either holds a complete verified root or is left as it was (absent, or the empty
   * directory it was); the manifest is staged first and renamed after the root, and a failure
   * of that last rename removes the published root again, so the two appear together or not
   * at all. A failed build removes its own staging directory and manifest file, and the next
   * build sweeps the staging directories an interrupted one left. Throws on unusable input and returns `{errors, manifest, listing,
   * bytes, plan}`; a non-empty `errors` means no manifest was written and no root was published.
   */
  static build({
    outDir,
    destDir,
    manifestPath,
    release,
    releaseDate,
    now,
    policy,
    routes,
    predecessor = null,
    servingRelease = null,
    requireSiblings = false,
  }) {
    const out = path.resolve(outDir);
    const dest = path.resolve(destDir);
    const manifestFile = path.resolve(manifestPath);
    const predecessorDir = predecessor === null ? null : path.resolve(predecessor.dir);
    ServedRootBuilder.#guard({ out, dest, manifestFile, predecessorDir });

    const allowList = new AllowList(policy);
    const served = ServedRoutes.of(routes);
    const denySources = ServedRoutes.denySources(allowList.files, served.sources);

    const everything = Fs.walk(out);
    const everythingSet = new Set(everything);
    const kept = everything.filter(value => {
      const original = Siblings.originalOf(value);
      return original === null
        ? allowList.isServed(value)
        : everythingSet.has(original) && allowList.isServed(original);
    });
    const currentOriginals = kept.filter(value => Siblings.originalOf(value) === null);

    const plan = RetentionPlanner.plan({
      current: { release, releaseDate, chunkIndex: ChunkIndex.of(currentOriginals) },
      predecessorManifest: predecessor === null ? null : predecessor.manifest,
      predecessorDigest: predecessor === null ? null : predecessor.digest,
      predecessorAborted: predecessor === null ? false : predecessor.aborted,
      servingRelease,
      now,
    });

    fs.mkdirSync(path.dirname(dest), { recursive: true });
    Fs.sweepStaging(dest, predecessorDir === null ? [out] : [out, predecessorDir]);
    const destStat = fs.lstatSync(dest, { throwIfNoEntry: false });
    const staging = fs.mkdtempSync(`${dest}.staging-${process.pid}-`);
    const manifestStaged = `${manifestFile}.tmp-${process.pid}`;
    // mkdtemp makes the directory 0700; the modes are fixed explicitly after the copy.
    let errors;
    let listing;
    let bytes;
    try {
      for (const value of kept) {
        Fs.copy(path.join(out, value), path.join(staging, value));
      }
      if (predecessorDir !== null) {
        const current = new Set(kept);
        for (const value of plan.keepPaths.filter(item => allowList.isServed(item))) {
          ServedRootBuilder.#retain({ value, current, out, predecessorDir, staging });
        }
      }

      Fs.normalizeModes(staging);
      listing = Fs.walk(staging);
      bytes = listing.reduce((sum, value) => sum + fs.statSync(path.join(staging, value)).size, 0);
      errors = ListingVerifier.verify({
        listing,
        allowListedCurrent: currentOriginals,
        manifest: plan.manifest,
        routeTargets: served.targets,
        denyRewriteSources: denySources,
        requireSiblings,
        allowList,
      });
      if (errors.length === 0) {
        fs.mkdirSync(path.dirname(manifestFile), { recursive: true });
        fs.writeFileSync(manifestStaged, `${JSON.stringify(plan.manifest, null, 2)}\n`);
        fs.renameSync(staging, dest);
        try {
          fs.renameSync(manifestStaged, manifestFile);
        } catch (error) {
          fs.rmSync(dest, { recursive: true });
          if (destStat !== undefined) {
            // The destination was an empty directory the caller made: put it back.
            fs.mkdirSync(dest);
            fs.chmodSync(dest, destStat.mode & 0o7777);
          }
          throw error;
        }
      }
    } finally {
      fs.rmSync(staging, { recursive: true, force: true });
      fs.rmSync(manifestStaged, { force: true });
    }
    return { errors, manifest: plan.manifest, listing, bytes, plan };
  }

  /**
   * Copies what the predecessor holds of one retained path and the current build does not: the
   * file and its siblings, each judged on its own. A path both builds hold keeps the current
   * file, and takes a sibling it lacks only when the two originals are the same bytes: a
   * sibling is served in place of its original, so it must never compress a different one.
   */
  static #retain({ value, current, out, predecessorDir, staging }) {
    if (current.has(value) && !Fs.isSameFile({ out, predecessorDir, value })) {
      return;
    }
    for (const candidate of [value, ...Siblings.of(value)]) {
      if (!current.has(candidate) && Fs.isFileOf(predecessorDir, candidate)) {
        Fs.copy(path.join(predecessorDir, candidate), path.join(staging, candidate));
      }
    }
  }

  static #guard({ out, dest, manifestFile, predecessorDir }) {
    if (!Fs.isRealDirectory(out)) {
      throw new Error(`out directory ${out} does not exist or is not a real directory`);
    }
    if (Fs.isInside(out, dest) || Fs.isInside(dest, out)) {
      throw new Error('the served root and out must not contain one another');
    }
    if (Fs.isInside(dest, manifestFile)) {
      throw new Error('the retention manifest must be written outside the served root');
    }
    if (predecessorDir !== null) {
      if (Fs.isInside(dest, predecessorDir) || Fs.isInside(predecessorDir, dest)) {
        throw new Error('the served root and the predecessor must not contain one another');
      }
      if (!Fs.isRealDirectory(predecessorDir)) {
        throw new Error(
          `predecessor directory ${predecessorDir} does not exist or is not a real directory`
        );
      }
    }
    if (fs.lstatSync(dest, { throwIfNoEntry: false }) !== undefined) {
      if (!Fs.isRealDirectory(dest) || fs.readdirSync(dest).length > 0) {
        throw new Error(`the served root ${dest} must be empty or absent`);
      }
    }
  }
}

const VALUE_OPTIONS = Object.freeze([
  'manifest',
  'release',
  'release-date',
  'predecessor',
  'predecessor-manifest',
  'predecessor-digest',
  'serving-release',
  'now',
  'policy',
  'routes',
]);
const FLAG_OPTIONS = Object.freeze(['predecessor-aborted', 'require-siblings']);
const PREDECESSOR_OPTIONS = Object.freeze([
  'predecessor',
  'predecessor-manifest',
  'predecessor-digest',
]);

export const USAGE =
  'usage: build-served-root.mjs <out> <dest> --manifest <file> --release <id> ' +
  '--release-date <iso> [--predecessor <dir> --predecessor-manifest <file> ' +
  '--predecessor-digest <sha256> [--predecessor-aborted]] [--serving-release <commit>] ' +
  '[--now <iso>] [--policy <file>] [--routes <file>] [--require-siblings]';

export class CliArguments {
  static parse(argv) {
    const positional = [];
    const values = new Map();
    const flags = new Set();
    for (let i = 0; i < argv.length; i += 1) {
      const argument = argv[i];
      const name = argument.slice(2);
      if (!argument.startsWith('--')) {
        positional.push(argument);
      } else if (FLAG_OPTIONS.includes(name)) {
        flags.add(name);
      } else if (VALUE_OPTIONS.includes(name)) {
        i += 1;
        if (argv[i] === undefined || argv[i].startsWith('--') || values.has(name)) {
          throw new Error(`--${name} needs exactly one value\n${USAGE}`);
        }
        values.set(name, argv[i]);
      } else {
        throw new Error(`unknown option ${argument}\n${USAGE}`);
      }
    }
    if (positional.length !== 2) {
      throw new Error(`expected <out> and <dest>\n${USAGE}`);
    }
    for (const name of ['manifest', 'release', 'release-date']) {
      if (!values.has(name)) {
        throw new Error(`--${name} is required\n${USAGE}`);
      }
    }
    const grouped = PREDECESSOR_OPTIONS.filter(name => values.has(name));
    if (grouped.length !== 0 && grouped.length !== PREDECESSOR_OPTIONS.length) {
      throw new Error(`${PREDECESSOR_OPTIONS.map(n => `--${n}`).join(', ')} go together`);
    }
    const hasPredecessor = grouped.length !== 0;
    if (!hasPredecessor && flags.has('predecessor-aborted')) {
      throw new Error('--predecessor-aborted needs --predecessor');
    }
    if (hasPredecessor && !IMAGE_DIGEST.test(values.get('predecessor-digest'))) {
      throw new Error('--predecessor-digest must be a sha256 digest');
    }
    const servingRelease = values.get('serving-release') ?? null;
    if (servingRelease !== null && !COMMIT_SHA.test(servingRelease)) {
      throw new Error('--serving-release must be a full commit SHA');
    }
    return {
      outDir: positional[0],
      destDir: positional[1],
      manifestPath: values.get('manifest'),
      release: values.get('release'),
      releaseDate: values.get('release-date'),
      now: values.get('now') ?? null,
      policyPath: values.get('policy') ?? null,
      routesPath: values.get('routes') ?? null,
      requireSiblings: flags.has('require-siblings'),
      servingRelease,
      predecessor: hasPredecessor
        ? {
            dir: values.get('predecessor'),
            manifestPath: values.get('predecessor-manifest'),
            digest: values.get('predecessor-digest'),
            aborted: flags.has('predecessor-aborted'),
          }
        : null,
    };
  }
}

export class ServedRootCli {
  /**
   * Runs the CLI against `argv`, returning the exit code and the lines to print instead of
   * touching the process. `environment` carries `cwd`, the `now` clock and the default
   * policy and routes files.
   */
  static run(argv, { cwd, now, defaultPolicyPath, defaultRoutesPath }) {
    try {
      const args = CliArguments.parse(argv);
      const result = ServedRootBuilder.build({
        outDir: path.resolve(cwd, args.outDir),
        destDir: path.resolve(cwd, args.destDir),
        manifestPath: path.resolve(cwd, args.manifestPath),
        release: args.release,
        releaseDate: args.releaseDate,
        now: args.now ?? now(),
        policy: ServedRootCli.#json(path.resolve(cwd, args.policyPath ?? defaultPolicyPath)),
        routes: ServedRootCli.#json(path.resolve(cwd, args.routesPath ?? defaultRoutesPath)),
        requireSiblings: args.requireSiblings,
        servingRelease: args.servingRelease,
        predecessor:
          args.predecessor === null
            ? null
            : {
                dir: path.resolve(cwd, args.predecessor.dir),
                manifest: ServedRootCli.#json(path.resolve(cwd, args.predecessor.manifestPath)),
                digest: args.predecessor.digest,
                aborted: args.predecessor.aborted,
              },
      });
      if (result.errors.length > 0) {
        return { code: 1, lines: result.errors.map(error => Annotation.error(error)) };
      }
      const retained = result.manifest.entries.length - 1;
      return {
        code: 0,
        lines: [
          `served root ready: ${result.listing.length} files, ${retained} retained ` +
            `release(s), ${result.plan.expired.length} expired, ` +
            `${result.plan.deletePaths.length} chunk path(s) pruned`,
          ...ServedRootCli.#warnings(result, args.servingRelease),
        ],
      };
    } catch (error) {
      return { code: 1, lines: [Annotation.error(error.message)] };
    }
  }

  /** What a successful build should still tell its reader. */
  static #warnings({ manifest, bytes }, servingRelease) {
    const builds = manifest.entries.length;
    const warnings = [];
    if (builds > LARGE_ROOT.builds || bytes > LARGE_ROOT.bytes) {
      warnings.push(
        `the image holds the chunks of ${builds} builds, ${Math.round(bytes / 1e6)} MB in all; ` +
          `expected at most ${LARGE_ROOT.builds} builds and ${LARGE_ROOT.bytes / 1e6} MB. ` +
          'No chunk was dropped (docs/serving.md, "The predecessor of a published image")'
      );
    }
    if (servingRelease !== null && !manifest.entries.some(e => e.release === servingRelease)) {
      warnings.push(
        `prod serves ${servingRelease}, whose chunks the predecessor image does not hold: ` +
          'an open page of that release can miss a chunk once this image serves'
      );
    }
    return warnings.map(warning => Annotation.warning(warning));
  }

  static #json(file) {
    try {
      return JSON.parse(fs.readFileSync(file).toString());
    } catch (error) {
      throw new Error(`cannot read JSON ${file}: ${error.message}`);
    }
  }
}
