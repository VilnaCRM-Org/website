import React from 'react';
import { useTranslation } from 'react-i18next';

import { UiTypography } from '@/components';
import { LEGAL_VERSIONS, LegalDocument } from '@/config/legal';

import styles from './styles';

function LegalVersion({ document }: { document: LegalDocument }): React.ReactElement {
  const { t } = useTranslation();
  const version: string = LEGAL_VERSIONS[document];

  return (
    <UiTypography component="p" variant="medium16" sx={styles.version}>
      {t('legal.version')} <time dateTime={version}>{version}</time>
    </UiTypography>
  );
}

export default LegalVersion;
