import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  TEMP_HOME_HEALTHY_PROVIDER_PRIORITY,
  TEMP_HOME_HEALTHY_PROVIDERS,
  isTempHomeHealthyProvider,
} from '../src/constants/homeHealthyProviders.ts';

const read = (f: string) => fs.readFileSync(path.join(process.cwd(), f), 'utf8');

// Owner decision 18 Dec 2026: while the Mola IP/VPS block lasts, the
// All-provider home is filled only from the 7 providers whose streams
// still play. One switch restores the normal mix.
test('temporary home healthy-provider switch and list', () => {
  assert.equal(TEMP_HOME_HEALTHY_PROVIDER_PRIORITY, true);
  assert.deepEqual([...TEMP_HOME_HEALTHY_PROVIDERS], [
    'DramaBoxV2',
    'DramaWave',
    'ShortMaxV2',
    'Shorten',
    'StarShort',
    'WeTV',
    'iDramaV2',
  ]);
  assert.ok(isTempHomeHealthyProvider('dramaboxv2'));
  assert.ok(isTempHomeHealthyProvider('ShortMaxV2'));
  assert.ok(!isTempHomeHealthyProvider('NetShort'));
  assert.ok(!isTempHomeHealthyProvider('MeloLoV2'));
});

test('home payload, trending endpoint and client merge honour the switch', () => {
  const home = read('server/homeCache.ts');
  assert.ok(home.includes('prioritizeTempHealthyHomeSections'), 'home sections prioritised');
  assert.ok(home.includes("payload.provider !== 'All'"), 'provider views untouched');
  assert.ok(home.includes("provider: 'DramaWave'"), 'healthy upstream targets');
  const server = read('server.ts');
  assert.ok(server.includes('tempHealthyOnly'), 'trending endpoint filtered');
  assert.ok(server.includes("providerFilter === 'All'"), 'provider trending untouched');
  const app = read('src/App.tsx');
  assert.ok(app.includes('isTempHomeHealthyProvider(item.provider)'), 'client merge guard');
});
