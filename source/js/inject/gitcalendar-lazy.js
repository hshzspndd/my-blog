/* GitCalendar 懒加载 bootstrap。
 * 插件在所有页面都注入本脚本；真正的 /js/gitcalendar.js 只在统计页调用
 * GitCalendarInit 时才加载。pjax 回到统计页时，插件内联脚本会再次调用全局入口。 */
(function () {
  'use strict';

  var REAL_SRC = '/js/gitcalendar.js';
  var loaded = false;
  var loading = null;

  function loadReal() {
    if (loaded) return Promise.resolve();
    if (loading) return loading;
    loading = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = REAL_SRC;
      s.async = false;
      s.onload = function () { loaded = true; loading = null; resolve(); };
      s.onerror = function () {
        if (s.parentNode) s.parentNode.removeChild(s);
        loading = null;
        reject(new Error('Failed to load ' + REAL_SRC));
      };
      (document.body || document.head).appendChild(s);
    });
    return loading;
  }

  window.GitCalendarInit = function () {
    var args = Array.prototype.slice.call(arguments);
    loadReal().then(function () {
      if (typeof window.GitCalendarInit === 'function') {
        window.GitCalendarInit.apply(window, args);
      }
    }).catch(function (err) {
      if (window.console && console.error) console.error('[gitcalendar-lazy]', err);
    });
  };
})();
