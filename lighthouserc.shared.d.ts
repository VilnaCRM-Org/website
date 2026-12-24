// Declaration shim for the sibling `lighthouserc.shared.js`, which stays JavaScript because
// Lighthouse CI loads its configs as CommonJS. Only what a TypeScript test imports is declared.

/** Extra collect settings for a deployed site, none without the name of our checks. */
export function deployedSettings(checkName?: string): {
  emulatedUserAgent?: string;
  skipAudits?: string[];
};
