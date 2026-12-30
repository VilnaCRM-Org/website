import { Box } from '@mui/material';
import React from 'react';

import { UiTypography } from '@/components';

import { LegalSection as Section } from '../../types';

import LegalParagraphs from './legal-paragraphs';
import styles from './styles';

function LegalSection({ heading, paragraphs, items }: Section): React.ReactElement {
  return (
    <Box component="section">
      <UiTypography component="h2" variant="h4" sx={styles.sectionHeading}>
        {heading}
      </UiTypography>
      <LegalParagraphs lines={paragraphs} />
      {items.length > 0 ? (
        <Box component="ul" sx={styles.list}>
          {items.map(item => (
            <Box component="li" key={item} sx={styles.item}>
              <UiTypography component="span" variant="bodyText18">
                {item}
              </UiTypography>
            </Box>
          ))}
        </Box>
      ) : null}
    </Box>
  );
}

export default LegalSection;
