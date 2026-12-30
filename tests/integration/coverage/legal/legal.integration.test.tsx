import { render, screen } from '@testing-library/react';
import i18n, { t } from 'i18next';
import { I18nextProvider } from 'react-i18next';

import { LEGAL_VERSIONS, legalAlternates } from '@/config/legal';
import { PrivacyPolicy, TermsOfUse } from '@/features/legal';

function renderIn(language: string, ui: React.ReactElement): void {
  render(<I18nextProvider i18n={i18n.cloneInstance({ lng: language })}>{ui}</I18nextProvider>);
}

describe('integration: legal pages', () => {
  it('shows the privacy policy in Ukrainian with its version and links', () => {
    renderIn('uk', <PrivacyPolicy />);

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Політика конфіденційності'
    );
    expect(screen.getByText(LEGAL_VERSIONS.privacy)).toHaveAttribute(
      'datetime',
      LEGAL_VERSIONS.privacy
    );
    expect(screen.getAllByRole('list').length).toBeGreaterThan(0);

    const hrefs = screen.getAllByRole('link').map(link => link.getAttribute('href'));
    expect(hrefs).toEqual(['mailto:info@vilnacrm.com', '/terms', '/en/privacy', '/']);
    expect(screen.getByText(t('legal.other_language', { lng: 'uk' }))).toHaveAttribute(
      'lang',
      'en'
    );
  });

  it('names both languages of a document as alternates', () => {
    expect(legalAlternates('privacy').map(({ path }) => path)).toEqual([
      '/privacy',
      '/en/privacy',
      '/privacy',
    ]);
  });

  it('shows the terms in English and stays in English', () => {
    renderIn('en', <TermsOfUse />);

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Terms of use');
    const hrefs = screen.getAllByRole('link').map(link => link.getAttribute('href'));
    expect(hrefs).toEqual(['mailto:info@vilnacrm.com', '/en/privacy', '/terms', '/en']);
  });
});
