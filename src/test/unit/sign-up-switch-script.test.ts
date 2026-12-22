import fs from 'node:fs';
import path from 'node:path';

import {
  RUNTIME_CONFIG_ELEMENT_ID,
  SIGN_UP_ATTRIBUTE,
  SIGN_UP_ATTRIBUTE_ON,
  SIGN_UP_SWITCH_SCRIPT_SRC,
} from '@/config/runtime/constants';

const SCRIPT: string = fs.readFileSync(
  path.join(path.resolve(__dirname, '..', '..', '..', 'public'), SIGN_UP_SWITCH_SCRIPT_SRC),
  'utf-8'
);

function runWithBlock(content: string | null): string | null {
  document.head.innerHTML =
    content === null
      ? ''
      : `<script type="application/json" id="${RUNTIME_CONFIG_ELEMENT_ID}"></script>`;
  document.body.innerHTML = '<h2 id="signUp">notice</h2><h2 id="signUp-pending">preview</h2>';
  if (content !== null) {
    (document.getElementById(RUNTIME_CONFIG_ELEMENT_ID) as HTMLElement).textContent = content;
  }
  document.documentElement.removeAttribute(SIGN_UP_ATTRIBUTE);
  const script = document.createElement('script');
  script.textContent = SCRIPT;
  document.head.append(script);
  return document.documentElement.getAttribute(SIGN_UP_ATTRIBUTE);
}

afterEach(() => {
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  document.documentElement.removeAttribute(SIGN_UP_ATTRIBUTE);
});

describe('public/layout/sign-up-switch.js', () => {
  it('marks the page when sign-up is open (positive)', () => {
    expect(runWithBlock('{"signUpEnabled":true}')).toBe(SIGN_UP_ATTRIBUTE_ON);
  });

  it('hands the #signUp anchor to the form preview (positive)', () => {
    runWithBlock('{"signUpEnabled":true}');

    expect(document.getElementById('signUp')?.textContent).toBe('preview');
    expect(document.getElementById('signUp-closed')?.textContent).toBe('notice');
  });

  it('keeps the #signUp anchor on the notice when sign-up is closed (fail safe)', () => {
    runWithBlock('{"signUpEnabled":false}');

    expect(document.getElementById('signUp')?.textContent).toBe('notice');
  });

  it.each([
    ['sign-up is closed', '{"signUpEnabled":false}'],
    ['the switch is missing', '{"graphqlApiUrl":"https://api.example.com/graphql"}'],
    ['the switch is the string "true"', '{"signUpEnabled":"true"}'],
    ['the block is not JSON', '{not json'],
    ['the block is empty', ''],
    ['the block is JSON null', 'null'],
  ])('leaves the page unmarked when %s (fail safe)', (_label, content) => {
    expect(runWithBlock(content)).toBeNull();
  });

  it('leaves the page unmarked when there is no data block (fail safe)', () => {
    expect(runWithBlock(null)).toBeNull();
  });
});
