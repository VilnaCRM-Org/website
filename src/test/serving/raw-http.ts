import { request, type IncomingHttpHeaders } from 'node:http';

/**
 * Raw HTTP client for the serving spec (S19.3, WEB-FR-11).
 *
 * Playwright's `request` fixture and `fetch` both normalise the request target
 * (dot segments, `%2E`, `//`) before it leaves the process, which would turn the
 * hostile rows into friendly ones. `node:http` writes the path to the request
 * line verbatim, so `.`, `..` and `%` reach the server exactly as written here.
 */

export interface RawResponse {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly body: Buffer;
}

export interface RawRequestOptions {
  readonly method?: string;
  readonly headers?: Record<string, string>;
}

const REQUEST_TIMEOUT_MS: number = 10_000;

export function rawRequest(
  baseUrl: string,
  path: string,
  options: RawRequestOptions = {}
): Promise<RawResponse> {
  const target: URL = new URL(baseUrl);
  const method: string = options.method ?? 'GET';
  const hasBody: boolean = ['POST', 'PUT', 'PATCH'].includes(method);

  return new Promise<RawResponse>((resolve, reject) => {
    const req = request(
      {
        // `URL.hostname` keeps the brackets of an IPv6 literal; node:http wants it bare.
        hostname: target.hostname.replace(/^\[|\]$/g, ''),
        port: target.port,
        method,
        // Passed through untouched: the point of this client.
        path,
        headers: {
          // `identity` keeps byte comparisons independent of negotiation unless
          // a row opts in to an encoding.
          'accept-encoding': 'identity',
          ...(hasBody ? { 'content-length': '0' } : {}),
          ...options.headers,
        },
        timeout: REQUEST_TIMEOUT_MS,
      },
      res => {
        const chunks: Buffer[] = [];

        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('error', reject);
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          })
        );
      }
    );

    req.on('timeout', () => req.destroy(new Error(`${method} ${path} timed out`)));
    req.on('error', reject);
    req.end();
  });
}

/** A response header as one string (repeated values joined with `, `), or `undefined`. */
export function headerValue(headers: IncomingHttpHeaders, name: string): string | undefined {
  const value: string | string[] | undefined = headers[name.toLowerCase()];

  return Array.isArray(value) ? value.join(', ') : value;
}
