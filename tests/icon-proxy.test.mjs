// Boss J 导航页图标抓取逻辑测试：vm 加载单文件 workers.js，桩掉 fetch / caches / HTMLRewriter。
// 运行：node tests/icon-proxy.test.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert';

const src = fs.readFileSync(new URL('../workers.js', import.meta.url), 'utf8')
  .replace('export default {', 'globalThis.__worker = {')
  + '\nglobalThis.__test = { handleIconProxy, fetchBestIcon, safeFetchIcon };\n';

class FakeHTMLRewriter {
  constructor() { this.handlers = []; }
  on(sel, h) { this.handlers.push([sel, h]); return this; }
  transform(response) {
    const handlers = this.handlers;
    const stream = new ReadableStream({
      async start(controller) {
        const html = await response.text();
        for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
          const attrs = {};
          for (const a of m[0].matchAll(/(\w[\w-]*)\s*=\s*"([^"]*)"/g)) attrs[a[1].toLowerCase()] = a[2];
          for (const [sel, h] of handlers) if (sel === 'link') h.element({ getAttribute: (n) => attrs[n] ?? null });
        }
        for (const [sel, h] of handlers) if (sel === 'head' && h.endTag) h.endTag();
        controller.enqueue(new TextEncoder().encode(html));
        controller.close();
      },
    });
    return new Response(stream);
  }
}

function load(router, presetCache = {}) {
  const calls = [];
  const store = new Map(Object.entries(presetCache));
  const puts = [];
  const ctx = {
    console, URL, Request, Response, Headers, AbortController, AbortSignal, TextEncoder, TextDecoder,
    setTimeout, clearTimeout, crypto: globalThis.crypto, HTMLRewriter: FakeHTMLRewriter,
    fetch: async (url, opts) => { calls.push(String(url)); return router(String(url)); },
    caches: { default: {
      match: async (key) => {
        const hit = store.get(key.url);
        return hit ? new Response(hit.body, { status: 200, headers: hit.headers }) : undefined;
      },
      put: async (key, res) => {
        puts.push(key.url);
        store.set(key.url, { body: await res.clone().text(), headers: Object.fromEntries(res.headers) });
      },
    } },
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  const waits = [];
  const execCtx = { waitUntil: (p) => waits.push(p) };
  const call = async (target, extra = '') => {
    const req = new Request('https://nav.example.com/api/icon?url=' + encodeURIComponent(target) + extra);
    const res = await ctx.__test.handleIconProxy(req, execCtx);
    await Promise.all(waits.splice(0));
    return res;
  };
  return { calls, puts, store, call, ctx, execCtx };
}

const png = (body) => new Response(body + 'x'.repeat(150), { status: 200, headers: { 'Content-Type': 'image/png' } });
const bodyStarts = async (res, prefix) => assert.ok((await res.text()).startsWith(prefix));
const notFound = () => new Response('no', { status: 404, headers: { 'Content-Type': 'text/html' } });
const html = (body, status = 200) => new Response(body, { status, headers: { 'Content-Type': 'text/html' } });
const isXinac = (u) => u.includes('api.xinac.net');

let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log('ok -', name); }

// 1 自有 link 图标优先，xinac 不被调用，长缓存，缓存键带 iconv=3
await test('own link icon beats xinac, long cache', async () => {
  const { calls, puts, call } = load((u) => {
    if (u === 'https://example.com/') return html('<head><link rel="apple-touch-icon" sizes="180x180" href="/my-icon.png"></head>');
    if (u === 'https://example.com/my-icon.png') return png('OWN');
    if (isXinac(u)) return png('XINAC');
    return notFound();
  });
  const res = await call('https://example.com/');
  await bodyStarts(res, 'OWN');
  assert.equal(res.headers.get('x-icon-cache-status'), 'MISS');
  assert.match(res.headers.get('cache-control'), /max-age=86400/); assert.doesNotMatch(res.headers.get('cache-control'), /immutable/);
  assert.equal(calls.some(isXinac), false);
  assert.equal(puts.length, 1);
  assert.match(puts[0], /iconv=3/);
});

// 2 页面 403 也继续试标准路径 /favicon.png
await test('standard path tried when page fetch fails', async () => {
  const { calls, call } = load((u) => {
    if (u === 'https://example.com/') return html('forbidden', 403);
    if (u === 'https://example.com/favicon.png') return png('STD');
    if (isXinac(u)) return png('XINAC');
    return notFound();
  });
  const res = await call('https://example.com/');
  await bodyStarts(res, 'STD');
  assert.equal(calls.some(isXinac), false);
});

