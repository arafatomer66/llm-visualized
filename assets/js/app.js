/* ==========================================================================
   Inside the Machine — how an LLM reads your prompt
   Plain JS. No dependencies, no build step.

   Animation engine  : Web Animations API + CSS transitions
   Scroll engine     : IntersectionObserver
   ========================================================================== */
(function () {
  'use strict';

  /* ======================================================================
     0 · utilities
     ====================================================================== */

  var REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var EASE   = 'cubic-bezier(.22, 1, .36, 1)';
  var EASE_IO = 'cubic-bezier(.65, 0, .35, 1)';
  var SPRING = 'cubic-bezier(.34, 1.56, .64, 1)';

  var $  = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  /** Tiny hyperscript. h('div.cls', {attrs}, child, child...) */
  function h(spec, props) {
    var parts  = spec.split('.');
    var tag    = parts.shift() || 'div';
    var el     = document.createElementNS(
      /^(svg|path|circle|line|g|rect|text|defs|linearGradient|stop|polyline)$/.test(tag)
        ? 'http://www.w3.org/2000/svg' : 'http://www.w3.org/1999/xhtml', tag);
    if (parts.length) el.setAttribute('class', parts.join(' '));

    if (props) {
      Object.keys(props).forEach(function (k) {
        var v = props[k];
        if (v == null || v === false) return;
        if (k === 'text') el.textContent = v;
        else if (k === 'html') el.innerHTML = v;
        else if (k === 'style') el.setAttribute('style', v);
        else el.setAttribute(k, v);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c == null) continue;
      if (Array.isArray(c)) c.forEach(function (n) { if (n) el.appendChild(n); });
      else if (typeof c === 'string') el.appendChild(document.createTextNode(c));
      else el.appendChild(c);
    }
    return el;
  }

  var clamp = function (v, a, b) { return Math.min(b, Math.max(a, v)); };

  /** Deterministic PRNG so the visuals look identical on every replay. */
  function seeded(seed) {
    var s = seed >>> 0 || 1;
    return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  }

  /**
   * A cancellable timeline: schedules callbacks and WAAPI animations, and can
   * tear everything down so a step can be replayed cleanly.
   */
  function Timeline() {
    var timers = [], anims = [], rafs = [];
    return {
      at: function (t, fn) {
        timers.push(setTimeout(fn, REDUCED ? 0 : t));
        return this;
      },
      /** el.animate() with sane defaults + reduced-motion collapse. */
      anim: function (el, frames, o) {
        o = o || {};
        var a = el.animate(frames, {
          duration: REDUCED ? 1 : (o.duration == null ? 600 : o.duration),
          delay:    REDUCED ? 0 : (o.delay || 0),
          easing:   o.easing || EASE,
          fill:     o.fill || 'both',
          iterations: o.iterations || 1,
          direction:  o.direction || 'normal'
        });
        anims.push(a);
        return a;
      },
      raf: function (fn) {
        var id = requestAnimationFrame(fn);
        rafs.push(id);
        return id;
      },
      clear: function () {
        timers.forEach(clearTimeout);  timers.length = 0;
        rafs.forEach(cancelAnimationFrame); rafs.length = 0;
        anims.forEach(function (a) { try { a.cancel(); } catch (e) {} });
        anims.length = 0;
      }
    };
  }

  /** Animated number counter. */
  function countUp(tl, el, from, to, dur, fmt) {
    fmt = fmt || function (v) { return Math.round(v); };
    if (REDUCED) { el.textContent = fmt(to); return; }
    var t0 = null;
    var tick = function (ts) {
      if (t0 === null) t0 = ts;
      var p = clamp((ts - t0) / dur, 0, 1);
      var e = 1 - Math.pow(1 - p, 3);
      el.textContent = fmt(from + (to - from) * e);
      if (p < 1) tl.raf(tick);
    };
    tl.raf(tick);
  }

  /* ======================================================================
     1 · the running example
     ====================================================================== */

  var TOKENS = [
    { t: 'ShareDeal',  id: 30514, sp: 0 },
    { t: 'is',         id: 374,   sp: 1 },
    { t: 'Bangladesh', id: 26547, sp: 1 },
    { t: "'s",         id: 596,   sp: 0 },
    { t: 'first',      id: 1176,  sp: 1 }
  ];

  var SENTENCE = "ShareDeal is Bangladesh's first";

  /** Multi-head attention: 4 heads, each hunting a different relationship. */
  var HEADS = [
    { name: 'h1 · subject',    color: 'var(--c1)', raw: '#22d3ee',
      links: [[0, 2, 0.92], [0, 4, 0.48], [1, 0, 0.34]] },
    { name: 'h2 · possessive', color: 'var(--c2)', raw: '#a78bfa',
      links: [[3, 2, 0.95], [3, 4, 0.66], [2, 3, 0.42]] },
    { name: 'h3 · copula',     color: 'var(--c3)', raw: '#f472b6',
      links: [[1, 0, 0.80], [1, 4, 0.44], [4, 1, 0.30]] },
    { name: 'h4 · ordinal',    color: 'var(--c4)', raw: '#fbbf24',
      links: [[4, 2, 0.72], [4, 0, 0.40], [4, 3, 0.55]] }
  ];

  var SHORT = ['ShareD', 'is', 'Bangl', "'s", 'first'];

  var VOCAB = [
    { t: 'group-buying', p: 62,   c: '#34d399' },
    { t: 'e-commerce',   p: 15,   c: '#22d3ee' },
    { t: 'startup',      p: 8,    c: '#a78bfa' },
    { t: 'marketplace',  p: 6,    c: '#f472b6' },
    { t: 'delivery',     p: 4,    c: '#fbbf24' },
    { t: 'social',       p: 3,    c: '#8d93ad' }
  ];
  var TAIL = { t: 'bank', p: 0.01, c: '#5b6178' };

  var VOCAB2 = [
    { t: 'platform',   p: 71, c: '#34d399' },
    { t: 'marketplace', p: 12, c: '#22d3ee' },
    { t: 'app',        p: 7,  c: '#a78bfa' },
    { t: 'service',    p: 5,  c: '#f472b6' }
  ];

  var PIPE_NAMES = ['tokenize', 'embed', '+ position', 'attention', 'feed-fwd', '× 96', 'linear', 'softmax'];

  /* ======================================================================
     2 · shared visual atoms
     ====================================================================== */

  /** A monospace token chip. */
  function chip(i, tok, opts) {
    opts = opts || {};
    var el = h('span.tok', { 'data-c': i % 5, 'data-i': i, 'data-sp': tok.sp || 0 });
    el.appendChild(document.createTextNode(tok.t));
    if (opts.id) el.appendChild(h('span.tok__id', { text: '#' + tok.id }));
    return el;
  }

  function tokenRow(opts) {
    opts = opts || {};
    var row = h('div.tokrow');
    var chips = (opts.tokens || TOKENS).map(function (tk, i) {
      var c = chip(i, tk, opts);
      row.appendChild(c);
      return c;
    });
    return { el: row, chips: chips };
  }

  /** A 24-bar "barcode" representation of one embedding vector. */
  function barcode(seed, count, height) {
    count = count || 16;
    var rnd = seeded(seed);
    var wrap = h('div.vec__bars', { style: height ? 'height:' + height + 'px' : '' });
    var bars = [];
    for (var i = 0; i < count; i++) {
      var v = 0.16 + Math.pow(rnd(), 1.7) * 0.84;
      var b = h('div.vec__bar', { style: 'height:' + (v * 100).toFixed(1) + '%' });
      b.dataset.v = v.toFixed(3);
      wrap.appendChild(b);
      bars.push(b);
    }
    return { el: wrap, bars: bars };
  }

  function numStrip(seed, n) {
    var rnd = seeded(seed), out = [];
    for (var i = 0; i < (n || 4); i++) {
      out.push(((rnd() * 2 - 1)).toFixed(2).replace('-0.', '-.').replace('0.', '.'));
    }
    return out.join(' ') + ' …';
  }

  /**
   * Attention arc renderer, shared by step 5, step 8, the hero and the
   * comparison card. Measures live chip positions so it survives resize.
   */
  function ArcLayer(svg, canvas, chips) {
    var arcs = [];  // { path, flow, from, to, w, head }

    function pos(i) {
      var cr = canvas.getBoundingClientRect();
      var r  = chips[i].getBoundingClientRect();
      return { x: r.left - cr.left + r.width / 2, y: r.top - cr.top };
    }

    function build(links) {
      while (svg.firstChild) svg.removeChild(svg.firstChild);
      arcs = links.map(function (l) {
        var g    = h('g');
        var base = h('path.arc', {
          stroke: l.color, 'stroke-width': (1 + l.w * 4.2).toFixed(2),
          'stroke-opacity': 0
        });
        var flow = h('path.flow', {
          stroke: l.color, 'stroke-width': (1 + l.w * 2).toFixed(2),
          'stroke-opacity': 0, 'stroke-linecap': 'round'
        });
        g.appendChild(base); g.appendChild(flow);
        svg.appendChild(g);
        return { g: g, path: base, flow: flow, from: l.from, to: l.to, w: l.w, head: l.head };
      });
      layout();
      return arcs;
    }

    function layout() {
      arcs.forEach(function (a, i) {
        var p1 = pos(a.from), p2 = pos(a.to);
        if (!p1 || !p2) return;
        var y    = Math.min(p1.y, p2.y) - 4;
        var dist = Math.abs(p2.x - p1.x);
        var lift = clamp(dist * 0.58, 42, y - 6) + (a.head || 0) * 7;
        var d = 'M ' + p1.x + ' ' + y +
                ' C ' + p1.x + ' ' + (y - lift) + ', ' +
                        p2.x + ' ' + (y - lift) + ', ' +
                        p2.x + ' ' + y;
        a.path.setAttribute('d', d);
        a.flow.setAttribute('d', d);
        a.len = a.path.getTotalLength ? a.path.getTotalLength() : 200;
      });
    }

    return { build: build, layout: layout, arcs: function () { return arcs; } };
  }

  /** Draw arcs in with a dash sweep, then keep a particle flowing along them. */
  function playArcs(tl, arcs, opt) {
    opt = opt || {};
    arcs.forEach(function (a, i) {
      var len = a.len || 200;
      a.path.style.strokeDasharray  = len + ' ' + len;
      a.path.style.strokeDashoffset = len;
      tl.anim(a.path, [
        { strokeDashoffset: len, strokeOpacity: 0 },
        { strokeDashoffset: 0,   strokeOpacity: 0.22 + a.w * 0.62 }
      ], { duration: 720, delay: (opt.delay || 0) + i * (opt.stagger == null ? 95 : opt.stagger), easing: EASE });

      if (REDUCED) return;

      // living pulse on the arc itself
      tl.at((opt.delay || 0) + i * 95 + 720, function () {
        tl.anim(a.path, [
          { strokeOpacity: 0.22 + a.w * 0.62 },
          { strokeOpacity: 0.10 + a.w * 0.34 },
          { strokeOpacity: 0.22 + a.w * 0.62 }
        ], { duration: 2200 + i * 240, iterations: Infinity, easing: 'ease-in-out' });

        // travelling particle
        a.flow.style.strokeDasharray = '7 ' + len;
        a.flow.style.strokeOpacity = 0.9;
        tl.anim(a.flow, [
          { strokeDashoffset: len + 7 }, { strokeDashoffset: 0 }
        ], { duration: 1600 + a.w * 900, delay: i * 220, iterations: Infinity, easing: 'linear' });
      });
    });
  }

  /* ======================================================================
     3 · stage builders
     Each returns { play: fn } and is handed the .frame element.
     ====================================================================== */

  var STAGES = {};

  /* ---------------------------------------------------------------- 01 */
  STAGES.input = function (body) {
    var tl = Timeline();

    var txt   = h('span.term__txt');
    var caret = h('span.caret');
    var term = h('div.term', null,
      h('div.term__bar', null, h('i'), h('i'), h('i'), h('span', { text: 'prompt.txt' })),
      h('div.term__body', null, h('span.term__sig', { text: '>' }), txt, caret)
    );

    var sChar = h('b', { text: '0' }), sTok = h('b', { text: '0' });
    var stats = h('div.term__stats', null,
      h('span', null, sChar, document.createTextNode(' characters')),
      h('span', null, sTok, document.createTextNode(' tokens (next step)')),
      h('span', { html: 'model sees: <b>raw text</b>' })
    );

    body.appendChild(term);
    body.appendChild(stats);

    return {
      play: function () {
        tl.clear();
        txt.textContent = '';
        caret.style.opacity = '1';
        sChar.textContent = '0'; sTok.textContent = '0';
        tl.anim(term, [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: 620 });
        tl.anim(stats, [{ opacity: 0 }, { opacity: 1 }], { duration: 500, delay: 1900 });

        if (REDUCED) {
          txt.textContent = SENTENCE;
          sChar.textContent = SENTENCE.length; sTok.textContent = '5';
          return;
        }
        var i = 0;
        var step = function () {
          txt.textContent = SENTENCE.slice(0, ++i);
          sChar.textContent = i;
          if (i < SENTENCE.length) tl.at(SENTENCE.length > 40 ? 34 : 42, step);
          else tl.at(300, function () { countUp(tl, sTok, 0, 5, 500); });
        };
        tl.at(420, step);
      }
    };
  };

  /* ---------------------------------------------------------------- 02 */
  STAGES.tokens = function (body, frame) {
    var tl = Timeline();
    var row = tokenRow({ id: true });
    var wrap = h('div', { style: 'position:relative;padding:14px 0' });
    var cut = h('div.cutline');
    wrap.appendChild(cut);
    wrap.appendChild(row.el);

    var ids = h('div.legend');
    TOKENS.forEach(function (t, i) {
      ids.appendChild(h('div.legend__i', { style: '--lc:var(--c' + (i % 5 + 1) + ')' },
        h('i'), document.createTextNode('#' + t.id)));
    });

    body.appendChild(wrap);
    body.appendChild(ids);
    body.appendChild(h('p.cap', { html: 'BPE splits on frequency, not grammar — <span class="k">&rsquo;s</span> is its own token, and each one carries a leading space.' }));

    return {
      play: function () {
        tl.clear();
        row.el.classList.add('is-joined');
        ids.querySelectorAll('.legend__i').forEach(function (n) { n.style.opacity = '0'; });

        // measure joined, then split (FLIP)
        tl.at(260, function () {
          var first = row.chips.map(function (c) { var r = c.getBoundingClientRect(); return r.left + r.width / 2; });
          row.el.classList.remove('is-joined');
          var last  = row.chips.map(function (c) { var r = c.getBoundingClientRect(); return r.left + r.width / 2; });

          row.chips.forEach(function (c, i) {
            var dx = first[i] - last[i];
            tl.anim(c, [
              { transform: 'translateX(' + dx.toFixed(1) + 'px)' },
              { transform: 'translateX(0)' }
            ], { duration: 820, delay: 70 * i, easing: SPRING });
          });

          ids.querySelectorAll('.legend__i').forEach(function (n, i) {
            tl.anim(n, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }],
              { duration: 460, delay: 420 + i * 70 });
          });
        });

        // the scissor sweep
        var w = wrap.getBoundingClientRect().width || 400;
        tl.anim(cut, [
          { opacity: 0, transform: 'translateX(0px)' },
          { opacity: 1, offset: 0.12 },
          { opacity: 1, offset: 0.8 },
          { opacity: 0, transform: 'translateX(' + w + 'px)' }
        ], { duration: 780, easing: EASE_IO });
      }
    };
  };

  /* ------------------------------------------------------------- 03/04 */
  function vectorStage(withPosition) {
    return function (body) {
      var tl = Timeline();
      var wrap = h('div', { style: 'position:relative' });
      var wave = h('div.wave');
      var vecs = h('div.vecs');

      var cells = TOKENS.map(function (t, i) {
        var bc  = barcode(t.id + i * 13, 16);
        var pos = h('div.vec__pos', { text: 'pos ' + i });
        var num = h('div.vec__num', { text: numStrip(t.id + i, 3) });
        var v = h('div.vec', { style: '--tc:var(--c' + (i % 5 + 1) + ')' },
          withPosition ? pos : null, chip(i, t), bc.el, num);
        vecs.appendChild(v);
        return { root: v, bars: bc.bars, pos: pos, num: num };
      });

      if (withPosition) {
        wave.appendChild(sineSvg());
        wrap.appendChild(wave);
      }
      wrap.appendChild(vecs);
      body.appendChild(wrap);
      body.appendChild(h('p.cap', {
        html: withPosition
          ? 'A smooth wave of sines and cosines is <span class="k">added</span> to each vector — a fingerprint of position.'
          : 'Nearby meanings land on nearby patterns. <span class="k">ShareDeal</span> and <span class="k">Bangladesh</span> both smell like proper nouns.'
      }));

      return {
        play: function () {
          tl.clear();
          cells.forEach(function (c, ci) {
            c.bars.forEach(function (b) { b.style.transform = 'scaleY(0)'; });
            c.num.style.opacity = '0';
            c.pos.style.opacity = '0';

            c.bars.forEach(function (b, bi) {
              tl.anim(b, [
                { transform: 'scaleY(0)', opacity: 0.2 },
                { transform: 'scaleY(1)', opacity: 1 }
              ], { duration: 520, delay: 200 + ci * 110 + bi * 16, easing: SPRING });
            });
            tl.anim(c.num, [{ opacity: 0 }, { opacity: 1 }], { duration: 400, delay: 800 + ci * 110 });

            if (withPosition) {
              tl.anim(c.pos, [
                { opacity: 0, transform: 'translateY(-10px) scale(.7)' },
                { opacity: 1, transform: 'none' }
              ], { duration: 520, delay: 1300 + ci * 120, easing: SPRING });

              // the "+= position" nudge: bars shift to new values
              tl.at(1450 + ci * 120, function () {
                var rnd = seeded(TOKENS[ci].id + 97);
                c.bars.forEach(function (b, bi) {
                  var base = parseFloat(b.style.height);
                  var next = clamp(base + (rnd() - 0.45) * 34, 12, 100);
                  tl.anim(b, [{ height: base + '%' }, { height: next.toFixed(1) + '%' }],
                    { duration: 620, delay: bi * 10, easing: EASE });
                });
              });
            }
          });

          if (withPosition) {
            tl.anim(wave, [{ opacity: 0 }, { opacity: 0.6 }], { duration: 900, delay: 1100 });
            $$('.wave path', wrap).forEach(function (p, i) {
              var len = p.getTotalLength ? p.getTotalLength() : 600;
              p.style.strokeDasharray = len;
              tl.anim(p, [{ strokeDashoffset: len }, { strokeDashoffset: 0 }],
                { duration: 1400, delay: 1150 + i * 180, easing: EASE });
            });
          }
        }
      };
    };
  }

  function sineSvg() {
    var svg = h('svg', { viewBox: '0 0 400 90', preserveAspectRatio: 'none',
      style: 'width:100%;height:90px;display:block' });
    [['#22d3ee', 1, 0], ['#a78bfa', 2, 0.6], ['#f472b6', 3.6, 1.2]].forEach(function (cfg, i) {
      var d = '', k = cfg[1], ph = cfg[2];
      for (var x = 0; x <= 400; x += 4) {
        var y = 45 + Math.sin((x / 400) * Math.PI * 2 * k + ph) * (30 - i * 6);
        d += (x === 0 ? 'M ' : ' L ') + x + ' ' + y.toFixed(1);
      }
      svg.appendChild(h('path', { d: d, fill: 'none', stroke: cfg[0],
        'stroke-width': 1.4, 'stroke-opacity': 0.55 - i * 0.12, 'stroke-linecap': 'round' }));
    });
    return svg;
  }

  STAGES.embed = vectorStage(false);
  STAGES.pos   = vectorStage(true);

  /* ---------------------------------------------------------------- 05 */
  STAGES.attn = function (body) {
    var tl = Timeline();

    var canvas = h('div.attn__canvas', { style: 'height:clamp(160px,23vh,215px)' });
    var svg    = h('svg.attn__svg');
    var row    = tokenRow({});
    row.el.classList.add('attn__row');
    row.el.setAttribute('style', 'position:absolute;left:0;right:0;bottom:0');
    canvas.appendChild(svg);
    canvas.appendChild(row.el);

    var legend = h('div.legend');
    var legendItems = HEADS.map(function (hd, i) {
      var it = h('div.legend__i', { style: '--lc:' + hd.color, 'data-head': i },
        h('i'), document.createTextNode(hd.name));
      legend.appendChild(it);
      return it;
    });

    var wrap = h('div.attn', null, canvas, legend,
      h('p.cap', { html: 'Thicker line = stronger attention. Every head reads the <span class="k">same</span> sentence and finds a different structure in it.' }));
    body.appendChild(wrap);

    var links = [];
    HEADS.forEach(function (hd, hi) {
      hd.links.forEach(function (l) {
        links.push({ from: l[0], to: l[1], w: l[2], color: hd.raw, head: hi });
      });
    });

    var layer = ArcLayer(svg, canvas, row.chips);
    var built = [];

    // ---- interactivity -------------------------------------------------
    function focus(pred) {
      built.forEach(function (a) { a.g.classList.toggle('is-mute', !!pred && !pred(a)); });
      row.chips.forEach(function (c, i) {
        c.classList.toggle('is-dim', !!pred && !pred({ from: i, to: i, head: -1, _tok: i }, i));
      });
    }
    legendItems.forEach(function (it, i) {
      it.addEventListener('mouseenter', function () {
        legendItems.forEach(function (n, j) { n.classList.toggle('is-off', j !== i); });
        focus(function (a) { return a.head === i; });
      });
      it.addEventListener('mouseleave', reset);
    });
    row.chips.forEach(function (c, i) {
      c.addEventListener('mouseenter', function () {
        focus(function (a) { return a.from === i || a.to === i; });
      });
      c.addEventListener('mouseleave', reset);
    });
    function reset() {
      legendItems.forEach(function (n) { n.classList.remove('is-off'); });
      built.forEach(function (a) { a.g.classList.remove('is-mute'); });
      row.chips.forEach(function (c) { c.classList.remove('is-dim'); });
    }
    legend.addEventListener('mouseleave', reset);

    var ro = window.ResizeObserver ? new ResizeObserver(function () { layer.layout(); }) : null;
    if (ro) ro.observe(canvas);

    return {
      play: function () {
        tl.clear();
        reset();
        built = layer.build(links);
        legendItems.forEach(function (n, i) {
          tl.anim(n, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }],
            { duration: 460, delay: 120 + i * 80 });
        });
        row.chips.forEach(function (c, i) {
          tl.anim(c, [{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }],
            { duration: 520, delay: i * 70, easing: SPRING });
        });
        tl.at(120, function () { layer.layout(); playArcs(tl, built, { delay: 380, stagger: 80 }); });
      },
      layout: layer.layout
    };
  };

  /* ---------------------------------------------------------------- 06 */
  STAGES.ffn = function (body) {
    var tl = Timeline();

    function miniBars(seed, tint) {
      var rnd = seeded(seed), wrap = h('div.ffn__mini'), bars = [];
      for (var i = 0; i < 10; i++) {
        var v = 0.2 + rnd() * 0.8;
        var b = h('i', { style: 'height:' + (v * 100).toFixed(0) + '%' });
        wrap.appendChild(b); bars.push(b);
      }
      return { el: wrap, bars: bars };
    }

    var colIn = h('div.ffn__col.ffn__col--in');
    var colOut = h('div.ffn__col.ffn__col--out');
    var inCells = [], outCells = [];

    TOKENS.forEach(function (t, i) {
      var a = miniBars(t.id + 3, i), b = miniBars(t.id * 7 + 11, i);
      var ci = h('div.ffn__cell', { style: '--tc:var(--c' + (i % 5 + 1) + ')' },
        h('span.ffn__lbl', { text: t.t }), a.el);
      var co = h('div.ffn__cell', { style: '--tc:var(--c' + (i % 5 + 1) + ')' },
        b.el, h('span.ffn__lbl', { text: t.t + '′' }));
      colIn.appendChild(ci); colOut.appendChild(co);
      inCells.push(ci); outCells.push({ el: co, bars: b.bars });
    });

    var net = buildNet();
    var mid = h('div.ffn__net', null, net.svg, h('p.ffn__cap', { text: '4096 → 16384 → 4096' }));

    body.appendChild(h('div.ffn', null, colIn, mid, colOut));
    body.appendChild(h('p.cap', { html: 'No token talks to another here. Attention mixed them; the <span class="k">FFN</span> digests what each one now knows.' }));

    function buildNet() {
      var W = 220, H = 132;
      var svg = h('svg', { viewBox: '0 0 ' + W + ' ' + H });
      var cols = [
        { x: 16,      n: 4, c: '#22d3ee' },
        { x: W / 2,   n: 7, c: '#a78bfa' },
        { x: W - 16,  n: 4, c: '#34d399' }
      ];
      var pts = cols.map(function (c) {
        var arr = [];
        for (var i = 0; i < c.n; i++) arr.push({ x: c.x, y: (H / (c.n + 1)) * (i + 1) });
        return arr;
      });
      var edges = [];
      [0, 1].forEach(function (li) {
        pts[li].forEach(function (a) {
          pts[li + 1].forEach(function (b) {
            var d = 'M ' + a.x + ' ' + a.y + ' L ' + b.x + ' ' + b.y;
            svg.appendChild(h('path', { d: d, stroke: '#ffffff', 'stroke-opacity': 0.07, 'stroke-width': 0.7, fill: 'none' }));
            var pulse = h('path', { d: d, stroke: cols[li + 1].c, 'stroke-width': 1.5,
              'stroke-opacity': 0, 'stroke-linecap': 'round', fill: 'none' });
            svg.appendChild(pulse);
            edges.push({ el: pulse, layer: li, len: Math.hypot(b.x - a.x, b.y - a.y) });
          });
        });
      });
      var nodes = [];
      pts.forEach(function (col, li) {
        col.forEach(function (p) {
          var c = h('circle', { cx: p.x, cy: p.y, r: 3.6, fill: '#0d1018',
            stroke: cols[li].c, 'stroke-width': 1.2, 'stroke-opacity': 0.5 });
          svg.appendChild(c);
          nodes.push({ el: c, layer: li, c: cols[li].c });
        });
      });
      return { svg: svg, edges: edges, nodes: nodes };
    }

    function firePass(delay, i) {
      var D = delay;
      tl.at(D, function () { inCells[i].classList.add('is-active'); });
      [0, 1, 2].forEach(function (li) {
        tl.at(D + li * 150, function () {
          net.nodes.filter(function (n) { return n.layer === li; }).forEach(function (n, k) {
            tl.anim(n.el, [
              { strokeOpacity: 0.5, r: 3.6, fill: '#0d1018' },
              { strokeOpacity: 1,   r: 5.4, fill: n.c },
              { strokeOpacity: 0.5, r: 3.6, fill: '#0d1018' }
            ], { duration: 460, delay: k * 22, easing: 'ease-out' });
          });
        });
      });
      [0, 1].forEach(function (li) {
        tl.at(D + 60 + li * 150, function () {
          net.edges.filter(function (e) { return e.layer === li; }).forEach(function (e, k) {
            e.el.style.strokeDasharray = '9 ' + e.len;
            tl.anim(e.el, [
              { strokeDashoffset: e.len + 9, strokeOpacity: 0.9 },
              { strokeDashoffset: 0,         strokeOpacity: 0 }
            ], { duration: 380, delay: (k % 9) * 12, easing: 'linear' });
          });
        });
      });
      tl.at(D + 430, function () {
        var o = outCells[i];
        tl.anim(o.el, [
          { opacity: 0.18, filter: 'grayscale(1)', transform: 'translateX(-8px)' },
          { opacity: 1,    filter: 'grayscale(0)', transform: 'none' }
        ], { duration: 480, easing: SPRING });
        o.bars.forEach(function (b, k) {
          tl.anim(b, [{ transform: 'scaleY(.2)' }, { transform: 'scaleY(1)' }],
            { duration: 380, delay: k * 18, easing: SPRING });
        });
      });
      tl.at(D + 760, function () { inCells[i].classList.remove('is-active'); });
    }

    return {
      play: function () {
        tl.clear();
        inCells.forEach(function (c) { c.classList.remove('is-active'); });
        outCells.forEach(function (o) { o.el.style.opacity = ''; o.el.style.filter = ''; });
        colOut.querySelectorAll('.ffn__cell').forEach(function (n) {
          n.animate([{ opacity: 0.18 }], { duration: 1, fill: 'both' });
        });
        TOKENS.forEach(function (_, i) { firePass(260 + i * 620, i); });
      }
    };
  };

  /* ---------------------------------------------------------------- 07 */
  STAGES.stack = function (body) {
    var tl = Timeline();
    var LABELS = ['Layer 96', 'Layer 95', 'Layer 94', '· · ·', 'Layer 3', 'Layer 2', 'Layer 1'];
    var inner = h('div.stack__inner');
    var plates = LABELS.map(function (lbl, i) {
      var ghost = lbl === '· · ·';
      var z = (LABELS.length - 1 - i) * 30;
      var p = h('div.plate' + (ghost ? '.plate--ghost' : ''), { style: '--z:' + z + 'px' },
        h('span.plate__n', { text: lbl }),
        ghost ? null : h('span.plate__pills', null, h('i', { text: 'ATTN' }), h('i', { text: 'FFN' })));
      inner.appendChild(p);
      return { el: p, z: z };
    });

    var xNum = h('div.stack__x', { text: '×0' });
    var badge = h('div.stack__badge', null, xNum, h('div.stack__sub', { text: 'TRANSFORMER BLOCKS' }));

    var stack = h('div.stack', null, inner, badge);
    body.appendChild(stack);
    body.appendChild(h('p.cap', { html: 'Same block, new weights, ninety-six times. Depth is where <span class="k">nuance</span> comes from.' }));

    return {
      play: function () {
        tl.clear();
        plates.slice().reverse().forEach(function (p, i) {
          tl.anim(p.el, [
            { opacity: 0, transform: 'translateZ(0px) translateY(30px)' },
            { opacity: 1, transform: 'translateZ(' + p.z + 'px) translateY(0)' }
          ], { duration: 760, delay: 160 + i * 105, easing: SPRING });
        });
        tl.anim(badge, [{ opacity: 0, transform: 'translateY(-10px)' }, { opacity: 1, transform: 'none' }],
          { duration: 600, delay: 760 });
        tl.at(820, function () {
          countUp(tl, xNum, 1, 96, 1300, function (v) { return '×' + Math.round(v); });
        });
      }
    };
  };

  /* ---------------------------------------------------------------- 08 */
  STAGES.mask = function (body) {
    var tl = Timeline();

    var canvas = h('div.attn__canvas', { style: 'height:clamp(112px,15vh,148px)' });
    var svg = h('svg.attn__svg');
    var row = tokenRow({});
    row.el.classList.add('attn__row');
    row.el.setAttribute('style', 'position:absolute;left:0;right:0;bottom:0');
    canvas.appendChild(svg); canvas.appendChild(row.el);

    // 6×6 grid: header row + header column
    var matrix = h('div.matrix', { style: 'grid-template-columns:repeat(6,auto)' });
    var hdrs = [], cells = [];
    matrix.appendChild(h('div.mx__hdr'));
    SHORT.forEach(function (s, i) {
      var el = h('div.mx__hdr', { title: TOKENS[i].t }, h('span', { text: s }));
      matrix.appendChild(el); hdrs.push(el);
    });
    for (var q = 0; q < 5; q++) {
      var rh = h('div.mx__hdr', { title: TOKENS[q].t }, h('span', { text: SHORT[q] }));
      matrix.appendChild(rh); hdrs.push(rh);
      cells[q] = [];
      for (var k = 0; k < 5; k++) {
        var on = k <= q;
        var w = on ? Math.round(20 + 60 * (1 / (1 + (q - k) * 0.8))) : 0;
        var c = h('div.mx' + (on ? '.mx--on' : '.mx--off'), { style: '--w:' + w + '%' },
          document.createTextNode(on ? (w / 100).toFixed(1) : '−'));
        matrix.appendChild(c); cells[q].push(c);
      }
    }

    body.appendChild(canvas);
    body.appendChild(matrix);
    body.appendChild(h('p.cap', { html: 'Row = the token asking. Grey = <span class="k">blocked</span>. Position 1 can only ever see itself.' }));

    var layer = ArcLayer(svg, canvas, row.chips);
    var ro = window.ResizeObserver ? new ResizeObserver(function () { layer.layout(); }) : null;
    if (ro) ro.observe(canvas);

    function sweep(q, delay) {
      tl.at(delay, function () {
        row.chips.forEach(function (c, i) {
          c.classList.toggle('is-lit', i === q);
          c.classList.toggle('is-dim', i > q);
        });
        var links = [];
        for (var k = q; k >= 0; k--) {
          if (k === q) continue;
          links.push({ from: q, to: k, w: 1 / (1 + (q - k) * 0.7), color: '#22d3ee', head: 0 });
        }
        var built = layer.build(links);
        playArcs(tl, built, { delay: 0, stagger: 60 });

        cells[q].forEach(function (c, k) {
          tl.anim(c, [
            { opacity: c.classList.contains('mx--on') ? 0.15 : 0.1, transform: 'scale(.8)' },
            { opacity: 1, transform: 'scale(1)' }
          ], { duration: 420, delay: k * 45, easing: SPRING });
          if (k > q) tl.at(260 + k * 45, function () { c.classList.add('is-masked'); });
        });
      });
    }

    return {
      play: function () {
        tl.clear();
        row.chips.forEach(function (c) { c.classList.remove('is-lit', 'is-dim'); });
        cells.forEach(function (r) { r.forEach(function (c) { c.style.opacity = '0'; c.classList.remove('is-masked'); }); });
        hdrs.forEach(function (hd, i) {
          tl.anim(hd, [{ opacity: 0 }, { opacity: 1 }], { duration: 320, delay: 120 + i * 32 });
        });
        row.chips.forEach(function (c, i) {
          tl.anim(c, [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }],
            { duration: 460, delay: i * 60, easing: SPRING });
        });
        for (var q = 0; q < 5; q++) sweep(q, 620 + q * 820);
      },
      layout: layer.layout
    };
  };

  /* ---------------------------------------------------------------- 09 */
  function softmaxStage(list, tail, capHtml) {
    return function (body) {
      var tl = Timeline();

      var logits = h('div.logits');
      var lg = [];
      ['+8.4', '+7.0', '+6.4', '+6.1', '−0.3', '−4.9'].forEach(function (v) {
        var i = h('i', { text: v }); logits.appendChild(i); lg.push(i);
      });
      var head = h('div.soft__head', null,
        logits,
        h('div.soft__op', { html: 'softmax(z)&nbsp;=&nbsp;e<sup>z</sup> / Σe<sup>z</sup>' }));

      var bars = h('div.bars');
      var rows = list.map(function (v, i) {
        var fill = h('div.bar__fill', { style: '--bc:' + v.c });
        var pct  = h('span.bar__pct', { text: '0.0%' });
        var el = h('div.bar' + (i === 0 ? '.is-top' : ''), null,
          h('span.bar__lbl', { text: '"' + v.t + '"' }),
          h('div.bar__track', null, fill),
          pct);
        bars.appendChild(el);
        return { el: el, fill: fill, pct: pct, v: v };
      });

      var gap = h('div.bar__gap', { text: '⋯ 49,994 more tokens ⋯' });
      bars.appendChild(gap);

      var tailFill = h('div.bar__fill', { style: '--bc:' + tail.c });
      var tailPct  = h('span.bar__pct', { text: '0.00%' });
      var tailRow  = h('div.bar.bar--tail', null,
        h('span.bar__lbl', { text: '"' + tail.t + '"' }),
        h('div.bar__track', null, tailFill), tailPct);
      bars.appendChild(tailRow);

      var sum = h('div.soft__sum', { text: 'Σ = 1.000' });

      body.appendChild(h('div.soft', null, head, bars, sum));
      body.appendChild(h('p.cap', { html: capHtml }));

      var max = list[0].p * 1.14;

      return {
        play: function () {
          tl.clear();
          rows.forEach(function (r) { r.fill.style.width = '0'; });
          tailFill.style.width = '0';

          lg.forEach(function (n, i) {
            tl.anim(n, [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }],
              { duration: 340, delay: 80 + i * 55 });
          });
          tl.anim(head.querySelector('.soft__op'),
            [{ opacity: 0, transform: 'scale(.9)' }, { opacity: 1, transform: 'none' }],
            { duration: 480, delay: 480, easing: SPRING });

          rows.forEach(function (r, i) {
            var w = (r.v.p / max * 100).toFixed(2) + '%';
            tl.anim(r.el, [{ opacity: 0, transform: 'translateX(-14px)' }, { opacity: 1, transform: 'none' }],
              { duration: 460, delay: 760 + i * 90 });
            tl.anim(r.fill, [{ width: '0%' }, { width: w }],
              { duration: 900, delay: 860 + i * 90, easing: EASE });
            tl.at(880 + i * 90, function () {
              countUp(tl, r.pct, 0, r.v.p, 900, function (v) { return v.toFixed(1) + '%'; });
            });
            if (!REDUCED) {
              tl.at(1700 + i * 90, function () {
                tl.anim(r.fill.querySelector ? r.fill : r.fill, [{ opacity: 1 }], { duration: 1 });
              });
            }
          });

          tl.anim(gap, [{ opacity: 0 }, { opacity: 1 }], { duration: 400, delay: 760 + rows.length * 90 });
          tl.anim(tailRow, [{ opacity: 0, transform: 'translateX(-14px)' }, { opacity: 0.55, transform: 'none' }],
            { duration: 460, delay: 860 + rows.length * 90 });
          tl.anim(tailFill, [{ width: '0' }, { width: '3px' }],
            { duration: 500, delay: 900 + rows.length * 90 });
          tl.at(900 + rows.length * 90, function () {
            countUp(tl, tailPct, 0, tail.p, 700, function (v) { return v.toFixed(2) + '%'; });
          });
          tl.anim(sum, [{ opacity: 0 }, { opacity: 1 }], { duration: 500, delay: 1400 + rows.length * 90 });
        }
      };
    };
  }

  STAGES.softmax = softmaxStage(VOCAB, TAIL,
    'Every token in the vocabulary gets a score. Almost all of them get a score of <span class="k">approximately zero</span>.');

  /* ---------------------------------------------------------------- 10 */
  STAGES.predict = function (body) {
    var tl = Timeline();

    var pool = h('div.pred__pool');
    var cands = VOCAB.slice(1).concat([TAIL]).map(function (v) {
      var el = h('div.pred__cand', { text: '"' + v.t + '" ' + v.p + '%' });
      pool.appendChild(el); return el;
    });

    var tok = h('div.pred__tok', { text: 'group-buying' });
    var rings = [h('div.pred__ring'), h('div.pred__ring'), h('div.pred__ring')];
    var sparks = [];
    var winner = h('div.pred__winner', null, rings, tok);
    for (var i = 0; i < 12; i++) { var s = h('div.spark'); sparks.push(s); winner.appendChild(s); }

    var meta = h('div.pred__meta', null,
      h('span', { html: 'p = <b>0.62</b>' }),
      h('span', { html: 'temperature = <b>0.7</b>' }),
      h('span', { html: 'rank <b>1</b> of 50,000' }));

    body.appendChild(h('div.pred', null, pool, winner, meta));
    body.appendChild(h('p.cap', { html: 'Sampling, not certainty. Run it again at a higher temperature and <span class="k">"e-commerce"</span> sometimes wins.' }));

    return {
      play: function () {
        tl.clear();
        cands.forEach(function (c, i) {
          tl.anim(c, [
            { opacity: 0, transform: 'translateY(8px)' },
            { opacity: 1, transform: 'none', offset: 0.25 },
            { opacity: 1, offset: 0.55 },
            { opacity: 0.25, transform: 'scale(.94)' }
          ], { duration: 1900, delay: 100 + i * 70, easing: EASE });
        });

        tl.anim(tok, [
          { opacity: 0, transform: 'scale(.55) translateY(16px)' },
          { opacity: 1, transform: 'scale(1.08)', offset: 0.62 },
          { opacity: 1, transform: 'scale(1)' }
        ], { duration: 900, delay: 900, easing: SPRING });

        rings.forEach(function (r, i) {
          tl.at(1150 + i * 260, function () {
            tl.anim(r, [
              { opacity: 0.85, transform: 'scale(.86)' },
              { opacity: 0, transform: 'scale(1.5)' }
            ], { duration: 1400, iterations: REDUCED ? 1 : Infinity, easing: EASE });
          });
        });

        if (!REDUCED) {
          sparks.forEach(function (s, i) {
            var ang = (i / sparks.length) * Math.PI * 2;
            var dist = 70 + (i % 3) * 26;
            tl.anim(s, [
              { opacity: 0, transform: 'translate(0,0) scale(1)' },
              { opacity: 1, offset: 0.15 },
              { opacity: 0, transform: 'translate(' + (Math.cos(ang) * dist).toFixed(0) + 'px,' +
                                       (Math.sin(ang) * dist).toFixed(0) + 'px) scale(.2)' }
            ], { duration: 950, delay: 1050 + (i % 4) * 60, easing: EASE });
          });
        }

        tl.anim(meta, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }],
          { duration: 600, delay: 1500 });
      }
    };
  };

  /* ---------------------------------------------------------------- 11 */
  STAGES.loop = function (body) {
    var tl = Timeline();

    var seq = h('div.loop__seq');
    var seqChips = TOKENS.map(function (t, i) { var c = chip(i, t); seq.appendChild(c); return c; });
    var newA = chip(0, { t: 'group-buying', id: 0 }); newA.classList.add('tok--new');
    var newB = chip(1, { t: 'platform', id: 0 });     newB.classList.add('tok--new');
    newA.style.opacity = '0'; newB.style.opacity = '0';
    seq.appendChild(newA); seq.appendChild(newB);

    var pipe = h('div.pipe');
    var pipeNodes = PIPE_NAMES.map(function (n) {
      var el = h('div.pipe__n', { text: n }); pipe.appendChild(el); return el;
    });

    var loopSvg = h('svg', { viewBox: '0 0 260 54', style: 'width:min(280px,80%);height:54px' });
    var lp = h('path', {
      d: 'M 246 8 C 258 24, 250 46, 226 46 L 34 46 C 10 46, 4 26, 14 12',
      fill: 'none', stroke: '#34d399', 'stroke-width': 1.6, 'stroke-linecap': 'round'
    });
    var lpHead = h('path', { d: 'M 8 20 L 14 10 L 21 18', fill: 'none', stroke: '#34d399',
      'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: 0 });
    var lpTxt = h('text', { x: 130, y: 40, fill: '#5b6178', 'font-size': 9,
      'text-anchor': 'middle', 'font-family': 'ui-monospace, monospace' });
    lpTxt.textContent = 'append → run the whole stack again';
    loopSvg.appendChild(lp); loopSvg.appendChild(lpHead); loopSvg.appendChild(lpTxt);
    var arrow = h('div.loop__arrow', null, loopSvg);

    var WORDS = ['ShareDeal', 'is', "Bangladesh's", 'first', 'group-buying', 'platform.'];
    var final = h('div.final');
    var finalWords = WORDS.map(function (w, i) {
      var s = h('span.w' + (i >= 4 ? '.w--gen' : ''), { text: w });
      final.appendChild(s);
      if (i < WORDS.length - 1) final.appendChild(document.createTextNode(' '));
      return s;
    });

    body.appendChild(h('div.loop', null, seq, arrow, pipe, final));
    body.appendChild(h('p.cap', { html: 'Two words cost two full passes. A paragraph costs <span class="k">hundreds</span>.' }));

    function runPipe(delay, speed, done) {
      pipeNodes.forEach(function (n, i) {
        tl.at(delay + i * speed, function () {
          n.classList.add('is-hot');
          tl.at(speed * 2.2, function () { n.classList.remove('is-hot'); });
        });
      });
      tl.at(delay + pipeNodes.length * speed + 120, done);
    }

    function appendTok(el, delay) {
      tl.at(delay, function () {
        el.style.opacity = '';
        tl.anim(el, [
          { opacity: 0, transform: 'translateY(-22px) scale(.7)' },
          { opacity: 1, transform: 'translateY(0) scale(1.12)', offset: 0.7 },
          { opacity: 1, transform: 'none' }
        ], { duration: 760, easing: SPRING });
      });
    }

    function loopArrow(delay) {
      tl.at(delay, function () {
        var len = lp.getTotalLength ? lp.getTotalLength() : 500;
        lp.style.strokeDasharray = len;
        tl.anim(lp, [{ strokeDashoffset: len, opacity: 0.9 }, { strokeDashoffset: 0, opacity: 0.9 }],
          { duration: 900, easing: EASE });
        tl.anim(lpHead, [{ opacity: 0 }, { opacity: 1 }], { duration: 300, delay: 860 });
        tl.anim(lpTxt, [{ opacity: 0 }, { opacity: 1 }], { duration: 500, delay: 400 });
      });
    }

    return {
      play: function () {
        tl.clear();
        newA.style.opacity = '0'; newB.style.opacity = '0';
        pipeNodes.forEach(function (n) { n.classList.remove('is-hot'); });
        lpHead.style.opacity = '0';

        seqChips.forEach(function (c, i) {
          tl.anim(c, [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }],
            { duration: 420, delay: i * 55, easing: SPRING });
        });

        runPipe(420, 105, function () {});
        appendTok(newA, 1420);
        loopArrow(1700);

        runPipe(2500, 78, function () {});
        appendTok(newB, 3260);

        tl.anim(final, [{ opacity: 0 }, { opacity: 1 }], { duration: 400, delay: 3700 });
        finalWords.forEach(function (w, i) {
          tl.anim(w, [
            { opacity: 0, transform: 'translateY(8px)' },
            { opacity: 1, transform: 'none' }
          ], { duration: 520, delay: 3760 + i * 110, easing: SPRING });
        });
      }
    };
  };

  /* ======================================================================
     4 · mini visuals (hero + comparison cards)
     ====================================================================== */

  function miniAttention(host, opts) {
    opts = opts || {};
    var canvas = h('div.attn__canvas', { style: 'position:relative;height:100%' });
    var svg = h('svg.attn__svg');
    var row = tokenRow({});
    row.el.classList.add('attn__row');
    row.el.setAttribute('style', 'position:absolute;left:0;right:0;bottom:0;gap:5px;flex-wrap:nowrap');
    row.chips.forEach(function (c) { c.style.fontSize = (opts.fs || 11) + 'px'; c.style.padding = '6px 7px'; });
    canvas.appendChild(svg); canvas.appendChild(row.el);
    host.appendChild(canvas);

    var links = (opts.links || [
      { from: 0, to: 2, w: 0.9, color: '#22d3ee', head: 0 },
      { from: 3, to: 2, w: 0.8, color: '#a78bfa', head: 1 },
      { from: 4, to: 0, w: 0.55, color: '#f472b6', head: 2 }
    ]);

    var layer = ArcLayer(svg, canvas, row.chips);
    var tl = Timeline();
    var built = [];

    function run() {
      tl.clear();
      built = layer.build(links);
      playArcs(tl, built, { delay: 200, stagger: 160 });
    }

    if (window.ResizeObserver) new ResizeObserver(function () { layer.layout(); }).observe(canvas);
    return { run: run, layout: layer.layout };
  }

  function miniAutocomplete(host) {
    var wrap = h('div', { style: 'display:flex;flex-direction:column;gap:10px;height:100%;justify-content:center' });
    var line = h('div', { style: 'font-family:var(--mono);font-size:11.5px;color:#3f4557;text-align:center;line-height:1.7' });
    line.appendChild(h('span', { text: 'ShareDeal is Bangladesh', style: 'opacity:.4' }));
    var lit = h('span', { text: "'s first", style: 'color:#8d93ad;background:rgba(255,255,255,.06);padding:2px 5px;border-radius:4px' });
    line.appendChild(lit);
    line.appendChild(h('span', { text: ' ▁▁▁▁', style: 'opacity:.4' }));

    var kbd = h('div', { style: 'display:flex;gap:6px;justify-content:center;flex-wrap:wrap' });
    var pills = ['time', 'day', 'ever'].map(function (t, i) {
      var p = h('div', { text: t, style: 'font-family:var(--mono);font-size:11px;color:#8d93ad;padding:6px 14px;' +
        'border-radius:8px;background:rgba(255,255,255,.045);border:1px solid rgba(255,255,255,.08);opacity:0' });
      kbd.appendChild(p); return p;
    });
    var note = h('div', { text: 'window: 2 tokens', style: 'font-family:var(--mono);font-size:9.5px;color:#3f4557;text-align:center;letter-spacing:.1em' });
    wrap.appendChild(line); wrap.appendChild(kbd); wrap.appendChild(note);
    host.appendChild(wrap);

    var tl = Timeline();
    return {
      run: function () {
        tl.clear();
        pills.forEach(function (p, i) {
          tl.anim(p, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }],
            { duration: 500, delay: 200 + i * 130, easing: SPRING });
        });
      }
    };
  }

  /* ======================================================================
     5 · controller
     ====================================================================== */

  function boot() {
    var steps = $$('.step');
    var rail  = $('#rail');
    var railList = $('#railList');
    var topFill  = $('#topFill');
    var topNow   = $('#topNow');
    var topLabel = $('#topLabel');
    var topbar   = $('#topbar');

    /* ---- build the rail ---- */
    var railItems = steps.map(function (s, i) {
      var n = i + 1;
      var btn = h('button.rail__btn', { type: 'button', 'aria-label': 'Go to step ' + n + ': ' + s.dataset.label },
        h('span.rail__dot'),
        h('span.rail__num', { text: (n < 10 ? '0' : '') + n }),
        h('span.rail__txt', { html: s.dataset.label }));
      var li = h('li.rail__item', null, btn);
      btn.addEventListener('click', function () {
        s.scrollIntoView({ behavior: REDUCED ? 'auto' : 'smooth', block: 'start' });
      });
      railList.appendChild(li);
      return li;
    });

    /* ---- build each stage ---- */
    var stages = steps.map(function (s) {
      var frame = $('.frame', s);
      var key = frame.dataset.stage;
      var bodyEl = h('div.frame__body');
      frame.appendChild(bodyEl);

      var api = STAGES[key] ? STAGES[key](bodyEl, frame) : { play: function () {} };

      var replay = h('button.replay', { type: 'button', 'aria-label': 'Replay this step' });
      replay.innerHTML =
        '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" ' +
        'stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/></svg><span>Replay</span>';
      replay.addEventListener('click', function () {
        replay.classList.add('is-spinning');
        setTimeout(function () { replay.classList.remove('is-spinning'); }, 700);
        api.play();
      });
      frame.appendChild(replay);

      return { section: s, api: api, played: false };
    });

    /* ---- reveal + activate ---- */
    var current = -1;

    function setActive(i) {
      if (i === current) return;
      current = i;
      railItems.forEach(function (li, j) {
        li.classList.toggle('is-active', j === i);
        li.classList.toggle('is-done', j < i);
      });
      if (i >= 0) {
        topNow.textContent = (i + 1 < 10 ? '0' : '') + (i + 1);
        topLabel.textContent = steps[i].dataset.label.replace(/&times;/g, '×');
        railList.style.setProperty('--rail-progress', ((i + 0.5) / steps.length * 100).toFixed(1) + '%');
        // keep the mobile rail scrolled to the active chip
        if (window.innerWidth < 1180 && railItems[i]) {
          var li = railItems[i];
          railList.scrollTo({
            left: li.offsetLeft - railList.clientWidth / 2 + li.offsetWidth / 2,
            behavior: REDUCED ? 'auto' : 'smooth'
          });
        }
      } else {
        topNow.textContent = '00';
        topLabel.textContent = 'Introduction';
        railList.style.setProperty('--rail-progress', '0%');
      }
    }

    // play / reveal when a step enters the viewport
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        var st = stages[steps.indexOf(e.target)];
        if (!st) return;
        if (e.isIntersecting) {
          e.target.classList.add('is-in');
          if (!st.played) {
            st.played = true;
            setTimeout(function () { st.api.play(); }, 280);
          } else if (st.api.layout) {
            st.api.layout();
          }
        }
      });
    }, { threshold: 0.28, rootMargin: '-6% 0px -6% 0px' });
    steps.forEach(function (s) { io.observe(s); });

    // which step "owns" the screen right now
    var ioActive = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) setActive(steps.indexOf(e.target));
      });
    }, { threshold: 0, rootMargin: '-45% 0px -45% 0px' });
    steps.forEach(function (s) { ioActive.observe(s); });

    // generic .reveal elements (hero + reflection)
    var ioReveal = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { e.target.classList.add('is-in'); ioReveal.unobserve(e.target); }
      });
    }, { threshold: 0.2 });
    $$('.reveal').forEach(function (n) { ioReveal.observe(n); });

    /* ---- scroll-linked chrome ---- */
    var first = steps[0], last = steps[steps.length - 1];
    var ticking = false;

    function onScroll() {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(function () {
        ticking = false;
        var y = window.scrollY || window.pageYOffset;
        topbar.classList.toggle('is-stuck', y > 12);

        var a = first.offsetTop;
        var b = last.offsetTop + last.offsetHeight - window.innerHeight;
        var p = clamp((y - a) / Math.max(1, b - a), 0, 1);
        topFill.style.width = (p * 100).toFixed(2) + '%';

        var railOn = y > a - window.innerHeight * 0.65 &&
                     y < last.offsetTop + last.offsetHeight - window.innerHeight * 0.4;
        rail.classList.toggle('is-on', railOn);

        if (y < a - window.innerHeight * 0.5) setActive(-1);
      });
    }
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', function () {
      onScroll();
      stages.forEach(function (s) { if (s.api.layout) s.api.layout(); });
    });
    onScroll();

    /* ---- keyboard navigation ---- */
    document.addEventListener('keydown', function (e) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      var tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea') return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      var next = clamp(current + (e.key === 'ArrowRight' ? 1 : -1), 0, steps.length - 1);
      steps[next].scrollIntoView({ behavior: REDUCED ? 'auto' : 'smooth', block: 'start' });
    });

    /* ---- hero + comparison mini visuals ---- */
    var hero = $('#heroDemo');
    if (hero) {
      var mini = miniAttention(hero, { fs: 12 });
      requestAnimationFrame(function () { mini.layout(); mini.run(); });
      setTimeout(function () { mini.layout(); }, 400);
    }

    var oldViz = $('.compare__viz[data-viz="old"]');
    var newViz = $('.compare__viz[data-viz="new"]');
    if (oldViz && newViz) {
      var a1 = miniAutocomplete(oldViz);
      var a2 = miniAttention(newViz, { fs: 10 });
      var ioC = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
          if (!e.isIntersecting) return;
          ioC.unobserve(e.target);
          if (e.target === oldViz) a1.run();
          else { a2.layout(); a2.run(); }
        });
      }, { threshold: 0.4 });
      ioC.observe(oldViz); ioC.observe(newViz);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
