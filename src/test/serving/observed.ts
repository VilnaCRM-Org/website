import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Collects the answers the serving spec observed and writes them to
 * `test-results/serving-observed.json` (WEB-FR-11, Q9: "the observed behaviour is
 * recorded").
 *
 * Every write merges into the file already on disk, so a worker that restarts
 * after a failed test (CI retries) cannot drop the rows an earlier worker
 * recorded. Playwright empties `test-results/` at the start of a run, so rows of
 * an earlier run never survive into a new one.
 */

export const OBSERVED_PATH: string = 'test-results/serving-observed.json';

export type ObservedRow = Record<string, string | number | boolean | null>;

type ObservedFile = Record<string, Record<string, ObservedRow>>;

export class ObservedRecorder {
  public constructor(private readonly filePath: string = OBSERVED_PATH) {}

  public record(section: string, key: string, row: ObservedRow): void {
    const current: ObservedFile = this.read();
    const rows: Record<string, ObservedRow> = current[section] ?? {};

    rows[key] = row;
    current[section] = rows;

    mkdirSync(dirname(this.filePath), { recursive: true });
    writeFileSync(this.filePath, `${JSON.stringify(current, null, 2)}\n`);
  }

  private read(): ObservedFile {
    try {
      return JSON.parse(readFileSync(this.filePath, 'utf8')) as ObservedFile;
    } catch {
      return {};
    }
  }
}