// 3 自有全失败才走 xinac，短缓存 1 小时且不写边缘缓存
await test('xinac fallback only after own fails, 1-hour cache, no edge put', async () => {
  const { calls, puts, call } = load((u) => {
    if (u === 'https://example.com/') return html('<head><title>x</title></head>');
    if (isXinac(u)) return png('XINAC');
    return notFound();
  });
  const res = await call('https://example.com/');
  await bodyStarts(res, 'XINAC');
  assert.equal(res.headers.get('cache-control'), 'public, max-age=3600, s-maxage=3600');
  assert.ok(calls.findIndex(isXinac) > calls.findIndex((u) => u.endsWith('/favicon.ico')));
  assert.equal(puts.length, 0); // 第三方占位不写边缘缓存
});

// 4 全部失败 -> 默认地球图，短缓存 1 小时，不写边缘缓存
await test('all fail -> default, 1-hour cache, no edge put', async () => {
  const { puts, call } = load((u) => u === 'https://example.com/' ? html('<head></head>') : notFound());
  const res = await call('https://example.com/');
  assert.equal(res.headers.get('x-icon-cache-status'), 'DEFAULT');
  assert.equal(res.headers.get('cache-control'), 'public, max-age=3600, s-maxage=3600');
  assert.equal(puts.length, 0);
});

// 5 SSRF：内网目标一次 fetch 都不发，也不转发给 xinac
await test('SSRF target blocked, zero fetches', async () => {
  const { calls, call } = load(() => png('SHOULD-NOT'));
  const res = await call('http://127.0.0.1:8080/');
  assert.equal(res.headers.get('x-icon-cache-status'), 'DEFAULT');
  assert.equal(calls.length, 0);
});

// 6 SSRF：页面声明的内网图标地址被拦，不会被请求
await test('SSRF candidate icon blocked', async () => {
  const { calls, call } = load((u) => {
    if (u === 'https://example.com/') return html('<head><link rel="icon" href="http://192.168.1.1/icon.png"></head>');
    if (isXinac(u)) return png('XINAC');
    return notFound();
  });
  const res = await call('https://example.com/');
  await bodyStarts(res, 'XINAC');
  assert.equal(calls.some((u) => u.includes('192.168.')), false);
});

// 7 类型白名单：/favicon.ico 返回 HTML 不算图标，继续兜底
await test('html masquerading as favicon rejected', async () => {
  const { call } = load((u) => {
    if (u === 'https://example.com/') return html('<head></head>');
    if (u === 'https://example.com/favicon.ico') return html('<html>login</html>');
    if (isXinac(u)) return png('XINAC');
    return notFound();
  });
  const res = await call('https://example.com/');
  await bodyStarts(res, 'XINAC');
});

// 8 缓存命中不重复抓取；旧版无 iconv 的缓存键被绕开
await test('cache hit skips fetch; legacy cache key bypassed', async () => {
  const target = 'https://example.com/';
  const api = 'https://nav.example.com/api/icon?url=' + encodeURIComponent(target);
  const hit = load(() => png('SHOULD-NOT'), { [api + '&iconv=3']: { body: 'CACHED', headers: { 'Content-Type': 'image/png' } } });
  const res1 = await hit.call(target);
  await bodyStarts(res1, 'CACHED');
  assert.equal(res1.headers.get('x-icon-cache-status'), 'HIT');
  assert.equal(hit.calls.length, 0);

  const legacy = load((u) => u === target
    ? html('<head><link rel="icon" href="/i.png"></head>')
    : u.endsWith('/i.png') ? png('OWN') : notFound(),
    { [api]: { body: 'OLD-GLOBE', headers: { 'Content-Type': 'image/png' } } });
  const res2 = await legacy.call(target);
  await bodyStarts(res2, 'OWN');
});

// 9 缺 url 参数仍 400
await test('missing url -> 400', async () => {
  const { calls, ctx, execCtx } = load(() => png('X'));
  const res = await ctx.__test.handleIconProxy(new Request('https://nav.example.com/api/icon'), execCtx);
  assert.equal(res.status, 400);
  assert.equal(calls.length, 0);
});

