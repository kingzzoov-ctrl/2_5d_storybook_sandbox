/** Optional operator-owned direct HTTPS composition for #918 actual
 * formal Dawn original mobile app. No default listener or deployment. */
import type { LocalAccountAuthenticator } from '../auth/original_local_accounts.ts';
import type { FreshOriginalFormalLowlandsFile } from '../db/driver.sqlite.ts';
import type { IncomingMessage,ServerResponse } from 'node:http';
import { chooseOriginalFormalDawnMobileService } from './r2_original_formal_dawn_mobile_service.ts';
import { prepareOwnedOriginalHttps,type OriginalPrivateHttpsChoice } from './original_owned_private_https.ts';

type SelectedDawn=Parameters<typeof chooseOriginalFormalDawnMobileService>[0];
const nativeLoginDocument='/r2/account';
const browserAsset='/assets/r2-dawn.js';
const selectedLoginPath=(s:string)=>/^\/r2\/account\/[A-Za-z0-9_-]{1,48}$/.exec(s)?.[0]===s;
const one=(req:IncomingMessage,name:string):string|null=>{
  const values=req.headersDistinct[name];
  return values?.length===1&&typeof values[0]==='string'?values[0]:null;
};
const dawnPath=(s:string)=>/^\/r2\/dawn\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.exec(s)?.[0]===s;

/** Must receive a native fresh-file selection from the operator, the chosen
 * compiled Dawn bundle + its digest, preexisting scoped custody in the
 * authentic local account source, and direct TLS material. Does not create
 * credentials or infer the actor from a cookie, login string or URL. */
export function prepareOriginalDawnPrivateHttps(choice:OriginalPrivateHttpsChoice,
    selected:SelectedDawn,originalFile:FreshOriginalFormalLowlandsFile,accounts:LocalAccountAuthenticator){
  const origin=accounts.origin, loginPath=choice.accountPaths.loginPath, playPath=selected.pagePath;
  const paths=[choice.accountPaths.registerPath,loginPath,choice.accountPaths.logoutPath,nativeLoginDocument,
    browserAsset,selected.socketPath,playPath];
  if(!selectedLoginPath(loginPath)||!dawnPath(playPath)||new Set(paths).size!==paths.length)
    throw Error('One explicit formal Dawn sign-in document and distinct native paths required');
  const loginHtml='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>晨曦镇 · 登录</title>'+
    '<script type="module" src="'+browserAsset+'"></script></head>'+
    '<body><main id="original-dawn-login-root" data-path="'+nativeLoginDocument+'" data-login="'+loginPath+
    '" data-play="'+playPath+'"><h1>进入晨曦镇</h1>'+
    '<form id="original-dawn-login-form" method="post"><p><label>账号 <input id="original-dawn-login-name" '+
    'autocomplete="username" required maxlength="32"></label></p><p><label>密码 <input id="original-dawn-login-password" '+
    'type="password" autocomplete="current-password" required maxlength="256"></label></p>'+
    '<button id="original-dawn-login-submit" type="submit" disabled>登录</button></form>'+
    '<p id="original-dawn-login-note" role="status">正在载入登录页。</p>'+
    '<noscript>启用 JavaScript 后才能登录。</noscript></main></body></html>';
  type NativeFinish=ReturnType<typeof chooseOriginalFormalDawnMobileService>['finishVacantOriginalNativeRooms'];
  const exact:{finish:NativeFinish|null}={finish:null};
  const prepared=prepareOwnedOriginalHttps(choice,accounts,Object.freeze({
    pagePaths:Object.freeze([nativeLoginDocument,playPath,browserAsset]),upgradePath:selected.socketPath,
  }),(controller)=>{
    const game=chooseOriginalFormalDawnMobileService(selected,originalFile,accounts,controller);
    exact.finish=game.finishVacantOriginalNativeRooms;
    function handlePage(req:IncomingMessage,res:ServerResponse):boolean{
      if(req.url!==nativeLoginDocument)return game.handlePage(req,res);
      if(res.req!==req||res.headersSent||res.destroyed||res.writableEnded)return true;
      const site=one(req,'sec-fetch-site');
      const allowed=req.method==='GET'&&(site==='same-origin'||site==='none')&&
        one(req,'sec-fetch-mode')==='navigate'&&one(req,'sec-fetch-dest')==='document'&&
        (req.headersDistinct.origin===undefined||one(req,'origin')===origin);
      res.writeHead(allowed?200:403,{'content-type':allowed?'text/html; charset=utf-8':'text/plain; charset=utf-8',
        'cache-control':'private, no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff',
        'cross-origin-resource-policy':'same-origin',
        'content-security-policy':"default-src 'none'; script-src 'self'; connect-src 'self'; "+
          "form-action 'none'; base-uri 'none'; frame-ancestors 'none'"});
      res.end(allowed?loginHtml:'请从选定的同源登录页进入。');return true;
    }
    return Object.freeze({
      handlePage,handleUpgrade:game.handleUpgrade,
      advanceNativeFrame(){
        if(!game.advanceNativeFrame())return false;
        game.reviewNativePeersAndSweep();return true;
      },
      stop:game.stop,provePhysicalDrain:game.provePhysicalDrain,
    });
  });
  return Object.freeze({...prepared,
    // Separate explicit trusted operator call. No HTTP, client, timer, or
    // automatic configuration calls native close. A socket drain alone is
    // never native room close, raw SQLite close or durable cold restart.
    finishVacantOriginalNativeRooms():ReturnType<NativeFinish>{
      const state=prepared.drainStatus(),run=exact.finish;
      if(state==='not-started'||state==='pending')return Object.freeze({status:'pending' as const});
      if(state!=='physical-only'||!run)return Object.freeze({status:'unknown' as const});
      return run();
    },
  });
}
