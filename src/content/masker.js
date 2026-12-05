/*
 * DOM を走査してマスクを当てる層。
 *
 * 方針:
 *  - 通常のテキストは █ に置換する。照合はテキストノード単位ではなく「ブロック要素の中の、
 *    インライン要素だけでつながったテキストの並び（run）」単位で行う。
 *      <p>担当: <mark>山田</mark>太郎</p> / <span>山田</span><span>太郎</span> /
 *      React の {last}{first}（隣接する別テキストノード）/ トークンごとに追記されるストリーミング表示
 *    はいずれも1つのテキストノードに収まっていないため、ノード単位では永久に見つからない。
 *    run を連結して照合し、ヒットした範囲を各ノードに振り分けて塗る。
 *  - 入力欄（input / textarea / contenteditable / designMode の文書）は値を書き換えない。
 *    書き換えるとユーザーが打った内容が実際に壊れ、そのままフォーム送信される。代わりにぼかす。
 *  - style は inline の !important で当てる。拡張の CSS はページ側の author スタイルに
 *    負けることがあるが、inline !important なら負けない。
 *  - 書き換えた箇所は元の値を覚えておき、設定の変更（無効化・ルールの削除）で元に戻せるようにする。
 */
(function () {
  'use strict';

  var NS = (globalThis.__streamMask || (globalThis.__streamMask = {}));

  // 中身を描画しない・テキストとして扱わない要素
  var SKIP_TAGS = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1, IFRAME: 1, OBJECT: 1 };

  // 前後のテキストと同じ行に続けて描画されるもの。これ以外の要素は run の区切りになる。
  // SVG の要素は tagName が小文字のまま来る。
  var INLINE_TAGS = {
    A: 1, ABBR: 1, B: 1, BDI: 1, BDO: 1, BIG: 1, CITE: 1, CODE: 1, DATA: 1, DEL: 1, DFN: 1, EM: 1,
    FONT: 1, I: 1, INS: 1, KBD: 1, LABEL: 1, MARK: 1, NOBR: 1, Q: 1, RUBY: 1, RB: 1, S: 1, SAMP: 1,
    SMALL: 1, SPAN: 1, STRIKE: 1, STRONG: 1, SUB: 1, SUP: 1, TIME: 1, TT: 1, U: 1, VAR: 1, WBR: 1,
    tspan: 1, a: 1, textPath: 1
  };

  // ルビ（ふりがな）は本文と別の並びとして扱う。<ruby>山<rt>やま</rt>田<rt>だ</rt></ruby> の
  // 本文「山田」を途切れさせず、読みは読みで別に照合する。
  var SIDE_TAGS = { RT: 1, RP: 1 };

  var TEXT_ATTRS = ['title', 'alt', 'placeholder', 'aria-label', 'aria-placeholder', 'data-original-title'];
  var BLUR_FLAG = 'data-stream-mask-blur';
  var HREF_FLAG = 'data-stream-mask-href';
  var EDITABLE_SELECTOR = 'textarea,[contenteditable]:not([contenteditable="false"])';

  // 「入力欄をすべてぼかす」でも対象にしない input（中身が個人情報になりえないもの）
  var NO_BLUR_TYPES = {
    checkbox: 1, radio: 1, button: 1, submit: 1, reset: 1, range: 1, color: 1, file: 1, image: 1, hidden: 1
  };

  var HAS_WEAKREF = typeof WeakRef === 'function';

  var matcher = null;
  var settings = null;

  /*
   * 書き換えの記録。
   *   kind: 'text' | 'attr' | 'href' | 'blur'
   *   orig / written: 書き換え前後の値（blur 以外）
   *   count: この記録が表す「マスクした箇所」の数
   * 件数表示は「今この瞬間、画面上に残っている箇所」を数える。再描画で消えたノードは数えない。
   */
  var records = [];
  var pruneAt = 4096;
  var textRecs = new WeakMap();
  var attrRecs = new WeakMap();
  var blurRecs = new WeakMap();

  // 入力欄は毎フレーム見に行くので、値が変わっていないものは正規表現にかけない
  var checked = new WeakMap();
  // 見つけた入力欄。毎フレームこの集合だけを見る（shadow root の中も含む）
  var editables = new Set();
  var knownShadowRoots = new WeakSet();

  function ref(node) {
    return HAS_WEAKREF ? new WeakRef(node) : { deref: function () { return node; } };
  }

  function configure(nextMatcher, nextSettings) {
    matcher = nextMatcher;
    settings = nextSettings;
    // ルールが変わったら、前回の判定は当てにならない
    checked = new WeakMap();
  }

  function active() {
    return !!(matcher && settings);
  }

  function hasRules() {
    return !!(matcher && !matcher.isEmpty);
  }

  // ───────────────────────── 記録と復元 ─────────────────────────

  function isOurs(rec, node) {
    switch (rec.kind) {
      case 'text':
        return node.nodeValue === rec.written;
      case 'attr':
        return node.getAttribute(rec.name) === rec.written;
      case 'href':
        return node.getAttribute('href') === rec.written && node.hasAttribute(HREF_FLAG);
      case 'blur':
        return node.hasAttribute(BLUR_FLAG);
    }
    return false;
  }

  function pushRecord(rec) {
    records.push(rec);
    if (records.length > pruneAt) {
      records = records.filter(function (r) {
        if (r.dead) return false;
        var node = r.ref.deref();
        return !!node && isOurs(r, node);
      });
      pruneAt = Math.max(4096, records.length * 2);
    }
  }

  function recordText(node, before, after, count) {
    var rec = textRecs.get(node);
    if (rec && !rec.dead && before === rec.written) {
      // マスク済みのノードにさらにマスクを重ねた（後から別の一致が加わった）
      rec.written = after;
      rec.count += count;
      return;
    }
    if (rec) rec.dead = true;
    rec = { kind: 'text', ref: ref(node), orig: before, written: after, count: count };
    textRecs.set(node, rec);
    pushRecord(rec);
  }

  function recordAttr(el, kind, name, before, after, count) {
    var map = attrRecs.get(el);
    if (!map) {
      map = {};
      attrRecs.set(el, map);
    }
    var key = kind + ':' + name;
    var rec = map[key];
    if (rec && !rec.dead && before === rec.written) {
      rec.written = after;
      rec.count += count;
      return;
    }
    if (rec) rec.dead = true;
    rec = { kind: kind, ref: ref(el), name: name, orig: before, written: after, count: count };
    map[key] = rec;
    pushRecord(rec);
  }

  /** 書き換えたものをすべて元に戻す。設定変更で「今の設定で当て直す」ときの前段。 */
  function restoreAll() {
    var list = records;
    records = [];
    pruneAt = 4096;
    for (var i = 0; i < list.length; i++) {
      var rec = list[i];
      if (rec.dead) continue;
      var node = rec.ref.deref();
      if (!node || !isOurs(rec, node)) continue;
      try {
        if (rec.kind === 'text') node.nodeValue = rec.orig;
        else if (rec.kind === 'attr') node.setAttribute(rec.name, rec.orig);
        else if (rec.kind === 'href') {
          node.setAttribute('href', rec.orig);
          node.removeAttribute(HREF_FLAG);
        } else if (rec.kind === 'blur') clearBlurStyle(node);
      } catch (e) {
        /* 戻せないものは諦める */
      }
    }
    textRecs = new WeakMap();
    attrRecs = new WeakMap();
    blurRecs = new WeakMap();
    checked = new WeakMap();
  }

  /** 今画面に残っているマスク箇所の数。 */
  function getCount() {
    var n = 0;
    for (var i = 0; i < records.length; i++) {
      var rec = records[i];
      if (rec.dead) continue;
      var node = rec.ref.deref();
      if (!node || !node.isConnected || !isOurs(rec, node)) continue;
      n += rec.count;
    }
    return n;
  }

  // ───────────────────────── 入力欄 ─────────────────────────

  function isEditableEl(el) {
    var tag = el.tagName;
    if (tag === 'TEXTAREA' || tag === 'INPUT') return true;
    if (!el.hasAttributes || !el.hasAttributes()) return false;
    var ce = el.getAttribute('contenteditable');
    return ce !== null && ce !== undefined && ce !== 'false';
  }

  /** node を含む入力欄（いちばん外側）を返す。入力欄の中でなければ null。 */
  function editableHostOf(node) {
    var el = node && node.nodeType === 1 ? node : node && node.parentNode;
    if (!el || el.nodeType !== 1) return null;
    var doc = el.ownerDocument;
    if (doc && doc.designMode === 'on') return doc.body || doc.documentElement;
    var host = el.closest(EDITABLE_SELECTOR);
    if (!host) return null;
    // 入れ子の contenteditable は外側のものにまとめる
    var up = host.parentElement && host.parentElement.closest(EDITABLE_SELECTOR);
    while (up) {
      host = up;
      up = host.parentElement && host.parentElement.closest(EDITABLE_SELECTOR);
    }
    return host;
  }

  function blurAllApplies(el) {
    if (!settings || !settings.blurAllInputs) return false;
    if (el.tagName === 'INPUT') return !NO_BLUR_TYPES[(el.type || 'text').toLowerCase()];
    return true;
  }

  function applyBlurStyle(el) {
    el.style.setProperty('filter', 'blur(6px)', 'important');
    el.style.setProperty('color', 'transparent', 'important');
    el.style.setProperty('text-shadow', '0 0 10px rgba(0,0,0,0.95)', 'important');
  }

  function clearBlurStyle(el) {
    el.removeAttribute(BLUR_FLAG);
    el.style.removeProperty('filter');
    el.style.removeProperty('color');
    el.style.removeProperty('text-shadow');
  }

  function setBlur(el, on) {
    var has = el.hasAttribute(BLUR_FLAG);
    if (on) {
      // ページ側が style を書き換えて外した場合も当て直す
      if (has && el.style.getPropertyValue('filter')) return 0;
      applyBlurStyle(el);
      if (!has) {
        el.setAttribute(BLUR_FLAG, '1');
        var old = blurRecs.get(el);
        if (old) old.dead = true;
        var rec = { kind: 'blur', ref: ref(el), count: 1 };
        blurRecs.set(el, rec);
        pushRecord(rec);
        return 1;
      }
      return 0;
    }
    if (!has) return 0;
    clearBlurStyle(el);
    var r = blurRecs.get(el);
    if (r) r.dead = true;
    return 0;
  }

  function registerEditable(el) {
    editables.add(el);
  }

  function handleEditable(el) {
    if (!active()) return 0;
    // password は元からブラウザが伏せている。hidden はそもそも表示されない
    if (el.tagName === 'INPUT' && (el.type === 'password' || el.type === 'hidden')) return 0;
    var v = 'value' in el && typeof el.value === 'string' && el.tagName !== 'BODY' ? el.value : el.textContent;
    var c = checked.get(el);
    var hit;
    if (c && c.v === v) {
      hit = c.hit;
    } else {
      hit = !!(v && hasRules() && matcher.test(v));
      checked.set(el, { v: v, hit: hit });
    }
    return setBlur(el, hit || blurAllApplies(el));
  }

  var sweepCount = 0;

  /**
   * 見つけてある入力欄をまとめて見直す。JS から value を入れられた場合はここで拾う
   * （value への代入は MutationObserver に記録を残さず、イベントも起きない）。
   */
  function sweepEditables() {
    if (!active()) return 0;
    var n = 0;
    var prune = ++sweepCount % 120 === 0;
    editables.forEach(function (el) {
      if (!el.isConnected) {
        // 外された入力欄は、また挿入されれば MutationObserver 経由で登録し直される
        if (prune) editables.delete(el);
        return;
      }
      n += handleEditable(el);
    });
    var doc = document;
    if (doc.designMode === 'on' && doc.body) n += handleEditable(doc.body);
    return n;
  }

  // ───────────────────────── テキスト ─────────────────────────

  function isSpace(s) {
    return /^\s*$/.test(s);
  }

  /** 1つのテキストノードにマスク区間を当てて書き込む。 */
  function writeSegments(node, before, segs, count) {
    var out = '';
    var pos = 0;
    for (var q = 0; q < segs.length; q++) {
      var sg = segs[q];
      var piece = before.slice(sg.a, sg.b);
      out += before.slice(pos, sg.a);
      // 複数ノードにまたがるマッチの、空白だけの断片はそのまま残す（情報を持たないため）
      out += sg.multi && isSpace(piece) ? piece : NS.matcher.maskFor(piece, sg.multi ? 1 : 2);
      pos = sg.b;
    }
    out += before.slice(pos);
    if (out === before) return false;
    node.nodeValue = out;
    recordText(node, before, out, count);
    maskRubyReading(node);
    return true;
  }

  /**
   * ルビの本文を塗ったら、その読み（<rt>）も塗る。
   * 読みは登録文字列と一致しないことが多く（「山田太郎」に対する「やまだたろう」）、
   * 本文だけ隠しても名前の読みがそのまま見えてしまうため。
   */
  function maskRubyReading(node) {
    var el = node.parentNode;
    while (el && el.nodeType === 1 && el.tagName !== 'RUBY') {
      if (!INLINE_TAGS[el.tagName] || el.tagName === 'RT') return;
      el = el.parentNode;
    }
    if (!el || el.nodeType !== 1) return;
    var rts = el.getElementsByTagName('rt');
    for (var i = 0; i < rts.length; i++) {
      var walker = document.createTreeWalker(rts[i], 4);
      var t;
      while ((t = walker.nextNode())) {
        var v = t.nodeValue;
        if (!v || isSpace(v) || /^█+$/.test(v)) continue;
        var masked = NS.matcher.maskFor(v, 1);
        t.nodeValue = masked;
        recordText(t, v, masked, 0);
      }
    }
  }

  /**
   * run（つながって描画されるテキストノードの並び）を照合してマスクする。
   * nodes[0..len) を対象にする（配列は呼び出し側で使い回すため、長さを別に受け取る）。
   *
   * ページを開くたびに JIT が温まっていない状態で数万回呼ばれるので、
   * 1ノードだけの run（大半がこれ）ではオブジェクトを1つも作らないようにしてある。
   */
  function processRun(nodes, len) {
    if (!len) return 0;
    var i;

    if (len === 1) {
      var only = nodes[0];
      var v = only.nodeValue;
      if (v.length < 2) return 0;
      var ms1 = matcher.findMatches(v);
      if (!ms1.length) return 0;
      var segs1 = [];
      for (var k1 = 0; k1 < ms1.length; k1++) segs1.push({ a: ms1[k1].start, b: ms1[k1].end, multi: false });
      return writeSegments(only, v, segs1, ms1.length) ? 1 : 0;
    }

    var values = new Array(len);
    for (i = 0; i < len; i++) values[i] = nodes[i].nodeValue;

    var text = '';
    var offsets = new Array(len);
    for (i = 0; i < len; i++) {
      offsets[i] = text.length;
      text += values[i];
    }

    var n = 0;
    var ms = text.length >= 2 ? matcher.findMatches(text) : [];
    if (ms.length) {
      // ノードごとの塗る区間を集める
      var segs = new Array(len);
      var starts = new Array(len);
      var j = 0;
      for (var k = 0; k < ms.length; k++) {
        var m = ms[k];
        while (j < len && offsets[j] + values[j].length <= m.start) j++;
        if (j >= len) break;
        var multi = m.end > offsets[j] + values[j].length;
        starts[j] = (starts[j] || 0) + 1;
        for (var p = j; p < len && offsets[p] < m.end; p++) {
          var a = Math.max(m.start, offsets[p]) - offsets[p];
          var b = Math.min(m.end, offsets[p] + values[p].length) - offsets[p];
          if (b <= a) continue;
          (segs[p] || (segs[p] = [])).push({ a: a, b: b, multi: multi });
        }
      }
      var carry = 0;
      for (i = 0; i < len; i++) {
        carry += starts[i] || 0;
        if (!segs[i]) continue;
        // 件数はマッチの始まりのノードに付ける（まだ書いていなければ次に書くノードへ繰り越す）
        if (writeSegments(nodes[i], values[i], segs[i], carry)) {
          carry = 0;
          n++;
        }
      }
    }
    return n;
  }

  function maskAttributes(el) {
    var n = 0;
    // 大半の要素は属性を1つも持たない。ここで抜けるだけで走査がかなり軽くなる
    if (!el.hasAttributes()) return 0;
    if (hasRules()) {
      for (var i = 0; i < TEXT_ATTRS.length; i++) {
        var name = TEXT_ATTRS[i];
        var v = el.getAttribute(name);
        if (!v) continue;
        var ms = matcher.findMatches(v);
        if (!ms.length) continue;
        var out = matcher.mask(v);
        if (out !== null) {
          el.setAttribute(name, out);
          recordAttr(el, 'attr', name, v, out, ms.length);
          n++;
        }
      }
      if (settings && settings.neutralizeLinks && (el.tagName === 'A' || el.tagName === 'AREA')) {
        var href = el.getAttribute('href');
        if (href && href !== '#' && matcher.test(safeDecode(href))) {
          el.setAttribute(HREF_FLAG, '1');
          el.setAttribute('href', '#');
          recordAttr(el, 'href', 'href', href, '#', 1);
          n++;
        }
      }
    }
    return n;
  }

  function safeDecode(s) {
    try {
      return decodeURIComponent(s);
    } catch (e) {
      return s;
    }
  }

  function registerShadowRoot(shadow) {
    if (knownShadowRoots.has(shadow)) return false;
    knownShadowRoots.add(shadow);
    if (typeof NS.onShadowRoot === 'function') NS.onShadowRoot(shadow);
    return true;
  }

  function resetShadowRoots() {
    knownShadowRoots = new WeakSet();
  }

  /**
   * 要素そのものに対する処理（属性・入力欄・shadow root）。
   * 戻り値: 'skip'（中に入らない）/ 'inline'（run を途切れさせずに中へ入る）/
   *         'side'（run を途切れさせず、別の並びとして扱う）/ 'block'（run を区切り、別の並びとして扱う）
   */
  function visitElement(el, queue) {
    var tag = el.tagName;
    if (SKIP_TAGS[tag]) return 'skip';
    maskAttributes(el);
    if (el.shadowRoot) {
      registerShadowRoot(el.shadowRoot);
      if (queue) queue.push(el.shadowRoot);
    }
    if (isEditableEl(el)) {
      registerEditable(el);
      handleEditable(el);
      return 'skip';
    }
    if (INLINE_TAGS[tag]) return 'inline';
    if (SIDE_TAGS[tag]) return 'side';
    if (tag === 'TITLE' && settings && settings.maskTitle === false) return 'skip';
    return 'block';
  }

  /**
   * block 直下のインライン内容を run に分けて照合する。
   * queue を渡すと、途中で見つけた別のブロック（子ブロック・shadow root）をそこへ積む。
   * queue が null なら子ブロックには触れない（変化のあったブロックだけの再照合用）。
   */
  // run を集める配列は使い回す（ブロックごとに作ると、数万ブロックのページで GC が効いてくる）
  var runBuf = [];

  function scanBlock(block, queue) {
    var n = 0;
    var run = runBuf;
    var len = 0;
    var node = block.firstChild;
    while (node) {
      var descend = false;
      var t = node.nodeType;
      if (t === 3) {
        run[len++] = node;
      } else if (t === 1) {
        var tag = node.tagName;
        if (queue) {
          var kind = visitElement(node, queue);
          if (kind === 'inline') descend = true;
          else if (kind === 'side') queue.push(node);
          else {
            if (len) {
              n += processRun(run, len);
              len = 0;
            }
            if (kind === 'block') queue.push(node);
          }
        } else if (INLINE_TAGS[tag] && !isEditableEl(node)) {
          maskAttributes(node);
          descend = true;
        } else if (!SIDE_TAGS[tag] && len) {
          n += processRun(run, len);
          len = 0;
        }
      }
      if (descend && node.firstChild) {
        node = node.firstChild;
        continue;
      }
      while (node !== block && !node.nextSibling) node = node.parentNode;
      if (node === block) break;
      node = node.nextSibling;
    }
    if (len) n += processRun(run, len);
    // 使い回す配列にノードへの参照を残さない
    for (var i = 0; i < len; i++) run[i] = null;
    return n;
  }

  /**
   * root 以下をすべて照合する。
   * elementsOnly のときはテキストに触れず、要素側（属性・入力欄・shadow root）だけを見直す。
   * テキストの変化は MutationObserver が漏れなく拾うので、読み込み完了時などの念のための
   * 再走査はこれで足りる（数万ノードのテキストを照合し直さずに済む）。
   */
  function fullScan(root, elementsOnly) {
    if (!root || !active()) return 0;
    var doc = root.nodeType === 9 ? root : root.ownerDocument;
    if (doc && doc.designMode === 'on') {
      if (doc.body) {
        registerEditable(doc.body);
        return handleEditable(doc.body);
      }
      return 0;
    }
    var n = 0;
    var queue = [];
    if (root.nodeType === 1) {
      var kind = visitElement(root, queue);
      if (kind === 'skip') return n;
    }
    if (root.nodeType === 3) {
      var b = findBlock(root);
      return b ? scanBlock(b, null) : 0;
    }
    queue.push(root);
    while (queue.length) {
      var cur = queue.pop();
      if (hasRules() && !elementsOnly) n += scanBlock(cur, queue);
      else n += scanElementsOnly(cur, queue, !!elementsOnly);
    }
    return n;
  }

  /**
   * 要素だけを見る走査。ルールがなく入力欄だけを見る場合（「入力欄をすべてぼかす」のみ有効）と、
   * 念のための再走査で使う。後者では、まだ知らない shadow root を見つけたらその中はテキストまで照合する。
   */
  function scanElementsOnly(block, queue, recheck) {
    var n = 0;
    var node = block.firstChild;
    while (node) {
      var descend = false;
      if (node.nodeType === 1) {
        var sr = recheck ? node.shadowRoot : null;
        if (sr && !knownShadowRoots.has(sr)) {
          registerShadowRoot(sr);
          n += fullScan(sr, false);
        }
        var kind = visitElement(node, queue);
        if (kind === 'inline') descend = true;
        else if (kind === 'side' || kind === 'block') queue.push(node);
      }
      if (descend && node.firstChild) {
        node = node.firstChild;
        continue;
      }
      while (node !== block && !node.nextSibling) node = node.parentNode;
      if (node === block) break;
      node = node.nextSibling;
    }
    return n;
  }

  /** node を含む run の持ち主のブロックを返す。照合しない場所（script の中など）なら null。 */
  function findBlock(node) {
    var el = node.nodeType === 1 || node.nodeType === 9 || node.nodeType === 11 ? node : node.parentNode;
    while (el) {
      var t = el.nodeType;
      if (t === 9 || t === 11) return el;
      if (t !== 1) return null;
      var tag = el.tagName;
      if (SKIP_TAGS[tag]) return null;
      if (tag === 'TITLE' && settings && settings.maskTitle === false) return null;
      if (!INLINE_TAGS[tag]) return el;
      el = el.parentNode;
    }
    return null;
  }

  // ───────────────────────── 変化の処理 ─────────────────────────

  function processMutations(list) {
    if (!active()) return 0;
    var n = 0;
    var dirty = new Set();
    var hosts = new Set();

    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      var target = r.target;
      if (r.type === 'characterData') {
        var h = editableHostOf(target);
        if (h) hosts.add(h);
        else {
          var b = findBlock(target);
          if (b) dirty.add(b);
        }
      } else if (r.type === 'attributes') {
        if (target.nodeType !== 1) continue;
        var an = r.attributeName;
        // 後から attachShadow された root は、shadow-hook.js が立てるこの印でしか気づけない
        if (an === 'data-stream-mask-shadow' && target.shadowRoot) {
          if (registerShadowRoot(target.shadowRoot)) n += fullScan(target.shadowRoot, false);
        } else if (an === 'contenteditable') {
          if (isEditableEl(target)) {
            registerEditable(target);
            n += handleEditable(target);
          } else {
            editables.delete(target);
            setBlur(target, false);
            n += fullScan(target, false);
          }
        } else if (hasRules()) {
          // 入力欄の中身（エディタの本文）の属性は触らない。入力欄そのものの placeholder などは対象
          var eh = editableHostOf(target);
          if (!eh || eh === target) n += maskAttributes(target);
        }
      } else {
        var host = editableHostOf(target);
        if (host) {
          hosts.add(host);
          continue;
        }
        var needBlock = r.removedNodes.length > 0;
        var added = r.addedNodes;
        for (var j = 0; j < added.length; j++) {
          var node = added[j];
          if (node.nodeType === 3) needBlock = true;
          else if (node.nodeType === 1) {
            if (!node.isConnected) continue;
            n += fullScan(node, false);
            if (INLINE_TAGS[node.tagName]) needBlock = true;
          }
        }
        if (needBlock && hasRules()) {
          var blk = findBlock(target);
          if (blk) dirty.add(blk);
        }
      }
    }

    if (hasRules()) {
      dirty.forEach(function (blk) {
        if (blk.nodeType === 1 && !blk.isConnected) return;
        n += scanBlock(blk, null);
      });
    }
    hosts.forEach(function (h) {
      registerEditable(h);
      n += handleEditable(h);
    });
    return n;
  }

  NS.masker = {
    configure: configure,
    fullScan: fullScan,
    scanRoot: function (root) {
      return fullScan(root, false);
    },
    sweepEditables: sweepEditables,
    processMutations: processMutations,
    handleEditable: handleEditable,
    isEditable: isEditableEl,
    restoreAll: restoreAll,
    resetShadowRoots: resetShadowRoots,
    TEXT_ATTRS: TEXT_ATTRS,
    getCount: getCount
  };
})();
