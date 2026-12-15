/**
 * name-badge.js — 女人宝「欣赏帅哥」页卡片人物名称角标模块。
 *
 * 对应男人宝 exp-naming.js 的名字随图显示能力，但简化：
 *   - 去掉已结束的 A/B 实验分桶与 page_view/impression/click/view 埋点（那是男人宝实验遗留）。
 *   - 只保留核心：从图片 prompt_dna.subject 解析「名字（出处）」→ 卡片左上角常驻角标。
 *
 * 数据源：handsome_images.prompt_dna JSON 的 subject 字段，
 *   格式「裴楷（西晋·… 长相描述）reinterpret，非真人仿冒」。
 * 实事求是：解析不出规范人物名的图（描述性 subject / prompt_dna={} / 老图 NULL）不显示角标。
 *
 * 容错：本模块任何失败都不影响画廊正常使用（接入点有 window.WnbNameBadge 守卫）。
 */
(function (root) {
  'use strict';

  // 「裴楷（西晋·…）reinterpret，非真人仿冒」→ { name:'裴楷', source:'西晋·…' }
  // 名称段不允许含空白/逗号/括号，避免把描述性 subject 误判为人物名。
  var SUBJECT_RE = /^([^\s（(,，]+)（([^）)]+)）/;

  function parseSubject(subject) {
    if (typeof subject !== 'string') return null;
    var m = subject.match(SUBJECT_RE);
    if (!m) return null;
    var name = m[1].trim();
    var source = (m[2] || '').trim();
    if (!name) return null;
    return { name: name, source: source };
  }

  // 角标出处截断：「西晋·名士」→「西晋」；最长 8 字（兼容拉丁名）。
  function shortSource(source) {
    if (!source) return '';
    var head = String(source).split(/[·（(]/)[0].trim();
    return head.length > 8 ? head.slice(0, 8) + '…' : head;
  }

  /**
   * 给单个卡片加角标。
   * @param {HTMLElement} imageWrapper 卡片的 .image-wrapper（需 position:relative）
   * @param {string} subject prompt_dna.subject 原始字符串（可为 null）
   * @returns {boolean} 是否成功加上角标
   */
  function decorate(imageWrapper, subject) {
    try {
      if (!imageWrapper || imageWrapper.querySelector('.wnb-name-badge')) return false;
      var parsed = parseSubject(subject);
      if (!parsed) return false; // 无规范人物名 → 不显示（实事求是）

      var badge = document.createElement('div');
      badge.className = 'wnb-name-badge';
      var nameEl = document.createElement('span');
      nameEl.className = 'wnb-name-badge-name';
      nameEl.textContent = parsed.name;
      badge.appendChild(nameEl);
      if (parsed.source) {
        var srcEl = document.createElement('span');
        srcEl.className = 'wnb-name-badge-src';
        srcEl.textContent = shortSource(parsed.source);
        badge.appendChild(srcEl);
      }
      imageWrapper.appendChild(badge);
      return true;
    } catch (e) {
      return false;
    }
  }

  var api = {
    parseSubject: parseSubject,
    shortSource: shortSource,
    decorate: decorate
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api; // Node 单测用
  }
  root.WnbNameBadge = api;
})(typeof window !== 'undefined' ? window : globalThis);
