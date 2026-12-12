/* ============================================================================
 * modules/nav.js —— 导航栏 / 首屏欢迎语 / 随便逛逛 / 分享按钮
 * ----------------------------------------------------------------------------
 * 本文件由 source/js/fomal.js 拆出（2026-10-03 屎山重构）。
 * 【重要】这里故意不套 IIFE：主题 pug 模板里有大量内联 onclick="xxx()"，
 *        以及别的脚本会直接调全局函数，所以本文件里的声明必须留在全局作用域。
 * ----------------------------------------------------------------------------
 * 包含的模块（括号内为拆分前在 fomal.js 里的行号）：
 *   · 导航栏显示标题（37-66）—— 滚动到正文后，顶栏中间淡入文章标题（原来只有站点名）
 *   · 欢迎信息（70-165）—— 归属地、时间问候与随机祝福语；window.onload 触发
 *   · 随便逛逛（504-525）—— 右下角"随便逛逛"按钮，随机跳一篇文章
 *   · 分享按钮（1237-1267）—— 文章页分享：复制链接 / 调起系统分享面板
 * ----------------------------------------------------------------------------
 * 和「顶栏 + 首屏 + 分享」有关的交互都在这。
 * 加载方式：_config.fomalhaut.yml 的 inject.bottom 列表里以 <script defer> 引用。
 * ----------------------------------------------------------------------------
 * 【本文件目录】共 8 个顶层声明（行号可能随后续编辑漂移，找不到就 Ctrl+F 搜函数名）
 *     37  tonav()
 *     55  scrollToTop()
 *     98  showWelcomeLoading()
 *    107  showWelcome()
 *    168  randomPost()
 *    191  share_()
 *    215  share()
 * ========================================================================== */

/* ------------------------------ 导航栏显示标题 ------------------------------ */
/* 原 fomal.js 37-66 行，原样搬运，未改逻辑 */
/* 导航栏显示标题 start */

document.addEventListener('pjax:complete', tonav);
document.addEventListener('DOMContentLoaded', tonav);
//响应pjax
function tonav() {
  // Replace only this module's listener; keep other scroll handlers intact.
  var $window = $(window);
  $window.off('scroll.fomalNavTitle');
  var nameContainer = document.getElementById("name-container");
  var menusItems = document.getElementsByClassName("menus_items")[1];
  var pageName = document.getElementById("page-name");
  if (!nameContainer || !menusItems || !pageName) return;

  nameContainer.setAttribute("style", "display:none");
  var position = $window.scrollTop();
  $window.on('scroll.fomalNavTitle', function () {
    var scroll = $window.scrollTop();
    if (scroll > position) {
      nameContainer.setAttribute("style", "");
      menusItems.setAttribute("style", "display:none!important");
    } else {
      menusItems.setAttribute("style", "");
      nameContainer.setAttribute("style", "display:none");
    }
    position = scroll;
  });
  //修复没有弄右键菜单的童鞋无法回顶部的问题
  pageName.innerText = document.title.split(" | Demo")[0];
}

function scrollToTop() {
  document.getElementsByClassName("menus_items")[1].setAttribute("style", "");
  document.getElementById("name-container").setAttribute("style", "display:none");
  btf.scrollToDest(0, 500);
}

/* 导航栏显示标题 end */

/* ------------------------------ 欢迎信息 ------------------------------ */
/* 原 fomal.js 70-165 行，原样搬运，未改逻辑 */
/* 欢迎信息 start */
// 侧栏欢迎信息只保留归属地、时间问候和随机祝福语；坐标仅留给日夜模式/日历卡估算日出日落，不展示 IP 与距离。
var ipLoacation = null;
const WELCOME_CACHE_KEY = 'blog-welcome-geo-v3';
const WELCOME_CACHE_TTL = 12 * 60 * 60 * 1000;
const WELCOME_BLESSINGS = [
  '愿你今天吃好喝好，烦恼绕道走 🍜',
  '好运正在派送，请保持心情签收 ✨',
  '慢慢来比较快，愿所求皆如愿 🌱',
  '今天也要精神抖擞，代码不报错 🚀',
  '保持热爱，奔赴下一场山海 🏔️',
  '摸鱼可以，别摸掉自己的目标 🐟',
  '祝你今天的运气像缓存命中一样快 ⚡',
  '星光不问赶路人，愿你少走弯路 🌌'
];
const TENCENT_MAP_KEY = 'PP4BZ-2P6K7-BX6XT-PLQ4O-ZCBX6-7ZBFP';

