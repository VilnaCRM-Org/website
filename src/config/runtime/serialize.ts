import type { RuntimeConfig } from './types';

const LINE_SEPARATOR = String.fromCharCode(8232);
const PARAGRAPH_SEPARATOR = String.fromCharCode(8233);

const UNSAFE_CHARS = new RegExp(`[<>&${LINE_SEPARATOR}${PARAGRAPH_SEPARATOR}]`, 'g');

function toUnicodeEscape(char: string): string {
  return `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`;
}

export function serializeRuntimeConfig(config: RuntimeConfig): string {
  return JSON.stringify(config).replace(UNSAFE_CHARS, toUnicodeEscape);
}
