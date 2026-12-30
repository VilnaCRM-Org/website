import type { GraphQLFormattedError } from 'graphql';

type Extensions = GraphQLFormattedError['extensions'];

export function getErrorStatus(extensions: Extensions): number | undefined {
  return [extensions?.statusCode, extensions?.status].find(
    (status): status is number => typeof status === 'number'
  );
}
