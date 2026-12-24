import nextEnv from '@next/env';

const { loadEnvConfig } = nextEnv;

loadEnvConfig(process.cwd());

// Set on a deployed site: our requests there carry the name of our checks (docs/serving.md).
const checkName = process.env.SITE_CHECK_NAME;

async function nameTheCheck(page) {
  await page.setUserAgent(`${await page.browser().userAgent()} ${checkName}`);
}

class ScenarioBuilder {
  constructor(path) {
    this.path = path;
    this.url = () => {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL;
      return this.path ? `${baseUrl}/${this.path}` : baseUrl;
    };
  }

  createScenario(scenarioOptions) {
    // memlab scenarios are plain objects conforming to IScenario interface
    return {
      url: this.url,
      ...(checkName ? { beforeInitialPageLoad: nameTheCheck } : {}),
      ...scenarioOptions,
    };
  }
}

export default ScenarioBuilder;
