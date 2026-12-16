import assert from 'node:assert/strict';
import test from 'node:test';
import {normalizeOwnedDomain, matchesOwnedDomain, ownedDomainStats, ownedArticleCitationIndex, type OwnedDomain} from './owned-sources';

const rule:OwnedDomain={id:'domain',domain:'example.com',note:'官网',include_subdomains:true,created_at:'today'};
test('owned domains normalize roots and reject article paths, ports, IPs and credentials', () => {
  assert.equal(normalizeOwnedDomain('https://Example.COM/'),'example.com');
  assert.equal(normalizeOwnedDomain('例子.公司'),'xn--fsqu00a.xn--55qx5d');
  for(const value of ['example.com/a','example.com?x=1','http://u:p@example.com','127.0.0.1','localhost','example.com:8080'])assert.equal(normalizeOwnedDomain(value),null);
});
test('DNS boundaries and optional subdomains prevent matching lookalike sites', () => {
  assert.equal(matchesOwnedDomain('https://example.com/a',rule),true);
  assert.equal(matchesOwnedDomain('https://blog.example.com/a',rule),true);
  for(const url of ['https://notexample.com/a','https://example.com.evil.net/a','https://example.com@evil.net/a'])assert.equal(matchesOwnedDomain(url,rule),false);
  assert.equal(matchesOwnedDomain('https://blog.example.com/a',{...rule,include_subdomains:false}),false);
});
test('domain statistics deduplicate articles while retaining platform citation counts', () => {
  const rows=ownedDomainStats([rule],[
    {source_url:'https://example.com/a?id=1&utm_source=x',cite_count:3},
    {source_url:'https://example.com/a?id=1',cite_count:2},
    {source_url:'https://blog.example.com/b',cite_count:1},
    {source_url:'https://notexample.com/a',cite_count:50},
  ]);
  assert.equal(rows[0].article_count,2);
  assert.equal(rows[0].cite_count,6);
});


test('article citation reverse index merges question/platform channels and records latest date', () => {
  const url='https://blog.example.com/article?id=123';
  const question='半导体激光芯片品牌有哪些值得推荐？';
  const result=ownedArticleCitationIndex([
    {source_url:url+'#section', keyword:question, platform:'doubao-app', cite_count:2, date:'2026-12-01'},
    {source_url:url+'&utm_source=ai', keyword:question, platform:'doubao-web', cite_count:3, date:'2026-12-07'},
    {source_url:url, keyword:question, platform:'deepseek-web', date:'2026-12-08'},
    {source_url:url, keyword:'激光芯片供应商', platform:'doubao', cite_count:1, date:'2026-12-08'},
  ]).get(url)!;
  assert.equal(result.count,7);
  assert.equal(result.unattributedCount,0);
  assert.deepEqual(result.platforms,['doubao','deepseek']);
  assert.equal(result.questions.length,3);
  const row=result.questions.find(row=>row.question===question&&row.platform==='doubao')!;
  assert.equal(row.count,5);
  assert.equal(row.firstDate,'2026-12-01');
  assert.equal(row.latestDate,'2026-12-07');
  assert.equal(result.questions[0].latestDate,'2026-12-08');
});

test('article citation matching preserves functional URL parameters and never matches a domain alone', () => {
  const index=ownedArticleCitationIndex([
    {source_url:'https://example.com/a?id=1', keyword:'问题一', cite_count:2},
    {source_url:'https://example.com/a?id=2', keyword:'问题二', cite_count:3},
    {source_url:'https://example.com/b', keyword:'问题三', cite_count:4},
  ]);
  assert.equal(index.size,3);
  assert.equal(index.get('https://example.com/a?id=1')!.count,2);
  assert.equal(index.get('https://example.com/a?id=2')!.questions[0].question,'问题二');
});

test('aggregate-only citations retain counts without inventing keywords or dates', () => {
  const url='https://example.com/a';
  const result=ownedArticleCitationIndex([
    {source_url:url, cite_count:6, platform:'qianwen-web'},
    {source_url:url, keyword:'   ', cite_count:2},
    {source_url:url, keyword:' 原问题？ ', cite_count:1},
  ]).get(url)!;
  assert.equal(result.count,9);
  assert.equal(result.unattributedCount,8);
  assert.equal(result.questions[0].question,' 原问题？ ');
  assert.equal(result.questions[0].platform,'');
  assert.equal(result.questions[0].latestDate,null);
  assert.equal(result.questions.reduce((n,row)=>n+row.count,0)+result.unattributedCount,result.count);
});

test('unsupported platforms, invalid URLs and nonpositive or invalid counts do not become article citations', () => {
  const url='https://example.com/a';
  const index=ownedArticleCitationIndex([
    {source_url:url, keyword:'问题', platform:'chatgpt', cite_count:5},
    {source_url:'javascript:alert(1)', keyword:'问题', cite_count:1},
    ...[0,-1,NaN,Infinity].map(cite_count=>({source_url:url, keyword:'问题', cite_count})),
  ]);
  assert.equal(index.size,0);
});
