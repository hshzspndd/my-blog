/* 音乐播放器按需加载。
 * 只有页面存在 .aplayer 时才加载 APlayer 与本地 Meting 初始化器；
 * pjax 进入音乐页时重新调用 loadMeting 扫描新插入的播放器节点。 */
(function () {
  'use strict';

  var ASSETS = {
    css: '/libs/aplayer/APlayer.min.css',
    aplayer: '/libs/aplayer/APlayer.min.js',
    meting: '/libs/meting.js?v=20261210-lazy1'
  };

  var loaded = false;
  var loading = null;
  var cssAdded = false;

  function addCss() {
    if (cssAdded) return;
    cssAdded = true;
    var link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = ASSETS.css;
    document.head.appendChild(link);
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

  function loadAssets() {
    if (loaded) return Promise.resolve();
    if (loading) return loading;
    loading = Promise.resolve().then(addCss).then(function () {
      return loadScript(ASSETS.aplayer);
    }).then(function () {
      return loadScript(ASSETS.meting);
    }).then(function () {
      loaded = true;
      loading = null;
    }).catch(function (err) {
      loading = null;
      throw err;
    });
    return loading;
  }

  function init() {
    if (!document.querySelector('.aplayer')) return;
    loadAssets().then(function () {
      if (typeof window.loadMeting === 'function') window.loadMeting();
    }).catch(function (err) {
      if (window.console && console.error) console.error('[music-lazy]', err);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, false);
  } else {
    init();
  }

  document.addEventListener('pjax:complete', init, false);
})();
