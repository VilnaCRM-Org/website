import React from 'react';

import LegalPage from './legal-page';

export function PrivacyPolicy(): React.ReactElement {
  return <LegalPage document="privacy" />;
}

export function TermsOfUse(): React.ReactElement {
  return <LegalPage document="terms" />;
}
