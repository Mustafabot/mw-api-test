import { MediaWikiApi } from 'wiki-saikou';
const url = process.argv[2];
const mode = process.argv[3];
const api = new MediaWikiApi({ baseURL: url, fexiosConfigs: { headers: { cookie: '' } } });
const cases: Record<string, () => Promise<any>> = {
  'str-params': () => api.post({ action: 'query', list: 'recentchanges', rclimit: '1' }),
  'num-param': () => api.post({ action: 'query', list: 'recentchanges', rclimit: 1 }),
  'noCache': () => api.post({ action: 'query', list: 'recentchanges', rclimit: '1' }, { noCache: true } as any),
  'num-noCache': () => api.post({ action: 'query', list: 'recentchanges', rclimit: 1 }, { noCache: true } as any),
};
try {
  const r = await cases[mode]();
  console.log(mode, 'OK', JSON.stringify(r.data).slice(0, 120));
} catch (e: any) {
  console.log(mode, 'ERR', e?.message, '| cause:', e?.cause?.message ?? e?.cause?.name, '| code:', e?.code);
}
