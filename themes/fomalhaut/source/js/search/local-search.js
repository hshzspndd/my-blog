/* ============================================================================
 * themes/fomalhaut/source/js/search/local-search.js
 * 本地搜索：直接读取 Hexo 生成的 /search.xml，不依赖 Algolia / InstantSearch。
 * 面板 DOM 由 themes/fomalhaut/layout/includes/third-party/search/local-search.pug 提供。
 * ========================================================================== */
(function () {
  'use strict'

  var dbPromise = null
  var dialogOpen = false
  var debounceTimer = null

  function config() {
    return (typeof GLOBAL_CONFIG !== 'undefined' && GLOBAL_CONFIG.localSearch) || {}
  }

  function searchPath() {
    return config().path || '/search.xml'
  }

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
  }

  function escapeRegExp(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }

  function stripHtml(html) {
    var div = document.createElement('div')
    div.innerHTML = String(html || '')
    return (div.textContent || '').replace(/\s+/g, ' ').trim()
  }

  function highlight(text, query) {
    var safe = esc(text)
    if (!query) return safe
    var re = new RegExp('(' + escapeRegExp(query) + ')', 'ig')
    return safe.replace(re, '<span class="search-keyword">$1</span>')
  }

  function excerpt(plain, query) {
    if (!plain) return ''
    if (!query) return plain.length > 140 ? plain.slice(0, 140) + '...' : plain
    var idx = plain.toLowerCase().indexOf(query.toLowerCase())
    if (idx < 0) return plain.length > 140 ? plain.slice(0, 140) + '...' : plain
    var start = Math.max(0, idx - 30)
    var end = Math.min(plain.length, idx + 120)
    return (start > 0 ? '...' : '') + plain.slice(start, end) + (end < plain.length ? '...' : '')
  }

  function loadDatabase() {
    if (dbPromise) return dbPromise
    dbPromise = fetch(searchPath(), { credentials: 'same-origin' })
      .then(function (res) {
        if (!res.ok) throw new Error('search.xml HTTP ' + res.status)
        return res.text()
      })
      .then(function (text) {
        var doc = new DOMParser().parseFromString(text, 'text/xml')
        if (doc.querySelector('parsererror')) throw new Error('search.xml 解析失败')
        return Array.prototype.map.call(doc.querySelectorAll('entry'), function (entry) {
          var title = stripHtml(entry.querySelector('title') ? entry.querySelector('title').textContent : '')
          var urlNode = entry.querySelector('url')
          var linkNode = entry.querySelector('link')
          var url = urlNode && urlNode.textContent.trim()
            ? urlNode.textContent.trim()
            : (linkNode ? linkNode.getAttribute('href') : '')
          var contentNode = entry.querySelector('content')
          return {
            title: title,
            url: url,
            plain: stripHtml(contentNode ? contentNode.textContent : '')
          }
        })
      })
    return dbPromise
  }

  function renderResults(query) {
    var results = document.getElementById('local-search-results')
    if (!results) return
    var q = (query || '').trim()
    loadDatabase().then(function (items) {
      var matched = q
        ? items.filter(function (item) {
            return item.title.toLowerCase().indexOf(q.toLowerCase()) >= 0
              || item.plain.toLowerCase().indexOf(q.toLowerCase()) >= 0
          })
        : items

      var html = '<div class="search-result-list">'
      if (!matched.length) {
        var empty = config().languages && config().languages.hits_empty
          ? config().languages.hits_empty.replace(/\$\{query\}/g, esc(q))
          : '没有找到搜索结果：' + esc(q)
        html += '<div id="local-search-empty">' + empty + '</div>'
      } else {
        matched.forEach(function (item) {
          html += '<div class="local-search__hit-item">'
            + '<a href="' + esc(item.url) + '">' + highlight(item.title, q) + '</a>'
            + '<p class="search-result">' + highlight(excerpt(item.plain, q), q) + '</p>'
            + '</div>'
        })
      }
      html += '</div>'
      results.innerHTML = html
      var wrap = document.querySelector('#local-search .search-wrap')
      if (wrap) wrap.style.display = 'block'
      var loading = document.getElementById('loading-database')
      if (loading) loading.style.display = 'none'
    }).catch(function (err) {
      console.error('[local-search] 索引加载失败', err)
      results.innerHTML = '<div id="local-search-empty">搜索索引加载失败，请刷新后重试。</div>'
    })
  }

  function openSearch() {
    var mask = document.getElementById('search-mask')
    var dialog = document.querySelector('#local-search .search-dialog')
    if (!mask || !dialog) return
    document.body.style.width = '100%'
    document.body.style.overflow = 'hidden'
    if (typeof btf !== 'undefined' && btf.animateIn) {
      btf.animateIn(mask, 'to_show 0.5s')
      btf.animateIn(dialog, 'titleScale 0.5s')
    } else {
      mask.style.display = 'block'
      dialog.style.display = 'block'
    }
    dialogOpen = true
    var input = document.querySelector('#local-search input.local-search-box--input')
    if (input) {
      setTimeout(function () { input.focus() }, 100)
      renderResults(input.value || '')
    } else {
      renderResults('')
    }
  }

  function closeSearch() {
    var mask = document.getElementById('search-mask')
    var dialog = document.querySelector('#local-search .search-dialog')
    document.body.style.width = ''
    document.body.style.overflow = ''
    if (typeof btf !== 'undefined' && btf.animateOut) {
      if (dialog) btf.animateOut(dialog, 'search_close .5s')
      if (mask) btf.animateOut(mask, 'to_hide 0.5s')
    } else {
      if (dialog) dialog.style.display = ''
      if (mask) mask.style.display = ''
    }
    dialogOpen = false
  }

  function bindEvents() {
    document.addEventListener('click', function (event) {
      var button = event.target.closest && event.target.closest('#search-button')
      if (button) {
        event.preventDefault()
        event.stopPropagation()
        openSearch()
        return
      }
      if (!dialogOpen) return
      var closeTarget = event.target.closest && event.target.closest('.search-close-button')
      if (closeTarget || event.target.id === 'search-mask') {
        event.preventDefault()
        event.stopPropagation()
        closeSearch()
      }
    }, true)

    document.addEventListener('keydown', function (event) {
      if (dialogOpen && event.code === 'Escape') closeSearch()
    })

    document.addEventListener('input', function (event) {
      var input = event.target
      if (!input || !input.classList || !input.classList.contains('local-search-box--input')) return
      clearTimeout(debounceTimer)
      debounceTimer = setTimeout(function () { renderResults(input.value || '') }, 150)
    }, true)
  }

  function init() {
    if (document.getElementById('local-search')) bindEvents()
  }

  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    setTimeout(init, 0)
  } else {
    window.addEventListener('DOMContentLoaded', init)
  }
})()
