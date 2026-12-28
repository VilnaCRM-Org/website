import type { GraphQLFormattedError } from 'graphql';

type Extensions = GraphQLFormattedError['extensions'];

const EMAIL_TAKEN_CODE = 'EMAIL_ALREADY_REGISTERED';

function hasEmailTakenCode(value: unknown): boolean {
  return (value as { code?: unknown } | null)?.code === EMAIL_TAKEN_CODE;
}

export function isEmailTaken(extensions: Extensions): boolean {
  const violations: unknown = extensions?.violations;
  return (
    hasEmailTakenCode(extensions) ||
    (Array.isArray(violations) && violations.some(hasEmailTakenCode))
  );
}

export function getErrorStatus(extensions: Extensions): number | undefined {
  return [extensions?.statusCode, extensions?.status].find(
    (status): status is number => typeof status === 'number'
  );
}
