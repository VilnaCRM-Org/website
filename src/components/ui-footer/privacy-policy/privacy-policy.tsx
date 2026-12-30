import { Link, Stack } from '@mui/material';
import React from 'react';
import { useTranslation } from 'react-i18next';

import { UiTypography } from '@/components';
import { legalPath } from '@/config/legal';

import styles from './styles';

function PrivacyPolicy(): React.ReactElement {
  const { t, i18n } = useTranslation();

  return (
    <Stack direction="row" sx={styles.wrapper}>
      <Link sx={styles.policyLink} href={legalPath('privacy', i18n.language)}>
        <UiTypography variant="medium16" sx={styles.textColor}>
          {t('footer.privacy')}
        </UiTypography>
      </Link>
      <Link sx={styles.policyLink} href={legalPath('terms', i18n.language)}>
        <UiTypography variant="medium16" sx={styles.textColor}>
          {t('footer.usage_policy')}
        </UiTypography>
      </Link>
    </Stack>
  );
}

export default PrivacyPolicy;
