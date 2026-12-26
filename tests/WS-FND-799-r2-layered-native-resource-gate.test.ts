/** Closed exact-art transport fixture, no Chromium launch in automated unit tests. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import { after as gateAfter, afterEach as gateAfterEach } from 'node:test';

/* 门禁按恰好一行「N/M 通过」核对断言数,认不出 `node:test` 自带的汇总。 */
let gateTotal = 0;
let gatePassed = 0;
gateAfterEach((t) => { gateTotal += 1; if ('passed' in t && t.passed === true) gatePassed += 1; });
gateAfter(() => console.log(`[WS-FND-799] ${gatePassed}/${gateTotal} 通过`));
type Header={name:string;value:string};
type FixtureResponse={name:string;responseCode:number;responseHeaders:Header[];body?:string};
// Load actual CLI-native ESM without making an ambient declaration for .mjs files.
const builderPath='../scripts/build-r2-layered-local-mount.mjs';
const smokePath='../scripts/r2-layered-native-png-smoke.mjs';
const {buildLayeredLocalPackage}:{buildLayeredLocalPackage:()=>Promise<{files:Map<string,Buffer>}>}=await import(builderPath);
const {createNativeFixtureResponse,nativeProbeOrigin}:{
  createNativeFixtureResponse:(files:Map<string,Buffer>,fault?:string)=>(request:unknown)=>FixtureResponse|null;
  nativeProbeOrigin:string;
}=await import(smokePath);

const home=nativeProbeOrigin+'/pkg/';
const built=await buildLayeredLocalPackage();
const request=(path:string)=>({method:'GET',url:home+path});

test('FND799 allows only exact five build resources and inert CSP document',()=>{
  const response=createNativeFixtureResponse(built.files);
  const page=response(request(''));
  assert.equal(page?.responseCode,200);
  assert.ok(page?.responseHeaders.some((header:{name:string,value:string})=>header.name==='Content-Security-Policy'&&header.value.includes("default-src 'none'")));
  assert.doesNotMatch(Buffer.from(page?.body??'','base64').toString(),/<script/i);
  for(const [name,bytes] of built.files){
    const entry=response(request(name));
    assert.equal(entry?.responseCode,200);
    assert.deepEqual(Buffer.from(entry?.body??'','base64'),bytes);
  }
});

test('FND799 refuses methods, nonreserved origins, extra paths, alternate serialization and hidden resources',()=>{
  const response=createNativeFixtureResponse(built.files);
  for(const bad of [
    {method:'POST',url:home},
    {method:'GET',url:'https://public.invalid/pkg/layered-local-mount.mjs'},
    {method:'GET',url:nativeProbeOrigin+'.invalid/pkg/layered-local-mount.mjs'},
    {method:'GET',url:home+'layered-local-mount.mjs?x=1'},
    {method:'GET',url:home+'assets/%6eeutral-face.png'},
    {method:'GET',url:home+'assets/../assets/neutral-face.png'},
    {method:'GET',url:home+'assets/neutral-face.png#different'},
    {method:'GET',url:home+'forbidden-redirect'},null,{method:'GET',url:42},
  ]) assert.equal(response(bad),null);
});

test('FND799 fixture hard fails replaced bytes and copied bytes never follow caller mutation',()=>{
  const asset='assets/neutral-face.png';
  const files=new Map(built.files);
  const source=files.get(asset);
  assert.ok(source);
  const bytes=Buffer.from(source);
  files.set(asset,bytes);
  const response=createNativeFixtureResponse(files);
  bytes[0]^=255;
  assert.throws(()=>createNativeFixtureResponse(files),/wrong pinned artifact/);
  assert.deepEqual(Buffer.from(response(request(asset))?.body??'','base64'),built.files.get(asset));
  assert.throws(()=>createNativeFixtureResponse(new Map([...built.files,['surplus',Buffer.alloc(1)]])),/invalid fixture/);
  const big=new Map(built.files);
  big.set(asset,Buffer.alloc(1024*1024+1));
  assert.throws(()=>createNativeFixtureResponse(big),/wrong pinned artifact/);
});

test('FND799 transports only explicit controlled short, same-size tamper, and forbidden redirect',()=>{
  const asset='assets/neutral-face.png';
  const original=built.files.get(asset);
  assert.ok(original);
  const tamper=createNativeFixtureResponse(built.files,'tamper')(request(asset));
  const altered=Buffer.from(tamper?.body??'','base64');
  assert.equal(altered.length,original.length);
  assert.notDeepEqual(altered,original);
  const short=createNativeFixtureResponse(built.files,'short')(request(asset));
  assert.equal(Buffer.from(short?.body??'','base64').length,original.length-1);
  const redirect=createNativeFixtureResponse(built.files,'redirect')(request(asset));
  assert.equal(redirect?.responseCode,302);
  assert.equal(redirect?.body,undefined);
  assert.deepEqual(redirect?.responseHeaders.at(-1),{name:'Location',value:home+'forbidden-redirect'});
  assert.equal(createNativeFixtureResponse(built.files)(request('forbidden-redirect')),null);
});
