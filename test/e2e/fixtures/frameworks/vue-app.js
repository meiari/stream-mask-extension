/* Vue 3 のアプリ。サーバー（renderToString）とブラウザの両方で同じ定義を使う。 */
(function (root) {
  'use strict';
  var TOKENS = ['連絡先は', ' taro', '.yamada', '@exam', 'ple.com', ' です'];
  var def = {
    data: function () {
      return { who: 'yamada', count: 0, tokens: 0, email: '', items: [] };
    },
    computed: {
      last: function () { return this.who === 'yamada' ? '山田' : '佐藤'; },
      first: function () { return this.who === 'yamada' ? '太郎' : '花子'; },
      chat: function () { return TOKENS.slice(0, this.tokens).join(''); }
    },
    methods: {
      stream: function () {
        var self = this, i = 0;
        var iv = setInterval(function () { i++; self.tokens = i; if (i >= TOKENS.length) clearInterval(iv); }, 40);
      }
    },
    template:
      '<div id="app">' +
      '<p id="who">ログイン中: <span>{{ last }}</span><span>{{ first }}</span> さん</p>' +
      '<p id="title-attr" :title="\'担当 \' + last + first">ツールチップ付き</p>' +
      '<button id="toggle" @click="who = who === \'yamada\' ? \'sato\' : \'yamada\'">切り替え</button>' +
      '<button id="inc" @click="count++">カウント {{ count }}</button>' +
      '<button id="stream" @click="stream">ストリーム</button>' +
      '<p id="chat">{{ chat }}</p>' +
      '<button id="fill" @click="email = \'taro.yamada@example.com\'">入力</button>' +
      '<input id="email" v-model="email" style="width:300px">' +
      '<button id="add" @click="items.push(\'追加 \' + (items.length + 1) + \': 090-1234-5678\')">行を追加</button>' +
      '<ul id="list"><li v-for="(x, i) in items" :key="i">{{ x }}</li></ul>' +
      '</div>'
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = def;
  else root.VueAppDef = def;
})(this);