function readWelcomeCache() {
  try {
    const cached = JSON.parse(localStorage.getItem(WELCOME_CACHE_KEY) || 'null');
    if (cached && cached.data && Date.now() - cached.t < WELCOME_CACHE_TTL) return cached.data;
  } catch (err) { }
  return null;
}

function saveWelcomeCache(data) {
  try {
    localStorage.setItem(WELCOME_CACHE_KEY, JSON.stringify({ t: Date.now(), data: data }));
  } catch (err) { }
}

function normalizeWelcomeGeo(ad, loc) {
  const lat = Number(loc && loc.lat);
  const lng = Number(loc && loc.lng);
  if (!isFinite(lat) || !isFinite(lng)) return null;
  return {
    result: {
      location: { lat: lat, lng: lng },
      ad_info: {
        nation: String((ad && ad.nation) || ''),
        province: String((ad && ad.province) || ''),
        city: String((ad && ad.city) || ''),
        district: String((ad && ad.district) || '')
      }
    }
  };
}

function normalizeTencentGeo(res) {
  return normalizeWelcomeGeo(res && res.result && res.result.ad_info, res && res.result && res.result.location);
}

function normalizeIp125(res) {
  return normalizeWelcomeGeo({
    nation: res && res.country,
    province: res && res.regionName,
    city: res && res.city,
    district: res && res.district
  }, res && { lat: res.lat, lng: res.lon });
}

function randomWelcomeBlessing() {
  return WELCOME_BLESSINGS[Math.floor(Math.random() * WELCOME_BLESSINGS.length)];
}

function useWelcomeGeo(data, fromCache) {
  ipLoacation = data;
  if (!fromCache) saveWelcomeCache(data);
  showWelcome();
}

function loadPublicGeoFallback() {
  fetch('https://api.ip125.com/myip?lang=zh-CN', { cache: 'no-store', headers: { Accept: 'application/json' } })
    .then(function (res) { if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); })
    .then(function (data) {
      const normalized = normalizeIp125(data);
      if (normalized) useWelcomeGeo(normalized, false);
      else showWelcomeFallback();
    })
    .catch(function () { showWelcomeFallback(); });
}

try {
  localStorage.removeItem('blog-welcome-geo');
  localStorage.removeItem('blog-welcome-geo-v2');
} catch (err) { }

const cachedWelcomeGeo = readWelcomeCache();
if (cachedWelcomeGeo) {
  ipLoacation = cachedWelcomeGeo;
} else if (TENCENT_MAP_KEY && !TENCENT_MAP_KEY.startsWith('YOUR_')) {
  $.ajax({
    type: 'get',
    url: 'https://apis.map.qq.com/ws/location/v1/ip',
    data: { key: TENCENT_MAP_KEY, output: 'jsonp' },
    dataType: 'jsonp',
    success: function (res) {
      const normalized = res && res.status === 0 ? normalizeTencentGeo(res) : null;
      if (normalized) useWelcomeGeo(normalized, false);
      else loadPublicGeoFallback();
    },
    error: loadPublicGeoFallback
  });
} else {
  loadPublicGeoFallback();
}
//还没拿到位置数据时先占个位：避免侧栏留一个空的蓝色盒子，也避免控制台报错
function showWelcomeLoading() {
  try {
    let el = document.getElementById("welcome-info");
    if (el && !el.innerHTML.trim()) el.innerHTML = '<b><center>欢迎信息正在加载中...</center></b>';
  } catch (err) {
    // console.log("Pjax无法获取#welcome-info元素🙄🙄🙄")
  }
}

function showWelcomeFallback() {
  let hour = new Date().getHours();
  let timeChange;
  if (hour >= 5 && hour < 11) timeChange = '上午好';
  else if (hour >= 11 && hour < 13) timeChange = '中午好';
  else if (hour >= 13 && hour < 18) timeChange = '下午好';
  else if (hour >= 18 && hour < 24) timeChange = '晚上好';
  else timeChange = '夜深了';
  try {
    let el = document.getElementById('welcome-info');
    if (el) el.innerHTML = `<b><center>${timeChange}，欢迎来到我的小站 🐟</center></b>`;
  } catch (err) {
    // console.log("Pjax无法获取#welcome-info元素🙄🙄🙄")
  }
}

