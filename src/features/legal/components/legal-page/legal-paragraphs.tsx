import React from 'react';

import { UiTypography } from '@/components';

import styles from './styles';

function LegalParagraphs({ lines }: { lines: readonly string[] }): React.ReactElement {
  return (
    <>
      {lines.map(line => (
        <UiTypography key={line} component="p" variant="bodyText18" sx={styles.paragraph}>
          {line}
        </UiTypography>
      ))}
    </>
  );
}

export default LegalParagraphs;
