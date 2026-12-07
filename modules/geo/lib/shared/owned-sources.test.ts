import assert from 'node:assert/strict';
import test from 'node:test';
import {normalizeOwnedDomain, matchesOwnedDomain, ownedDomainStats, type OwnedDomain} from './owned-sources';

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
