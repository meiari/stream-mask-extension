'use strict';

(function () {
  var NS = globalThis.__streamMask;
  var storage = NS.storage;
  var patternsApi = NS.patterns;

  var settings = null;
  var statusTimer = null;

  var TOGGLES = ['enabled', 'blackout', 'blurAllInputs', 'maskTitle', 'neutralizeLinks'];

  function $(id) {
    return document.getElementById(id);
  }

  function status(msg) {
    var el = $('status');
    el.textContent = msg;
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(function () {
      el.textContent = '';
    }, 2500);
  }

  /**
   * 変更は必ず「最新の設定を読んで、その上に当てる」形で保存する。
   * 開いた時点の設定を丸ごと書き戻すと、ポップアップなど別の画面での変更を消してしまう。
   */
  function change(fn) {
    return storage.update(fn).then(function (latest) {
      settings = latest;
      status('保存しました');
      return latest;
    });
  }

  function findRule(s, id) {
    for (var i = 0; i < s.rules.length; i++) if (s.rules[i].id === id) return s.rules[i];
    return null;
  }

  function renderToggles() {
    TOGGLES.forEach(function (key) {
      var el = $(key);
      el.checked = !!settings[key];
      el.onchange = function () {
        var v = el.checked;
        change(function (s) {
          s[key] = v;
        });
      };
    });
  }

  function renderPatterns() {
    var host = $('patterns');
    host.textContent = '';
    patternsApi.BUILTIN_PATTERNS.forEach(function (p) {
      var label = document.createElement('label');
      label.className = 'row';
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = settings.patterns[p.id] !== undefined ? !!settings.patterns[p.id] : !!p.defaultOn;
      cb.onchange = function () {
        var v = cb.checked;
        change(function (s) {
          s.patterns[p.id] = v;
        });
      };
      var span = document.createElement('span');
      var b = document.createElement('b');
      b.textContent = p.label;
      span.appendChild(b);
      if (p.note) {
        var small = document.createElement('small');
        small.textContent = p.note;
        span.appendChild(small);
      }
      label.appendChild(cb);
      label.appendChild(span);
      host.appendChild(label);
    });
  }

  function textCell(rule, field, placeholder) {
    var td = document.createElement('td');
    var input = document.createElement('input');
    input.type = 'text';
    input.placeholder = placeholder || '';
    input.value = field === 'domains' ? (rule.domains || []).join(', ') : rule[field];
    input.onchange = function () {
      var raw = input.value;
      if (field === 'text' && !raw.trim()) {
        // 空にすると保存時に項目ごと捨てられてしまう。消したいなら削除ボタンを使ってもらう
        input.value = rule.text;
        status('文字列を空にはできません。消す場合は「削除」を押してください');
        return;
      }
      change(function (s) {
        var r = findRule(s, rule.id);
        if (!r) return false;
        if (field === 'domains') {
          r.domains = raw
            .split(',')
            .map(function (x) {
              return x.trim();
            })
            .filter(Boolean);
        } else {
          r[field] = raw.trim();
        }
      });
    };
    td.appendChild(input);
    return td;
  }

  function checkCell(rule, field) {
    var td = document.createElement('td');
    td.className = 'center';
    var cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = field === 'enabled' ? rule.enabled !== false : !!rule[field];
    cb.onchange = function () {
      var v = cb.checked;
      change(function (s) {
        var r = findRule(s, rule.id);
        if (!r) return false;
        r[field] = v;
      });
    };
    td.appendChild(cb);
    return td;
  }

  function renderRules() {
    var tbody = document.querySelector('#rules tbody');
    tbody.textContent = '';
    $('rules-empty').hidden = settings.rules.length > 0;
    $('rules').hidden = settings.rules.length === 0;

    settings.rules.forEach(function (rule) {
      var tr = document.createElement('tr');
      tr.appendChild(checkCell(rule, 'enabled'));
      tr.appendChild(textCell(rule, 'text', '隠したい文字列'));
      tr.appendChild(textCell(rule, 'domains', '全サイト'));
      tr.appendChild(checkCell(rule, 'caseSensitive'));
      tr.appendChild(checkCell(rule, 'wholeWord'));

      var del = document.createElement('td');
      del.className = 'center';
      var btn = document.createElement('button');
      btn.textContent = '削除';
      btn.onclick = function () {
        change(function (s) {
          s.rules = s.rules.filter(function (r) {
            return r.id !== rule.id;
          });
        }).then(renderRules);
      };
      del.appendChild(btn);
      tr.appendChild(del);
      tbody.appendChild(tr);
    });
  }

  function renderDisabledSites() {
    var ul = $('disabled-sites');
    ul.textContent = '';
    $('disabled-empty').hidden = settings.disabledSites.length > 0;
    settings.disabledSites.forEach(function (host) {
      var li = document.createElement('li');
      li.textContent = host;
      var btn = document.createElement('button');
      btn.textContent = '解除';
      btn.onclick = function () {
        change(function (s) {
          s.disabledSites = s.disabledSites.filter(function (h) {
            return h !== host;
          });
        }).then(renderDisabledSites);
      };
      li.appendChild(btn);
      ul.appendChild(li);
    });
  }

  function renderAll() {
    renderToggles();
    renderPatterns();
    renderRules();
    renderDisabledSites();
  }

  function addRule(e) {
    e.preventDefault();
    var text = $('new-text').value.trim();
    if (!text) return;
    var domains = $('new-domains')
      .value.split(',')
      .map(function (s) {
        return s.trim();
      })
      .filter(Boolean);
    $('new-text').value = '';
    $('new-domains').value = '';
    change(function (s) {
      s.rules.push({
        id: storage.newId(),
        text: text,
        domains: domains,
        caseSensitive: false,
        wholeWord: false,
        enabled: true
      });
    }).then(renderRules);
  }

  function exportSettings() {
    var blob = new Blob([JSON.stringify(settings, null, 2)], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'stream-mask-settings.json';
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(a.href);
    }, 1000);
  }

  function importSettings(file) {
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var imported = storage.normalize(JSON.parse(String(reader.result)));
        if (!window.confirm('現在の設定（登録文字列 ' + settings.rules.length + ' 件）を、ファイルの内容（' +
            imported.rules.length + ' 件）で置き換えます。よろしいですか？')) {
          return;
        }
        storage.set(imported).then(function () {
          settings = imported;
          status('読み込みました');
          renderAll();
        });
      } catch (err) {
        status('読み込めませんでした: ' + err.message);
      }
    };
    reader.readAsText(file);
  }

  storage.get().then(function (loaded) {
    settings = loaded;
    renderAll();
    if (location.hash === '#welcome') {
      var card = $('disclaimer');
      card.classList.add('flash');
      card.scrollIntoView({ block: 'start' });
    }
  });

  // ポップアップなど別の画面での変更を反映する。
  // 入力中の欄があるときは作り直すと入力が消えるので、フォーカスが外れてから反映する
  var pendingRender = false;
  storage.onChange(function (latest) {
    settings = latest;
    var active = document.activeElement;
    if (active && active.tagName === 'INPUT' && active.type === 'text') {
      if (!pendingRender) {
        pendingRender = true;
        active.addEventListener('blur', function () {
          pendingRender = false;
          renderAll();
        }, { once: true });
      }
      return;
    }
    renderAll();
  });

  $('add-form').addEventListener('submit', addRule);
  $('export').addEventListener('click', exportSettings);
  $('import-btn').addEventListener('click', function () {
    $('import').click();
  });
  $('import').addEventListener('change', function (e) {
    if (e.target.files && e.target.files[0]) importSettings(e.target.files[0]);
    e.target.value = '';
  });
})();
