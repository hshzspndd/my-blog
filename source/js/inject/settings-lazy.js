/* 设置面板懒加载 bootstrap。
 * 首屏偏好由 beauty-boot.js 提前写到 <html>/style；这里只在第一次打开设置面板时，
 * 按依赖顺序加载 WinBox、外观字体、外观背景和 settings.js 本体。 */
(function () {
  'use strict';

  var SCRIPTS = [
    '/js/winbox.bundle.min.js',
    '/js/modules/appearance-fonts.js?v=20261010-preview1',
    '/js/modules/appearance-backgrounds.js?v=20261210-bg1',
    '/js/modules/settings.js?v=20261210-lazy1'
  ];

  var loaded = false;
  var loading = null;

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

  function loadAll() {
    if (loaded) return Promise.resolve();
    if (loading) return loading;
    loading = SCRIPTS.reduce(function (p, src) {
      return p.then(function () { return loadScript(src); });
    }, Promise.resolve()).then(function () {
      loaded = true;
      loading = null;
    }).catch(function (err) {
      loading = null;
      throw err;
    });
    return loading;
  }

  function deferredGlobal(name) {
    window[name] = function () {
      var args = Array.prototype.slice.call(arguments);
      loadAll().then(function () {
        if (typeof window[name] === 'function') window[name].apply(window, args);
      }).catch(function (err) {
        if (window.console && console.error) console.error('[settings-lazy]', err);
      });
    };
  }

  window.__loadSettingsPanel = loadAll;
  deferredGlobal('toggleWinbox');
  deferredGlobal('toggleRightside');
  deferredGlobal('setColor');

  // 首屏仍需恢复的少量运行态：FPS 采样与雪花画布显隐。其余偏好已由 beauty-boot.js 提前写入。
  try {
    var fpsOn = localStorage.getItem('fpson') !== '0';
    if (fpsOn && typeof window.startFps === 'function') window.startFps();
    if (!fpsOn && typeof window.stopFps === 'function') window.stopFps();

    var snow = localStorage.getItem('snow');
    var snowCanvas = document.getElementById('snow');
    if (snowCanvas) snowCanvas.style.display = snow === 'block' ? 'block' : 'none';

    var universe = localStorage.getItem('universe');
    var universeCanvas = document.getElementById('universe');
    if (universeCanvas) universeCanvas.style.display = universe === 'none' ? 'none' : 'block';
  } catch (e) {
    if (window.console && console.error) console.error('[settings-lazy]', e);
  }
})();
