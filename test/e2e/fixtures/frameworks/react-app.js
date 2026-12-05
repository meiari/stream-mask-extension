/* React 18 のアプリ。サーバー（renderToString）とブラウザの両方で同じものを描く。 */
(function (root) {
  'use strict';
  var React = typeof require === 'function' && typeof module !== 'undefined' ? require('react') : root.React;
  var h = React.createElement;
  var TOKENS = ['連絡先は', ' taro', '.yamada', '@exam', 'ple.com', ' です'];

  function App(props) {
    var s = React.useState(props.initialName || 'yamada');
    var who = s[0], setWho = s[1];
    var c = React.useState(0);
    var count = c[0], setCount = c[1];
    var t = React.useState(0);
    var tokens = t[0], setTokens = t[1];
    var v = React.useState('');
    var email = v[0], setEmail = v[1];
    var l = React.useState([]);
    var items = l[0], setItems = l[1];

    var last = who === 'yamada' ? '山田' : '佐藤';
    var first = who === 'yamada' ? '太郎' : '花子';

    return h('div', { id: 'app' },
      // {last}{first} は隣り合う別々のテキストノードになる
      h('p', { id: 'who' }, 'ログイン中: ', last, first, ' さん'),
      h('p', { id: 'title-attr', title: '担当 ' + last + first }, 'ツールチップ付き'),
      h('button', { id: 'toggle', onClick: function () { setWho(who === 'yamada' ? 'sato' : 'yamada'); } }, '切り替え'),
      h('button', { id: 'inc', onClick: function () { setCount(count + 1); } }, 'カウント ' + count),
      h('button', { id: 'stream', onClick: function () {
        var i = 0;
        var iv = setInterval(function () { i++; setTokens(i); if (i >= TOKENS.length) clearInterval(iv); }, 40);
      } }, 'ストリーム'),
      // 1つの文字列として毎回描き直す（同じテキストノードの nodeValue が伸びていく）
      h('p', { id: 'chat' }, TOKENS.slice(0, tokens).join('')),
      h('button', { id: 'fill', onClick: function () { setEmail('taro.yamada@example.com'); } }, '入力'),
      h('input', { id: 'email', value: email, onChange: function (e) { setEmail(e.target.value); }, style: { width: 300 } }),
      h('button', { id: 'add', onClick: function () { setItems(items.concat(['追加 ' + (items.length + 1) + ': 090-1234-5678'])); } }, '行を追加'),
      h('ul', { id: 'list' }, items.map(function (x, i) { return h('li', { key: i }, x); }))
    );
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = App;
  else root.ReactApp = App;
})(this);
