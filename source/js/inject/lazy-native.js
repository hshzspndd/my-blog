/* 图片兜底：主题注入的 vanilla-lazyload 那份 script 落在 .js-pjax 容器里不会执行，
   页面里所有 img 就永远停在 1×1 的 base64 占位图（data-lazy-src 里有真地址）。
   这里直接把 data-lazy-src 写回 src，再用浏览器原生 loading="lazy" 控制下载时机，
   不引入任何外部库，也不会和主题将来修好后的懒加载打架（谁先跑谁生效，都是同一个地址）。
   回滚：从 _config.fomalhaut.yml 删掉这一个 <script> 标签即可。 */
(function () {
  function swap(scope) {
    var list = (scope || document).querySelectorAll('img[data-lazy-src]');
    for (var i = 0; i < list.length; i++) {
      var img = list[i];
      var src = img.getAttribute('data-lazy-src');
      if (!src) continue;
      var srcset = img.getAttribute('data-lazy-srcset');
      if (srcset) img.setAttribute('srcset', srcset);
      if (!img.getAttribute('loading')) img.setAttribute('loading', 'lazy');
      img.setAttribute('src', src);
      img.removeAttribute('data-lazy-src');
      img.classList.add('lazyloaded');
    }
    var bg = (scope || document).querySelectorAll('[data-lazy-background]');
    for (var j = 0; j < bg.length; j++) {
      var url = bg[j].getAttribute('data-lazy-background');
      if (url) bg[j].style.backgroundImage = 'url("' + url + '")';
    }
  }

  function boot() {
    swap(document);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  // pjax 换页后新内容里的图片同样需要补
  ['pjax:complete', 'pjax:success'].forEach(function (evt) {
    document.addEventListener(evt, boot);
  });
  // 兜底：脚本晚于 DOMContentLoaded 执行的情况（例如被 pjax 二次注入）
  setTimeout(boot, 1500);
})();