import './note-overlays.css';
import { containDialogTab } from './dialog-focus';
import { loadPuter, type Puter } from './puter';

const APP = 'app-8c6d7fc1-3451-45c0-ad35-09ca972a6dba';
const route = new URLSearchParams(location.search);
const t = (zh: string, en: string) => (route.get('lang') || navigator.language).startsWith('zh') ? zh : en;
const ticket = /^#([a-f0-9-]{36})(?:!([a-f0-9]{64}))?$/.exec(location.hash);
const bridge = window as unknown as {NoteDigest?: {postMessage(s:string):void}, __slBridge?: {postMessage(s:string):void}, chrome?: {webview?: {postMessage(s:string):void}}};
const port = route.get('host') === 'browser' && window === window.top && ticket
  ? bridge.NoteDigest ?? bridge.__slBridge ?? bridge.chrome?.webview : undefined;
const dialog = document.querySelector<HTMLDialogElement>('dialog')!;
const title = document.querySelector<HTMLElement>('#account-title')!;
const status = document.querySelector<HTMLElement>('#status')!;
const cancel = document.querySelector<HTMLButtonElement>('#cancel')!;
const connect = document.querySelector<HTMLButtonElement>('#connect')!;
const mobile = !!bridge.NoteDigest || /Android/.test(navigator.userAgent);
if(mobile) document.documentElement.dataset.noteLayout='mobile';
if(route.get('theme')==='light'||route.get('theme')==='dark') document.documentElement.dataset.theme=route.get('theme')!;
document.documentElement.lang=t('zh-CN','en');
title.textContent=t('Puter 笔记账号','Puter note account');
cancel.textContent=t('取消','Cancel');
const inline = !!bridge.NoteDigest && route.get('surface')==='inline';
if(inline) document.body.style.background='transparent';
containDialogTab(dialog);
dialog.showModal();

let stopped=false,presented=false,busy=false,reset=false;
function stop(notify:boolean){
  if(stopped)return;
  stopped=true;connect.hidden=true;connect.disabled=true;
  if(notify && port && ticket) port.postMessage('note-cancel:'+ticket[1]);
}
cancel.onclick=()=>stop(true);
dialog.oncancel=e=>{e.preventDefault();stop(true)};
dialog.onclick=e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)stop(true)}};
window.addEventListener('pagehide',()=>stop(false));
window.addEventListener('sl-puter-disconnected',()=>stop(true));

async function hash(uuid:string){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode([APP,uuid,'notes/'].join('\n')));
  return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
}
function showAction(text:string,action:string){
  if(stopped)return;
  status.textContent=text;
  connect.textContent=action;
  connect.hidden=false;
  connect.disabled=false;
  if(inline && !presented && ticket && port){
    presented=true;
    port.postMessage('note-consent-ready:'+ticket[1]);
  }
}
const authorize=t('授权','Authorize'), retry=t('重试','Retry'), switchAccount=t('切换账号','Switch account');
async function check(gesture:boolean) {
  if(busy||stopped||!port||!ticket)return;
  busy=true;connect.hidden=true;connect.disabled=true;
  if(document.activeElement===connect)title.focus({preventScroll:true});
  status.textContent=t('正在检查笔记访问权限…','Checking note access…');
  try{
    const sdk:Puter=await loadPuter();
    if(stopped)return;
    // Some SDK sessions expose the app identity only after sign-in. Never accept
    // an incomplete or mismatched identity in the final result.
    if(sdk.appID && sdk.appID!==APP)throw Error('identity');
    if(reset && gesture){
      await sdk.auth.signOut();
      if(stopped)return;
      if(sdk.auth.isSignedIn())throw Error('identity');
      reset=false;
    }
    if(!sdk.auth.isSignedIn()){
      if(!gesture){showAction(t('请授权极轻笔记访问 Puter 账号。','Authorize the note app with your Puter account.'),authorize);return}
      status.textContent=t('正在等待 Puter 授权…','Waiting for Puter authorization…');
      await sdk.auth.signIn();
      if(stopped)return;
    }
    const user=await sdk.auth.getUser() as {uuid?:string;username?:string};
    if(stopped)return;
    if(!user.uuid || sdk.appID!==APP || !sdk.auth.isSignedIn())throw Error('identity');
    const owner=await hash(user.uuid);
    if(stopped)return;
    if(ticket[2] && owner!==ticket[2]){
      if(gesture){await sdk.auth.signOut();if(stopped)return}
      reset=sdk.auth.isSignedIn();
      showAction(t('请连接原来的笔记账号。不会切换现有同步目标。','Connect the original note account. The sync target will not change.'),switchAccount);
      return;
    }
    const label=user.username?.trim();
    if(!label||label.length>128||/[\u0000-\u001f\u007f]/.test(label))throw Error('identity');
    if(!sdk.auth.isSignedIn())throw Error('identity');
    stopped=true;
    port.postMessage('note-account:'+ticket[1]+':'+owner+':'+encodeURIComponent(label));
    status.textContent=t('已提交授权结果，请以同步设置为准。','Authorization submitted. See sync settings for the result.');
  }catch(e){
    if(stopped)return;
    const code=typeof e==='string'?e:(e as {error?:string;code?:string;message?:string})?.error??(e as {code?:string})?.code??(e as Error)?.message;
    if(['token_invalid','invalid_token','token_expired','unauthorized'].includes(code??'')){
      reset=true;
      showAction(t('笔记授权已过期，请重新授权。','Note access expired. Authorize again.'),authorize);
    }else if(code==='auth_window_closed'){
      showAction(t('已取消登录。','Sign-in cancelled.'),authorize);
    }else showAction(t('连接失败，请检查网络和账号后重试。','Could not connect. Check your network and account.'),retry);
  }finally{busy=false}
}
connect.onclick=()=>void check(true);
if(port)void check(false);
else status.textContent=t('请从浏览器的同步设置打开此页。','Open this page from the browser sync settings.');
