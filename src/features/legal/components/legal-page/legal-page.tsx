import { Box } from '@mui/material';
import React from 'react';
import { useTranslation } from 'react-i18next';

import { UiTypography } from '@/components';
import { LegalDocument } from '@/config/legal';
import { EN_LOCALE } from '@/config/locales';

import { LEGAL_TEXTS, OPERATOR_FACTS } from '../../constants';
import { fillFacts } from '../../helpers/fill-facts';
import { LegalLanguage, LegalText } from '../../types';

import LegalLinks from './legal-links';
import LegalParagraphs from './legal-paragraphs';
import LegalSection from './legal-section';
import LegalVersion from './legal-version';
import styles from './styles';

function LegalPage({ document }: { document: LegalDocument }): React.ReactElement {
  const { i18n } = useTranslation();
  const language: LegalLanguage = i18n.language === EN_LOCALE ? 'en' : 'uk';
  const text: LegalText = fillFacts(LEGAL_TEXTS[document][language], OPERATOR_FACTS, language);

  return (
    <Box component="article" sx={styles.wrapper}>
      <UiTypography component="h1" variant="h2" sx={styles.heading}>
        {text.heading}
      </UiTypography>
      <LegalVersion document={document} />
      <LegalParagraphs lines={text.intro} />
      {text.sections.map(section => (
        <LegalSection key={section.heading} {...section} />
      ))}
      <LegalLinks document={document} language={language} />
    </Box>
  );
}

export default LegalPage;
