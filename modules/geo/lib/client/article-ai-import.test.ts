import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from '@e965/xlsx';
import {readImportMaterialFile} from './import-material';
import {reviewImportArticles} from './article-ai-import';

test('article AI intake reads arbitrary sheets and saved hyperlink targets without a URL column', async () => {
  const book=XLSX.utils.book_new();
  const sheet=XLSX.utils.aoa_to_sheet([['发布记录','发布入口'],['产品指南','查看文章']]);
  sheet.B2.l={Target:'https://blog.example.com/article?id=123&share=1'};
  XLSX.utils.book_append_sheet(book,sheet,'现有清单');
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['客户案例','https://news.example.com/case']]),'补充');
  const text=await readImportMaterialFile(new File([XLSX.write(book,{type:'array',bookType:'xlsx'})],'发布记录.xlsx'));
  assert.match(text,/产品指南/);
  assert.match(text,/https:\/\/blog\.example\.com\/article\?id=123&share=1/);
  assert.match(text,/客户案例/);
  assert.match(text,/https:\/\/news\.example\.com\/case/);
});

test('article reviews detect canonical duplicates and preserve functional IDs', () => {
  const checked=reviewImportArticles([
    {title:'旧文章',url:'https://example.com/a?id=1&utm_source=share#top'},
    {title:'新文章',url:'https://example.com/a?id=2'},
    {title:'重复新文章',url:'https://example.com/a?id=2'},
    {title:'错误链接',url:'javascript:alert(1)'},
  ],['https://example.com/a?id=1']);
  assert.match(checked[0].error,/重复|已存在/);
  assert.equal(checked[1].error,'');
  assert.equal(checked[1].normalizedUrl,'https://example.com/a?id=2');
  assert.match(checked[2].error,/重复/);
  assert.match(checked[3].error,/无效/);
});

test('article files fail on empty, oversized, or unsupported material rather than truncate', async () => {
  await assert.rejects(readImportMaterialFile(new File([''],'文章.txt')),/粘贴资料/);
  await assert.rejects(readImportMaterialFile(new File(['a'.repeat(40001)],'文章.txt')),/40000/);
  await assert.rejects(readImportMaterialFile(new File(['text'],'文章.exe')),/支持/);
});

test('187 URL-only articles read from a file stay complete through review', async () => {
  const urls=Array.from({length:187},(_,i)=>`https://example.com/article?id=${i}&share=1`);
  const source=await readImportMaterialFile(new File([urls.join('\n')],'发布记录.txt'));
  const reviewed=reviewImportArticles(source.split('\n').map(url=>({title:'',url})),[]);
  assert.deepEqual(reviewed.map(r=>r.normalizedUrl),urls);
  assert.ok(reviewed.every(r=>!r.error && !r.title));
});
