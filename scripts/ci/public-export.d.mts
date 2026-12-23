// Declaration shim for the sibling ESM module `public-export.mjs`.
export class PublicExport {
  static isInternal(host: string, port: string | undefined, inScript: boolean): boolean;

  static internalHosts(directory: string): string[];

  static setApiServer(directory: string, contractFile: string): string;

  static dropMountedFile(directory: string): void;

  static compress(directory: string): void;

  static prepare(directory: string, contractFile: string): string;
}
