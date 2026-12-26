import type { FLAGS } from './flag-names';

export type FlagName = (typeof FLAGS)[keyof typeof FLAGS];

export type FlagReader = (name: FlagName) => boolean;
