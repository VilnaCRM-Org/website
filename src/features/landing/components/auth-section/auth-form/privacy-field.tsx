import React from 'react';
import { Controller } from 'react-hook-form';
import { Trans, useTranslation } from 'react-i18next';

import { UiCheckbox, UiLink, UiTypography } from '@/components';
import { legalPath } from '@/config/legal';

import styles from './styles';
import { AuthFormProps } from './types';

function PolicyConsentText(): React.ReactElement {
  const { i18n } = useTranslation();

  return (
    <UiTypography variant="medium14" sx={styles.privacyText}>
      <Trans i18nKey="sign_up.form.confidential_text.fullText">
        I have read and accept the
        <UiLink
          href={legalPath('privacy', i18n.language)}
          target="_blank"
          rel="noopener noreferrer"
        >
          Privacy Policy
        </UiLink>
        and the
        <UiLink href={legalPath('terms', i18n.language)} target="_blank" rel="noopener noreferrer">
          Usage Policy
        </UiLink>
        of the VilnaCRM Service
      </Trans>
    </UiTypography>
  );
}

function PrivacyField({
  control,
  formValidationErrors,
}: Pick<AuthFormProps, 'control' | 'formValidationErrors'>): React.ReactElement {
  return (
    <Controller
      control={control}
      name="Privacy"
      rules={{ required: true }}
      render={({ field: { value, onChange } }) => (
        <UiCheckbox
          onChange={onChange}
          checked={value}
          error={!!formValidationErrors.Privacy}
          sx={styles.labelText as React.CSSProperties}
          label={<PolicyConsentText />}
        />
      )}
    />
  );
}

export default PrivacyField;