// 10 Oracle 特例：直接用官方 favicon.ico（白底深红 O），不拿红底白 O 的 apple-touch-icon
await test('oracle uses official favicon, not apple-touch-icon', async () => {
  const { calls, call } = load((u) => {
    if (u === 'https://www.oracle.com/favicon.ico') return new Response('ORACLE-ORIGINAL' + 'x'.repeat(150), { status: 200, headers: { 'Content-Type': 'image/x-icon' } });
    if (u.includes('apple-touch-icon')) return png('RED-TILE');
    if (isXinac(u)) return png('XINAC');
    return html('<head><link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png"></head>');
  });
  const res = await call('https://www.oracle.com/');
  await bodyStarts(res, 'ORACLE-ORIGINAL');
  assert.equal(calls.some((u) => u.includes('apple-touch-icon')), false);
  assert.equal(calls.some(isXinac), false);

  // 子域名同样走官方原图标
  const sub = load((u) => u === 'https://www.oracle.com/favicon.ico'
    ? new Response('ORACLE-ORIGINAL' + 'x'.repeat(150), { status: 200, headers: { 'Content-Type': 'image/x-icon' } })
    : png('OTHER'));
  const res2 = await sub.call('https://cloud.oracle.com/');
  await bodyStarts(res2, 'ORACLE-ORIGINAL');
});


// 11 刷新绕缓存重抓，缓存键删 r/v
await test('refresh bypasses cache, cache key strips r/v', async () => {
  const target = 'https://example.com/';
  const api = 'https://nav.example.com/api/icon?url=' + encodeURIComponent(target);
  const t = load((u) => u === target ? html('<head><link rel="icon" href="/i.png"></head>') : u.endsWith('/i.png') ? png('NEW') : notFound(),
    { [api + '&iconv=3']: { body: 'OLD', headers: { 'Content-Type': 'image/png' } } });
  const res = await t.call(target, '&v=5&r=123');
  await bodyStarts(res, 'NEW');
  assert.equal(t.puts.length, 1);
  assert.doesNotMatch(t.puts[0], /[?&](r|v)=/);
});

// 12 刷新重抓只拿到第三方占位时保留旧缓存
await test('refresh keeps old icon when refetch falls to xinac', async () => {
  const target = 'https://example.com/';
  const api = 'https://nav.example.com/api/icon?url=' + encodeURIComponent(target);
  const t = load((u) => isXinac(u) ? png('XINAC') : u === target ? html('<head></head>') : notFound(),
    { [api + '&iconv=3']: { body: 'GOOD-OLD', headers: { 'Content-Type': 'image/png' } } });
  const res = await t.call(target, '&r=123');
  assert.equal(await res.text(), 'GOOD-OLD');
  assert.equal(res.headers.get('x-icon-cache-status'), 'KEPT');
  assert.equal(t.puts.length, 0);
});

// 13 空图标（<100字节）视为失败走兜底，不返回不缓存
await test('empty site icon rejected, xinac used, not cached', async () => {
  const t = load((u) => {
    if (u === 'https://example.com/') return html('<head><link rel="icon" href="/empty.ico"></head>');
    if (u.endsWith('/empty.ico')) return new Response('', { status: 200, headers: { 'Content-Type': 'image/x-icon' } });
    if (isXinac(u)) return png('XINAC');
    return notFound();
  });
  const res = await t.call('https://example.com/');
  await bodyStarts(res, 'XINAC');
  assert.equal(t.puts.length, 0);
});

// 14 刷新时源站第一次失败自动重试一次
await test('refresh retries site fetch once', async () => {
  let pageHits = 0;
  const t = load((u) => {
    if (u === 'https://example.com/') { pageHits++; return pageHits === 1 ? html('err', 500) : html('<head><link rel="icon" href="/i.png"></head>'); }
    if (u.endsWith('/i.png')) return png('RETRIED');
    if (isXinac(u)) return png('XINAC');
    return notFound();
  });
  const res = await t.call('https://example.com/', '&r=123');
  await bodyStarts(res, 'RETRIED');
});

// 15 前端静态检查：刷新按钮/记住设置/S-UI/onerror 顺序
await test('frontend refresh, remember, s-ui, onerror wiring', async () => {
  const srcText = fs.readFileSync(new URL('../workers.js', import.meta.url), 'utf8');
  assert.match(srcText, /onclick="refreshIcons\(\)"[^>]*>[\s\S]*?刷新图标/);
  assert.ok(srcText.indexOf('APP 视图') < srcText.indexOf('刷新图标') && srcText.indexOf('刷新图标') < srcText.indexOf('深色模式'));
  assert.match(srcText, /localStorage\.setItem\('iconRefresh', String\(Date\.now\(\)\)\)/);
  assert.match(srcText, /savePreferences'\) === 'true' && localStorage\.getItem\('appLayout'\)/);
  assert.match(srcText, /localStorage\.removeItem\('appLayout'\)/);
  assert.match(srcText, /\/s-ui\/i\.test\(link\.name/);
  assert.match(srcText, /data:image\/x-icon;base64,/);
  assert.ok(srcText.indexOf('icon.onerror = function()') < srcText.indexOf('icon.src = resolvedSrc;'));
  assert.doesNotMatch(srcText, /corg\.cc\.cd/);
});

console.log(`\n${passed} tests passed`);
