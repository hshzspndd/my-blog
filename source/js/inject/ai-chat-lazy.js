/* 博客 AI 助手懒加载 bootstrap。
 * 首屏只挂一个极轻量按钮；点击后才加载 /js/ai-chat.js 本体。
 * 配置仍由 scripts/ai-chat-inject.js 写入 window.AI_CHAT_CONFIG。 */
(function () {
  'use strict';

  var cfg = window.__AI_CHAT_LAZY__ || {};
  if (!cfg.app) return;

  var BTN_ID = 'ai-chat-btn';
  var STYLE_ID = 'ai-chat-lazy-style';
  var ready = false;
  var loading = null;

  var CSS = [
    '#' + BTN_ID + '{font-family:inherit;font-size:13px;font-weight:700;letter-spacing:.5px;position:relative;overflow:visible}',
    '#' + BTN_ID + ' svg{width:22px;height:22px;display:block;margin:0 auto;pointer-events:none}',
    '#' + BTN_ID + ':hover{background:var(--btn-hover-color)}',
    '#' + BTN_ID + '.ai-on{background:var(--btn-hover-color);color:var(--btn-color)}',
    '#' + BTN_ID + '.ai-on::after{content:"";position:absolute;right:-3px;top:-3px;width:8px;height:8px;border-radius:50%;background:var(--theme-color);box-shadow:0 0 0 2px var(--card-bg);animation:aiPulse 1.8s ease-in-out infinite}',
    '@keyframes aiPulse{0%,100%{opacity:.35;transform:scale(.85)}50%{opacity:1;transform:scale(1)}}'
  ].join('');

  function ensureStyle() {
    if (document.getElementById(STYLE_ID) || document.getElementById('ai-chat-style')) return;
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  function ensureButton() {
    if (ready || document.getElementById(BTN_ID)) return;
    ensureStyle();
    var host = document.querySelector('#rightside-config-show') || document.querySelector('#rightside');
    if (!host) return;
    var btn = document.createElement('button');
    btn.id = BTN_ID;
    btn.type = 'button';
    btn.textContent = 'AI';
    btn.title = 'AI 助手：总结本页 / 继续追问（再点一下收起）';
    btn.setAttribute('aria-label', 'AI 助手');
    var config = host.querySelector('#rightside_config');
    if (config && config.parentNode === host) host.insertBefore(btn, config.nextSibling);
    else host.insertBefore(btn, host.firstChild);
  }

  function watchRightside() {
    var host = document.querySelector('#rightside');
    if (!host || !window.MutationObserver || host.__aiLazyWatched) return;
    host.__aiLazyWatched = true;
    new MutationObserver(function () {
      if (!ready) ensureButton();
    }).observe(host, { childList: true, subtree: true });
  }

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.async = false;
      s.onload = function () { resolve(); };
      s.onerror = function () {
        if (s.parentNode) s.parentNode.removeChild(s);
        reject(new Error('Failed to load ' + src));
      };
      (document.body || document.head).appendChild(s);
    });
  }

  function boot() {
    if (ready) return Promise.resolve();
    if (loading) return loading;
    loading = loadScript(cfg.app).then(function () {
      ready = true;
      window.__AI_CHAT_READY__ = true;
      loading = null;
    }).catch(function (err) {
      loading = null;
      throw err;
    });
    return loading;
  }

  function onClick(e) {
    if (ready) return;
    var target = e.target;
    var btn = target && target.closest ? target.closest('#' + BTN_ID) : null;
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    btn.classList.add('ai-on');
    boot().then(function () {
      var fresh = document.getElementById(BTN_ID);
      if (fresh) fresh.click();
    }).catch(function () {
      window.__AI_CHAT_OPEN_ON_INIT__ = false;
      btn.classList.remove('ai-on');
      if (typeof window.fomalNotify === 'function') {
        window.fomalNotify({ title: 'AI 助手', message: '脚本加载失败，请稍后重试。', position: 'top-left', offset: 50, showClose: true, type: 'warning', duration: 3500 });
      }
    });
  }

  function init() {
    ensureButton();
    watchRightside();
    document.addEventListener('click', onClick, false);
    document.addEventListener('pjax:complete', function () {
      if (!ready) { ensureButton(); watchRightside(); }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, false);
  else init();
})();
