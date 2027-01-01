import type { Puter } from './puter';

// Each loaded page owns one session. Never let a retained vault follow the next login.
const epochKey = 'sl-puter-disconnect';
const tokenKey = 'puter.auth.token.v2';
const initial = () => {
  try { return localStorage.getItem(epochKey); } catch { return null; }
};
const epoch = initial();
let guarded: Puter | undefined;
let retired = false;

export function pageSession(sdk: Puter): Puter {
  if (guarded) return guarded;
  const ownToken = () => (sdk as Puter & {authToken?:string}).authToken;
  function release() {
    try {
      const saved = localStorage.getItem(tokenKey);
      // Never sign out a newer login from a suspended page.
      if (!saved || (ownToken() && saved === ownToken())) {
        void Promise.resolve(sdk.auth.signOut()).catch(()=>{});
      }
      for (const key of [tokenKey, 'puter.auth.token.origin.v2','puter.auth.token']) sessionStorage.removeItem(key);
    } catch { /* A retired page cannot call the SDK even if storage is unavailable. */ }
  }
  function check() {
    if (!retired && initial() !== epoch) {
      retired = true;
      release();
      window.dispatchEvent(new Event('sl-puter-disconnected'));
    }
    return !retired;
  }
  window.addEventListener('storage', event => { if(event.key === epochKey || event.key===null) check(); });
  window.addEventListener('pageshow',check);
  // Bind methods to the actual SDK instance. Guard captured methods as well as fresh lookups.
  function protect<T extends object>(target:T): T {
    return new Proxy(target, {get(obj,key) {
      const value = Reflect.get(obj,key,obj);
      if(typeof value!=='function')return value;
      return (...args:unknown[])=>{
        if(!check()){
          if(key==='isSignedIn')return false;
          throw Error('identity');
        }
        const result = Reflect.apply(value,obj,args);
        if (!result || typeof result.then !== 'function') return result;
        return Promise.resolve(result).then(reply=>{
          if (!check()) {
            if (key === 'signIn') release();
            throw Error('identity');
          }
          return reply;
        });
      };
    }});
  }
  const auth = protect(sdk.auth);
  const handles = new WeakMap<object,object>();
  guarded = new Proxy(sdk, {get(obj,key) {
    if(key==='auth')return auth;
    if (key === 'fs' || key === 'apps') {
      const target = obj[key];
      if (!target) return target;
      if (!handles.has(target)) handles.set(target, protect(target));
      return handles.get(target);
    }
    if(!check())throw Error('identity');
    return Reflect.get(obj,key,obj);
  }});
  check();
  return guarded;
}
