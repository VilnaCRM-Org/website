import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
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
    // Written beside the target and renamed over it, so a reader (or a retry after a crash)
    // never sees a half-written artifact.
    const staging: string = `${this.filePath}.${process.pid}.tmp`;

    writeFileSync(staging, `${JSON.stringify(current, null, 2)}\n`);
    renameSync(staging, this.filePath);
  }

  private read(): ObservedFile {
    try {
      return JSON.parse(readFileSync(this.filePath, 'utf8')) as ObservedFile;
    } catch (error) {
      // Only a missing file means "nothing recorded yet"; a truncated or unreadable
      // artifact must fail loudly instead of being replaced by a single row.
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return {};
      }

      throw error;
    }
  }
}
