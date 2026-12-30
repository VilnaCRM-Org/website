import { render, screen } from '@testing-library/react';
import { t } from 'i18next';
import React from 'react';
import '@testing-library/jest-dom';

import EnglishPrivacy from '../../../pages/en/privacy';
import EnglishTerms from '../../../pages/en/terms';
import Privacy from '../../../pages/privacy';
import Terms from '../../../pages/terms';
import { SITE_ORIGIN } from '../../config/site';

// Without the Next head manager the metadata would never reach the document; React 19 hoists it.
function MockHead({ children }: { children: React.ReactNode }): React.ReactNode {
  return children;
}
jest.mock('next/head', () => ({ __esModule: true, default: MockHead }));

const PAGES = [
  { path: '/privacy', Page: Privacy, document: 'privacy' },
  { path: '/en/privacy', Page: EnglishPrivacy, document: 'privacy' },
  { path: '/terms', Page: Terms, document: 'terms' },
  { path: '/en/terms', Page: EnglishTerms, document: 'terms' },
] as const;

describe.each(PAGES)('$path', ({ path, Page, document: name }) => {
  it('has one main heading, its own title and its own canonical address', () => {
    render(<Page />);

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(document.title).toBe(t(`legal.${name}.title`));
    expect(document.head.querySelector('link[rel="canonical"]')).toHaveAttribute(
      'href',
      `${SITE_ORIGIN}${path}`
    );
    expect(document.head.querySelectorAll('link[rel="alternate"][hreflang]')).toHaveLength(3);
  });
});
