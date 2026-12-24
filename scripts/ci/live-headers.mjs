/**
 * The live half of the security-header gate: `make lint-headers-live`.
 *
 * It asks a running server and the edge in front of it for the answers a visitor can get (a page,
 * a hashed asset, an unknown path, a revalidation, a refused method) and compares each answer with
 * `config/security-headers.json` and `config/serving-policy.json`. The static half of the gate has
 * already held the policy to its baseline, so an answer that equals the policy meets it too.
 *
 * Both layers are required. The edge owns the 404 document, the method refusal and the headers of
 * every error, so a run that asked only the server would prove less than it says.
 *
 * Known limits of the server alone (docs/serving.md, Q1 and Q9): its 405 carries no configured
 * header and no `Allow`, and its 404 has the cache class of the path. Those rows print what the
 * server sent, and only the edge has to meet the rule.
 */
const TIMEOUT_MS = 10_000;
const UNKNOWN_PAGE = '/lint-headers-live-unknown';
const HASHED_ASSET = /\/_next\/static\/[^"'\s)\\]+\.(?:js|css)/;
const MUTATING_METHODS = Object.freeze(['POST', 'PUT', 'PATCH', 'DELETE', 'TRACE']);

class Answer {
  constructor(response, body) {
    this.status = response.status;
    this.headers = response.headers;
    this.body = body;
  }

  static async of(baseUrl, path, options = {}) {
    const response = await fetch(new URL(path, baseUrl), {
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      ...options,
    });
    return new Answer(response, await response.text());
  }

  header(name) {
    return this.headers.get(name);
  }

  get validators() {
    const [etag, lastModified] = [this.header('etag'), this.header('last-modified')];
    return {
      ...(etag === null ? {} : { 'if-none-match': etag }),
      ...(lastModified === null ? {} : { 'if-modified-since': lastModified }),
    };
  }
}

export class LiveHeaders {
  #record;
  #headers;
  #policy;
  #urls;

  /** `record(scope, name, ok, detail)` is the report of the gate. */
  constructor({ urls, headers, policy, record }) {
    const [direct, edge] = urls;
    if (urls.length !== 2 || !URL.canParse(direct) || !URL.canParse(edge)) {
      throw new Error(
        'the live check needs two URLs, the server and the edge: --live <direct> <edge>'
      );
    }
    this.#urls = { direct, edge };
    this.#headers = headers;
    this.#policy = policy;
    this.#record = record;
  }

  async run() {
    for (const layer of ['direct', 'edge']) {
      try {
        await this.#served(layer);
        await this.#unknown(layer);
        await this.#methods(layer);
      } catch (error) {
        // One layer that does not answer must not hide the verdict on the other one.
        this.#record(`live ${layer}`, 'reachable', false, `${error.message} ${error.cause ?? ''}`);
      }
    }
  }

  #expect(scope, name, expected, actual) {
    this.#record(
      scope,
      name,
      actual === expected,
      actual === expected
        ? String(expected)
        : `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
    );
  }

  #security(scope, answer) {
    for (const [name, value] of Object.entries(this.#headers)) {
      this.#expect(scope, name, value, answer.header(name));
    }
  }

  async #served(layer) {
    const { revalidate, immutable } = this.#policy.cacheClasses;
    const home = await Answer.of(this.#urls[layer], '/');
    this.#ok(`live ${layer} page`, home, revalidate.cacheControl);
    const head = await Answer.of(this.#urls[layer], '/', { method: 'HEAD' });
    this.#ok(`live ${layer} page HEAD`, head, revalidate.cacheControl);
    this.#expect(`live ${layer} page HEAD`, 'body', '', head.body);
    await this.#revalidated(`live ${layer} page 304`, layer, '/', home, revalidate.cacheControl);

    const asset = HASHED_ASSET.exec(home.body)?.[0];
    if (asset === undefined) {
      this.#record(`live ${layer} asset`, 'path', false, 'the home page names no hashed asset');
      return;
    }
    const file = await Answer.of(this.#urls[layer], asset);
    this.#ok(`live ${layer} asset`, file, immutable.cacheControl);
    await this.#revalidated(`live ${layer} asset 304`, layer, asset, file, immutable.cacheControl);
  }

  #ok(scope, answer, cacheControl) {
    this.#expect(scope, 'status', 200, answer.status);
    this.#expect(scope, 'cache-control', cacheControl, answer.header('cache-control'));
    this.#security(scope, answer);
  }

  async #revalidated(scope, layer, path, fresh, cacheControl) {
    const headers = fresh.validators;
    if (Object.keys(headers).length === 0) {
      this.#record(scope, 'validator', false, 'the first answer has no ETag and no Last-Modified');
      return;
    }
    const answer = await Answer.of(this.#urls[layer], path, { headers });
    this.#expect(scope, 'status', 304, answer.status);
    this.#expect(scope, 'cache-control', cacheControl, answer.header('cache-control'));
    this.#security(scope, answer);
  }

  async #unknown(layer) {
    const { contentType, cacheControl, hashedMissCacheControl } = this.#policy.notFound;
    const rows = [
      { path: UNKNOWN_PAGE, cache: cacheControl },
      { path: `/_next/static${UNKNOWN_PAGE}.js`, cache: hashedMissCacheControl },
    ];
    for (const { path, cache } of rows) {
      for (const method of ['GET', 'HEAD']) {
        const scope = `live ${layer} 404 ${method} ${path}`;
        const answer = await Answer.of(this.#urls[layer], path, { method });
        this.#expect(scope, 'status', 404, answer.status);
        this.#security(scope, answer);
        if (layer === 'edge') {
          this.#expect(scope, 'content-type', contentType, answer.header('content-type'));
          this.#expect(scope, 'cache-control', cache, answer.header('cache-control'));
          this.#expect(scope, 'has a body', method === 'GET', answer.body !== '');
        }
      }
    }
  }

  async #methods(layer) {
    const post = await Answer.of(this.#urls[layer], '/', { method: 'POST' });
    const options = await Answer.of(this.#urls[layer], '/', { method: 'OPTIONS' });
    const [postScope, optionsScope] = [`live ${layer} POST`, `live ${layer} OPTIONS`];
    if (layer === 'edge') {
      for (const [scope, answer] of [
        [postScope, post],
        [optionsScope, options],
      ]) {
        this.#oneOf(scope, [403, 405], answer);
        this.#security(scope, answer);
      }
    } else {
      this.#expect(postScope, 'status', 405, post.status);
      this.#oneOf(optionsScope, [204, 405], options);
      if (options.status === 204) {
        this.#security(optionsScope, options);
      }
    }
    this.#allow(postScope, post);
    this.#allow(optionsScope, options);
  }

  #oneOf(scope, statuses, answer) {
    this.#record(
      scope,
      'status',
      statuses.includes(answer.status),
      `${answer.status}, allowed: ${statuses.join(' or ')}`
    );
  }

  /** `Allow` is optional here (Q9), but it must never offer a method that changes something. */
  #allow(scope, answer) {
    const allow = answer.header('allow');
    const offered = (allow ?? '').split(',').map(method => method.trim().toUpperCase());
    this.#record(
      scope,
      'allow',
      !offered.some(method => MUTATING_METHODS.includes(method)),
      allow ?? 'not sent'
    );
  }
}