function showWelcome() {

  //定位不可用时，给静态时间问候
  if (!ipLoacation || !ipLoacation.result || !ipLoacation.result.location) {
    showWelcomeFallback();
    return;
  }

  let ad = ipLoacation.result.ad_info;
  let pos = ad.nation === "中国" ? [ad.province, ad.city, ad.district].filter(Boolean).join(" ") : ad.nation;

  //根据本地时间切换问候语
  let timeChange;
  let date = new Date();
  let hour = date.getHours();
  if (hour >= 5 && hour < 11) timeChange = "<span>上午好</span>";
  else if (hour >= 11 && hour < 13) timeChange = "<span>中午好</span>";
  else if (hour >= 13 && hour < 18) timeChange = "<span>下午好</span>";
  else if (hour >= 18 && hour < 24) timeChange = "<span>晚上好</span>";
  else timeChange = "<span>夜深了</span>";
  let clock = String(hour).padStart(2, "0") + ":" + String(date.getMinutes()).padStart(2, "0");
  let blessing = randomWelcomeBlessing();

  try {
    document.getElementById("welcome-info").innerHTML =
      `<b><center>🎉 欢迎信息 🎉</center>来自 <span style="color:var(--blue-custom)">${pos}</span> 的访客，${timeChange}，现在是 <span style="color:var(--blue-custom)">${clock}</span>，<span style="color:var(--blue-custom)">${blessing}</span></b>`;
  } catch (err) {
    // console.log("Pjax无法获取#welcome-info元素🙄🙄🙄")
  }
}
window.onload = showWelcome;
// 如果使用了pjax在加上下面这行代码
document.addEventListener('pjax:complete', showWelcome);
//Pjax 换页后新插入的 #welcome-info 是空的，先放加载提示（有数据时会被 showWelcome 覆盖）
document.addEventListener('pjax:complete', showWelcomeLoading);

//fomal.js 是 defer 加载的，执行时 DOM 已解析，先立刻占位
showWelcomeLoading();
//接口 10 秒还没回来就给出失败提示，免得「欢迎信息正在加载中...」一直挂着
setTimeout(function () {
  try {
    let el = document.getElementById("welcome-info");
    if (el && el.innerHTML.indexOf("正在加载中") > -1) {
      el.innerHTML = '<b><center>欢迎信息加载失败，请刷新重试🥺</center></b>';
    }
  } catch (err) { }
}, 10000);

/* 欢迎信息 end */

/* ------------------------------ 随便逛逛 ------------------------------ */
/* 原 fomal.js 504-525 行，原样搬运，未改逻辑 */
/* 随便逛逛 start */
// 随便逛逛
// sitemap 里的 <loc> 是绝对地址（域名由 _config.yml 的 url 决定），
// 直接跳转会导致本地预览 / 镜像域名下跳到生产站，所以统一转成同源相对路径。
function randomPost() {
  fetch('/baidusitemap.xml').then(res => res.text()).then(str => (new window.DOMParser()).parseFromString(str, "text/xml")).then(data => {
    const ls = [...data.querySelectorAll('url loc')].map(el => {
      try {
        const u = new URL(el.textContent.trim(), location.origin);
        return u.pathname + u.search + u.hash;
      } catch (e) { return null }
    }).filter(Boolean);
    if (!ls.length) return;
    // 发现有时会和当前页面重复，加一个判断
    let url = ls[Math.floor(Math.random() * ls.length)];
    for (let i = 0; i < 20 && url === decodeURI(location.pathname); i++) {
      url = ls[Math.floor(Math.random() * ls.length)];
    }
    location.href = url;
  })
}
/* 随便逛逛 end */

/* ------------------------------ 分享按钮 ------------------------------ */
/* 原 fomal.js 1237-1267 行，原样搬运，未改逻辑 */
/* 分享按钮 start */
// 分享本页
function share_() {
  let url = window.location.origin + window.location.pathname
  try {
    // 截取标题
    var title = document.title;
    var subTitle = title.endsWith("| Demo") ? title.substring(0, title.length - 7) : title;
    navigator.clipboard.writeText('Demo的站内分享\n标题：' + subTitle + '\n链接：' + url + '\n欢迎来访！🍭🍭🍭');
    fomalNotify({
          title: "成功复制分享信息🎉",
          message: "您现在可以通过粘贴直接跟小伙伴分享了！",
          position: 'top-left',
          offset: 50,
          showClose: true,
          type: "success",
          duration: 5000
        })
  } catch (err) {
    console.error('复制失败！', err);
  }
  // new ClipboardJS(".share", { text: function () { return '标题：' + document.title + '\n链接：' + url } });
  // btf.snackbarShow("本页链接已复制到剪切板，快去分享吧~")
}

// 防抖
function share() {
  debounce(share_, 300);
}

/* 分享按钮 end */
