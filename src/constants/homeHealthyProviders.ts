// Temporary home prioritisation while the Mola IP/VPS block is active
// (owner decision, 18 Dec 2026). Only the All-provider home surfaces use
// this list; catalog, search, explore, detail, and provider-specific
// home views remain available for every provider.
//
// RECOVERY: set TEMP_HOME_HEALTHY_PROVIDER_PRIORITY to false, build,
// restart kanodrama, and clear/warm the home cache. That single switch
// restores the normal home provider mix.
export const TEMP_HOME_HEALTHY_PROVIDER_PRIORITY = true;

export const TEMP_HOME_HEALTHY_PROVIDERS = [
  'DramaBoxV2',
  'DramaWave',
  'ShortMaxV2',
  'Shorten',
  'StarShort',
  'WeTV',
  'iDramaV2',
] as const;

const healthyProviderKeys = new Set(
  TEMP_HOME_HEALTHY_PROVIDERS.map((provider) =>
    provider.toLowerCase().replace(/[^a-z0-9]/g, '')
  )
);

export function isTempHomeHealthyProvider(provider: unknown): boolean {
  if (typeof provider !== 'string') return false;
  return healthyProviderKeys.has(
    provider.toLowerCase().replace(/[^a-z0-9]/g, '')
  );
}
