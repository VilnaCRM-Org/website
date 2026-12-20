import nextEnv from '@next/env';

const { loadEnvConfig } = nextEnv;

loadEnvConfig(process.cwd());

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
      ...scenarioOptions,
    };
  }
}

export default ScenarioBuilder;
