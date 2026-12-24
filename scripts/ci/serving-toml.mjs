/**
 * Reader of the generated server configuration (`config/serving/static-web-server.toml`).
 *
 * The gates and the link check must judge the file that the server loads, not the inputs of the
 * generator. No TOML parser is installed, and some callers run before any package install, so this
 * module reads the small subset that `TomlWriter` emits: tables, arrays of tables, and keys with a
 * basic string, an integer or a boolean. Everything else throws with its line number, so a line
 * that this module does not understand can never be skipped in silence.
 */
import { UNROUTED_PATH } from './serving-config.mjs';

const TABLE = /^\[\[?[a-z.]+\]\]?$/;
const PAIR = /^([A-Za-z0-9_-]+) = (.+)$/;
const SCALAR = /^(?:"(?:[^"\\]|\\.)*"|\d+|true|false)$/;
const DIRECTORY_GLOB = /^(\/[^*?[\]{}]*\/)\*\*$/;
const GLOB_CHARACTER = /[*?[\]{}]/;

class TomlLine {
  constructor(text, number) {
    this.text = text;
    this.number = number;
  }

  refuse(reason) {
    return new Error(`static-web-server.toml line ${this.number}: ${reason}: ${this.text}`);
  }

  /** `[name, value]` of a `name = value` line. The strings of `TomlWriter` are JSON strings. */
  pair() {
    const [, name, value] = PAIR.exec(this.text) ?? [];
    if (name === undefined || !SCALAR.test(value)) {
      throw this.refuse('not a table header or a `key = value` line');
    }
    return [name, JSON.parse(value)];
  }
}

/** Header rules in file order; the server applies all that match, and the last value wins. */
export class HeaderRules {
  constructor(rules) {
    this.rules = rules;
  }

  static #matches(source, requestPath) {
    if (source === '**') {
      return true;
    }
    const directory = DIRECTORY_GLOB.exec(source)?.[1];
    if (directory !== undefined) {
      return requestPath.startsWith(directory);
    }
    if (GLOB_CHARACTER.test(source)) {
      throw new Error(`header rule source is not "**", "/directory/**" or a plain path: ${source}`);
    }
    return source === requestPath;
  }

  /** The configured response headers of a path, by lower-case name. */
  of(requestPath) {
    const matching = this.rules.filter(({ source }) => HeaderRules.#matches(source, requestPath));
    return Object.fromEntries(
      matching
        .flatMap(({ headers }) => Object.entries(headers))
        .map(([name, value]) => [name.toLowerCase(), value])
    );
  }
}

export class ServingToml {
  static #openers = Object.freeze({
    '[general]': state => state.general,
    '[[advanced.rewrites]]': state => state.rewrites[state.rewrites.push({}) - 1],
    '[[advanced.headers]]': state => state.headers[state.headers.push({}) - 1],
    '[advanced.headers.headers]': state => {
      const rule = state.headers.at(-1);
      if (rule === undefined || rule.headers !== undefined) {
        return null;
      }
      rule.headers = {};
      return rule.headers;
    },
  });

  /** `{ general, rewrites, headers }`; throws on a line or a block it does not understand. */
  static parse(text) {
    const state = { general: {}, rewrites: [], headers: [] };
    let table = null;
    text.split('\n').forEach((raw, index) => {
      if (raw === '' || raw.startsWith('#')) {
        return;
      }
      const line = new TomlLine(raw, index + 1);
      if (TABLE.test(raw)) {
        table = ServingToml.#openers[raw]?.(state) ?? null;
        if (table === null) {
          throw line.refuse('unexpected table');
        }
        return;
      }
      const [name, value] = line.pair();
      if (table === null || Object.hasOwn(table, name)) {
        throw line.refuse(table === null ? 'key outside a table' : 'duplicate key');
      }
      table[name] = value;
    });
    for (const { source, destination } of state.rewrites) {
      if (typeof source !== 'string' || typeof destination !== 'string') {
        throw new Error('static-web-server.toml: a rewrite needs a source and a destination');
      }
    }
    for (const { source, headers } of state.headers) {
      if (typeof source !== 'string' || headers === undefined) {
        throw new Error('static-web-server.toml: a header rule needs a source and headers');
      }
    }
    return { ...state, headers: new HeaderRules(state.headers) };
  }

  /** Request path to served document, without the rewrites that only deny a path. */
  static routeMap(text) {
    const routes = ServingToml.parse(text).rewrites.filter(
      ({ destination }) => destination !== UNROUTED_PATH
    );
    const map = Object.fromEntries(routes.map(({ source, destination }) => [source, destination]));
    if (routes.length === 0 || Object.keys(map).length !== routes.length) {
      throw new Error('static-web-server.toml: the route rewrites are absent or name a path twice');
    }
    return map;
  }
}
