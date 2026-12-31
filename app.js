/* ==========================================================
   도윤이 피아노 리듬게임 — 앱 로직
   · Web Audio API 실시간 피아노 합성(절대시간 동기화)
   · pointerId 기반 멀티터치
   · 22곡 · 4/5레인 · 3난이도 · 자유연주 · PWA
   ========================================================== */
(function () {
  'use strict';

  /* ============================================================
     0. 저장소
     ============================================================ */
  var STORE_KEY = 'doyoon_piano_rhythm_v1';
  var LANES_REV = 3;    // v3.0: 실제 건반(곡 맞춤 가변)이 새 기본값
  var DEFAULTS = {
    offset: 0,          // ms, +면 판정·그림이 늦게(소리 지연 보정)
    lanes: 'real',      // 'real' (실제 건반) | 4 | 5
    lanesRev: LANES_REV,
    difficulty: 'normal',
    labels: 'solfege',  // solfege | letter | none
    speed: 1,
    metronome: true,
    volume: 0.8
  };
  var store = { settings: Object.assign({}, DEFAULTS), best: {} };

  function loadStore() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (!raw) return;
      var o = JSON.parse(raw);
      if (o && o.settings) store.settings = Object.assign({}, DEFAULTS, o.settings);
      if (o && o.best) store.best = o.best;
      if (o && o.settings && o.settings.lanesRev !== LANES_REV) {
        // 이전 버전(4레인 저장값) 사용자는 한 번만 실제 건반 모드로 바꿔 준다 (최고기록은 유지)
        store.settings.lanes = 'real';
        store.settings.lanesRev = LANES_REV;
        saveStore();
      }
    } catch (e) { /* ignore */ }
  }
  function saveStore() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch (e) { /* ignore */ }
  }
  loadStore();

  /* v2.0 그랜드 피아노 팔레트 — 에보니 블랙 · 아이보리 화이트 · 브러시드 골드 */
  var PAL = {
    ebony: '#111114', ebonyHi: '#17171B', ebonyLo: '#0C0C0F',
    ivory: '#FAF9F6', ivoryLo: '#DDD6C5', white: '#FFFFFF',
    ink: '#141418', gold: '#D4AF37', goldL: '#E5C158', goldP: '#F4E3A8',
    silver: '#B9BEC7', gray: '#7E8087'
  };
  var SPARK_COLORS = [PAL.goldL, PAL.gold, PAL.goldP, PAL.ivory, PAL.white];
  var LEVEL_LABEL = { easy: '쉬움', normal: '보통', hard: '도전' };
  var LEVEL_TONE = { easy: '#FAF9F6', normal: '#B9BEC7', hard: '#E5C158' };
  var KEY_HINT = { 4: ['D', 'F', 'J', 'K'], 5: ['D', 'F', '␣', 'J', 'K'] };

  /* ============================================================
     1. 오디오 엔진 (따뜻한 피아노)
     ============================================================ */
  var Audio2 = {
    ctx: null,
    bus: null,
    master: null,
    noiseBuf: null,
    unlocked: false,

    init: function () {
      if (this.ctx) return this.ctx;
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      var ctx = new AC({ latencyHint: 'interactive' });
      this.ctx = ctx;

      var master = ctx.createGain();
      master.gain.value = store.settings.volume;

      var comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -12;
      comp.knee.value = 18;
      comp.ratio.value = 5;
      comp.attack.value = 0.003;
      comp.release.value = 0.25;

      var limit = ctx.createDynamicsCompressor();
      limit.threshold.value = -3;
      limit.knee.value = 0;
      limit.ratio.value = 20;
      limit.attack.value = 0.001;
      limit.release.value = 0.12;

      var bus = ctx.createGain();
      bus.gain.value = 1;

      bus.connect(comp);
      comp.connect(limit);
      limit.connect(master);
      master.connect(ctx.destination);

      this.bus = bus;
      this.master = master;

      // 해머 노이즈용 버퍼
      var len = Math.floor(ctx.sampleRate * 0.4);
      var buf = ctx.createBuffer(1, len, ctx.sampleRate);
      var d = buf.getChannelData(0);
      for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
      this.noiseBuf = buf;

      return ctx;
    },

    setVolume: function (v) {
      store.settings.volume = v;
      if (this.master) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
    },

    /** 첫 사용자 제스처에서 오디오 잠금 해제 */
    unlock: function () {
      var ctx = this.init();
      if (!ctx) return;
      if (ctx.state === 'suspended') ctx.resume();
      if (!this.unlocked) {
        this.unlocked = true;
        // 무음 버퍼 1회 재생 (모바일/웹뷰 잠금 해제)
        var b = ctx.createBuffer(1, 1, ctx.sampleRate);
        var s = ctx.createBufferSource();
        s.buffer = b;
        s.connect(ctx.destination);
        try { s.start(0); } catch (e) { /* ignore */ }
      }
    },

    freq: function (midi) { return 440 * Math.pow(2, (midi - 69) / 12); },

    /**
     * 옥타브(음높이)에 따라 배음을 고르는다 — 저음은 배음 풍부(작은 스피커에서도 또렷), 고음은 절제
     *  결과: [{k: 배음차수, a: 정규화된 세기}], 합이 1에 가깝게 RMS 정규화
     */
    partialsFor: function (midi, f) {
      var rel = Math.max(-4, Math.min(4, (midi - 60) / 12));   // C4 기준 옥타브 거리
      var p = 1.15 + ((rel + 4) / 8) * 1.5;                   // 저음 rolloff -1.15 → 고음 -2.65
      var maxK = rel < -1 ? 12 : 8;
      var list = [];
      for (var k = 1; k <= maxK; k++) {
        if (f * k > 10500) break;
        var a = Math.pow(k, -p);
        if (k === 2) a *= 1.25;
        else if (k === 3) a *= 1.1;
        list.push([k, a]);
      }
      // 초저음(A0~B2): 들리지 않는 기본음을 줄이고 2~4배음을 살려 작은 스피커에서도 음높이가 잡히게
      if (midi < 48 && list.length) {
        var baseKeep = 0.55 + 0.45 * (midi - 21) / 27;
        list[0][1] *= Math.max(0.5, Math.min(1, baseKeep));
        if (list[1]) list[1][1] *= 1.35;
        if (list[2]) list[2][1] *= 1.2;
      }
      var sumSq = 0;
      for (var i = 0; i < list.length; i++) sumSq += list[i][1] * list[i][1];
      var norm = 1 / Math.sqrt(sumSq || 1);
      for (var j = 0; j < list.length; j++) list[j][1] *= norm;
      return list;
    },

    /**
     * 피아노 한 음
     * @param midi  음높이
     * @param when  시작 시각(ctx.currentTime 기준)
     * @param vel   0~1
     * @param dur   초
     * @param opt   {muffled, lowpass, soft}
     */
    note: function (midi, when, vel, dur, opt) {
      var ctx = this.ctx;
      if (!ctx) return;
      opt = opt || {};
      var t0 = Math.max(when, ctx.currentTime + 0.001);
      var f = this.freq(midi);
      // 고음은 조금 작게, 초저음은 조금 크게(같은 세기로 들리도록)
      var gk = midi < 36 ? 1.18 : midi < 48 ? 1.08 : midi > 96 ? 0.78 : midi > 84 ? 0.88 : 1.0;
      var peak = 0.20 * (vel == null ? 1 : vel) * gk;
      // 저음은 길게 울리고 고음은 짧게 사라지도록
      var lowStretch = midi < 48 ? 1 + ((48 - midi) / 27) * 0.8 : 1;
      var highCut = midi > 84 ? 1 - ((midi - 84) / 24) * 0.45 : 1;
      var ring = Math.max(0.30, Math.min(5.0, Math.max(0.42, Math.min(3.2, dur * 1.1)) * lowStretch * highCut));

      var out = ctx.createGain();
      out.gain.setValueAtTime(0.0001, t0);
      out.gain.linearRampToValueAtTime(peak, t0 + 0.006);
      out.gain.exponentialRampToValueAtTime(peak * 0.34, t0 + Math.min(0.22, ring * 0.3));
      out.gain.exponentialRampToValueAtTime(0.0001, t0 + ring);

      var dest = out;
      if (opt.muffled) {
        var lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = opt.lowpass || 420;
        lp.Q.value = 0.6;
        out.connect(lp);
        lp.connect(this.bus);
      } else {
        out.connect(this.bus);
      }

      // 배음: 음높이에 따른 가변 배음 (저음 풍부 · 고음 절제)
      var partials = this.partialsFor(midi, f);
      var det = midi >= 84 ? 1.5 : 3;
      for (var i = 0; i < partials.length; i++) {
        var o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = f * partials[i][0];
        o.detune.value = i === 0 ? 0 : (i % 2 ? det : -det);
        var g = ctx.createGain();
        g.gain.value = partials[i][1];
        o.connect(g);
        g.connect(dest);
        o.start(t0);
        o.stop(t0 + ring + 0.05);
      }

      // 짧은 해머 어택 노이즈
      if (!opt.muffled && this.noiseBuf) {
        var ns = ctx.createBufferSource();
        ns.buffer = this.noiseBuf;
        var bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = Math.max(500, Math.min(4200, 1400 + Math.min(2600, f * 1.2)));
        bp.Q.value = 0.9;
        var ng = ctx.createGain();
        ng.gain.setValueAtTime(peak * (midi < 36 ? 0.3 : 0.45), t0);
        ng.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.045);
        ns.connect(bp); bp.connect(ng); ng.connect(this.bus);
        try { ns.start(t0); ns.stop(t0 + 0.06); } catch (e) { /* ignore */ }
      }
      return out;
    },

    /** 놓친 음: 먹먹한 작은 소리 */
    miss: function (midi, when) {
      this.note(midi, when, 0.30, 0.30, { muffled: true, lowpass: 380 });
    },

    /** 반주 코드 (베이스 + 화음) */
    chord: function (chordName, when, dur, vel) {
      var info = PR.chordNotes(chordName);
      var bassMidi = 36 + ((info.root % 12) + 12) % 12;   // C2 근처
      if (bassMidi < 40) bassMidi += 12;
      this.note(bassMidi, when, 0.55 * (vel || 1), dur * 1.05, {});
      var tones = info.intervals;
      var base = 48 + ((info.root % 12) + 12) % 12;       // C3 근처
      for (var i = 1; i < tones.length; i++) {
        var m = base + tones[i] - (tones[i] >= 12 ? 12 : 0);
        this.note(m, when + 0.006 * i, 0.24 * (vel || 1), dur * 0.9, {});
      }
    },

    /** 박자 나무 소리 */
    tick: function (when, vel) {
      var ctx = this.ctx;
      if (!ctx) return;
      var t0 = Math.max(when, ctx.currentTime + 0.001);
      var o = ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.setValueAtTime(1600, t0);
      var g = ctx.createGain();
      g.gain.setValueAtTime(0.085 * (vel == null ? 1 : vel), t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.05);
      o.connect(g); g.connect(this.bus);
      o.start(t0); o.stop(t0 + 0.07);
    }
  };

  /* ============================================================
     2. 곡 준비 (필터 + 레인 배치)
     ============================================================ */
  var MIN_GAP = { easy: 0.55, normal: 0.3, hard: 0 };

  function filterByDifficulty(notes, diff) {
    var gap = MIN_GAP[diff] || 0;
    if (!gap) return notes.slice();
    var out = [];
    var last = -1e9;
    for (var i = 0; i < notes.length; i++) {
      var n = notes[i];
      var sameBeat = Math.abs(n.beat - last) < 1e-9;
      // 쉬움은 단타만(화음 제거), 보통·도전은 동시타 유지
      if (n.beat - last >= gap - 1e-9 || (sameBeat && diff !== 'easy')) {
        out.push(n);
        last = n.beat;
      }
    }
    return out;
  }

  function assignLanes(notes, lanes) {
    var pitches = [];
    var seen = {};
    notes.forEach(function (n) { if (!seen[n.midi]) { seen[n.midi] = 1; pitches.push(n.midi); } });
    pitches.sort(function (a, b) { return a - b; });
    var n = pitches.length;
    var map = {};
    for (var i = 0; i < n; i++) {
      var lane = n === 1 ? Math.floor((lanes - 1) / 2)
        : Math.round(i * (lanes - 1) / (n - 1));
      map[pitches[i]] = Math.max(0, Math.min(lanes - 1, lane));
    }
    var out = notes.map(function (x) {
      return { beat: x.beat, dur: x.dur, midi: x.midi, lane: map[x.midi] };
    });
    // 같은 박에 겹치는 음(화음)은 서로 다른 레인으로 밀어 준다
    var groups = {};
    out.forEach(function (x) {
      var k = x.beat.toFixed(4);
      (groups[k] || (groups[k] = [])).push(x);
    });
    Object.keys(groups).forEach(function (k) {
      var list = groups[k];
      if (list.length < 2) return;
      list.sort(function (a, b) { return a.midi - b.midi; });
      var used = {};
      list.forEach(function (x) {
        var l = x.lane;
        if (used[l]) {
          for (var d = 1; d < lanes; d++) {
            if (l - d >= 0 && !used[l - d]) { l = l - d; break; }
            if (l + d < lanes && !used[l + d]) { l = l + d; break; }
          }
        }
        x.lane = l;
        used[l] = 1;
      });
    });
    out.sort(function (a, b) { return a.beat - b.beat || a.lane - b.lane; });
    return out;
  }

  /* ------------------------------------------------------------
     실제 건반 모드 — 곡 맞춤 가변 건반 범위
     · 곡이 실제로 쓰는 음역(minMidi~maxMidi)을 흰 건반 경계로 맞춘다
     · 음역이 좁은 쉬운 곡은 최소 도~높은 도(흰 8 + 검 5 = 한 옥타브)를 보장
     ------------------------------------------------------------ */
  function realKeyRange(notes) {
    var lo = 108, hi = 21;
    for (var i = 0; i < notes.length; i++) {
      var m = notes[i].midi;
      if (m < lo) lo = m;
      if (m > hi) hi = m;
    }
    if (lo > hi) { lo = 60; hi = 72; }
    lo = Math.max(21, Math.min(108, lo));
    hi = Math.max(21, Math.min(108, hi));
    while (isSharp(lo) && lo > 21) lo--;    // 시작은 흰 건반
    while (isSharp(hi) && hi < 108) hi++;   // 끝은 흰 건반
    function whites(a, b) {
      var c = 0;
      for (var x = a; x <= b; x++) if (!isSharp(x)) c++;
      return c;
    }
    // 최소 도~높은 도(흰 건반 8 + 검은 건반 5) 보장
    while (whites(lo, hi) < 8 && hi < 108) { hi++; while (isSharp(hi) && hi < 108) hi++; }
    while (whites(lo, hi) < 8 && lo > 21) { lo--; while (isSharp(lo) && lo > 21) lo--; }
    return { lo: lo, hi: hi };
  }

  /* ============================================================
     3. DOM 헬퍼
     ============================================================ */
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, html) {
    var d = document.createElement(tag);
    if (cls) d.className = cls;
    if (html != null) d.innerHTML = html;
    return d;
  }
  function hexA(hex, a) {
    var h = hex.replace('#', '');
    var r = parseInt(h.substr(0, 2), 16), g = parseInt(h.substr(2, 2), 16), b = parseInt(h.substr(4, 2), 16);
    return 'rgba(' + r + ',' + g + ',' + b + ',' + a + ')';
  }
  function fmt(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function noteLabel(midi) {
    if (store.settings.labels === 'letter') return PR.midiToName(midi).replace('-', '').replace('#', '♯');
    if (store.settings.labels === 'none') return '';
    return PR.midiToSolfege(midi);
  }

  /* ============================================================
     4. 화면 전환
     ============================================================ */
  var screens = {
    lobby: $('screen-lobby'),
    play: $('screen-play'),
    free: $('screen-free')
  };
  var current = 'lobby';
  function setScreen(name) {
    current = name;
    Object.keys(screens).forEach(function (k) {
      screens[k].classList.toggle('active', k === name);
    });
  }

  /* ============================================================
     5. 로비
     ============================================================ */
  var lobbyLevel = 'all';
  var grid = $('songGrid');

  function starsOf(songId) {
    var b = store.best[songId];
    return b ? b.stars : 0;
  }

  function renderLobby() {
    grid.innerHTML = '';
    var list = PR.songs.filter(function (s) {
      return lobbyLevel === 'all' || s.level === lobbyLevel;
    });
    $('songCount').textContent = PR.songs.length;
    list.forEach(function (s) {
      var best = store.best[s.id];
      var card = el('button', 'song-card');
      card.style.setProperty('--c', LEVEL_TONE[s.level]);
      card.setAttribute('data-song', s.id);
      var starHtml = '';
      var st = best ? best.stars : 0;
      for (var i = 0; i < 3; i++) starHtml += '<i class="' + (i < st ? 'on' : '') + '">★</i>';
      card.innerHTML =
        '<div class="card-top">' +
        '<span class="card-emoji">' + s.emoji + '</span>' +
        '<span class="card-title">' + s.title + '</span>' +
        '</div>' +
        '<div class="card-composer">' + s.composer +
          (best ? ' · 최고 ' + fmt(best.score) + '점' : '') + '</div>' +
        '<div class="card-foot">' +
        '<span class="badge ' + s.level + '">' + LEVEL_LABEL[s.level] + '</span>' +
        '<span class="card-bpm">BPM ' + s.bpm + '</span>' +
        '<span class="card-best">' + starHtml + '</span>' +
        '</div>';
      card.addEventListener('click', function () { startSong(s); });
      grid.appendChild(card);
    });
  }

  Array.prototype.forEach.call($('filters').children, function (btn) {
    btn.addEventListener('click', function () {
      lobbyLevel = btn.getAttribute('data-level');
      Array.prototype.forEach.call($('filters').children, function (b) {
        b.classList.toggle('on', b === btn);
      });
      renderLobby();
    });
  });

  /** 칩 그룹 공통 처리 */
  function chipGroup(rootId, key, cast, onChange) {
    var root = $(rootId);
    if (!root) return;
    var val = store.settings[key];
    Array.prototype.forEach.call(root.children, function (b) {
      var v = b.getAttribute('data-v');
      b.classList.toggle('on', String(v) === String(val));
      b.addEventListener('click', function () {
        Array.prototype.forEach.call(root.children, function (x) { x.classList.toggle('on', x === b); });
        store.settings[key] = cast ? cast(v) : v;
        saveStore();
        if (onChange) onChange(store.settings[key]);
      });
    });
  }
  function syncChips(rootId, val) {
    var root = $(rootId);
    if (!root) return;
    Array.prototype.forEach.call(root.children, function (b) {
      b.classList.toggle('on', String(b.getAttribute('data-v')) === String(val));
    });
  }

  chipGroup('speedChips', 'speed', parseFloat);
  /** 건반 선택 값: 'real' (실제 건반) | 4 | 5 */
  function castLanes(v) { return v === 'real' ? 'real' : parseInt(v, 10); }
  chipGroup('laneChips', 'lanes', castLanes, function (v) { syncChips('laneChips2', v); });
  chipGroup('diffChips', 'difficulty');

  /* ============================================================
     6. 게임 상태
     ============================================================ */
  var G = {
    song: null,
    notes: [],
    secPerBeat: 0.5,
    startTime: 0,
    running: false,
    paused: false,
    finished: false,
    raf: 0,
    score: 0,
    combo: 0,
    maxCombo: 0,
    counts: { perfect: 0, great: 0, good: 0, miss: 0 },
    accSum: 0,
    judged: 0,
    total: 0,
    nextChord: 0,
    nextTick: 0,
    lastJudge: '',
    lastJudgeAt: 0,
    realMode: false,
    real: null,
    drawnRects: []
  };

  var WINDOW_MS = { perfect: 90, great: 160, good: 220 };

  var playArea = $('playArea');
  var canvas = $('fg');
  var cctx = canvas.getContext('2d');
  var keysEl = $('keys');
  var playDock = $('playDock');
  var cw = 0, ch = 0;
  var keyEls = [];
  var particles = [];
  var laneFlash = [0, 0, 0, 0, 0];
  var REAL_BLACK_RATIO = 0.60;    // 검은 건반 폭 = 흰 건반 폭 × 0.60 (DOM·캔버스 공통)
  var realActive = new Map();     // pointerId -> midi (실제 건반 모드)
  var realCount = {};             // midi -> 누르고 있는 손가락 수
  var realFlash = {};             // midi -> 판정 패드 빛 0..1

  function resizeCanvas() {
    // clientWidth/Height: 화면 전환 transform(scale)에 영향받지 않는 레이아웃 크기 (DOM 건반과 1:1)
    var w = playArea.clientWidth, h = playArea.clientHeight;
    if (!w || !h) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    cw = w;
    ch = h;
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
    cctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  if (window.ResizeObserver) {
    new ResizeObserver(resizeCanvas).observe(playArea);
  }
  window.addEventListener('resize', function () { resizeCanvas(); });

  /* ---------------- 건반 UI ---------------- */
  // 흰 건반 C D E F (G) 배열에서 검은 건반(♯)이 앉는 경계 (레인 i 와 i+1 사이)
  var BLACK_AT = { 4: [0, 1], 5: [0, 1, 3] };

  function buildKeys() {
    var lanes = store.settings.lanes;
    if (lanes === 'real') { buildRealKeys(); return; }
    keysEl.classList.remove('is-real', 'pkeys');
    playDock.classList.remove('is-real');
    keysEl.innerHTML = '';
    keyEls = [];
    var row = el('div', 'key-row');
    var hints = KEY_HINT[lanes] || KEY_HINT[4];
    for (var i = 0; i < lanes; i++) {
      var k = el('div', 'key');
      k.setAttribute('data-lane', String(i));
      k.appendChild(el('span', 'key-glow'));
      k.appendChild(el('span', 'key-key', hints[i] || ''));
      k.appendChild(el('span', 'key-dot'));
      row.appendChild(k);
      keyEls.push(k);
      bindKeyPointer(k, i);
    }
    // 장식용 입체 검은 건반 — pointer-events:none 이라 터치는 흰 건반 히트박스가 그대로 받는다
    var blacks = BLACK_AT[lanes] || BLACK_AT[4];
    for (var b = 0; b < blacks.length; b++) {
      var d = el('div', 'key-deco');
      d.setAttribute('aria-hidden', 'true');
      d.style.left = ((blacks[b] + 1) / lanes * 100) + '%';
      d.style.width = (100 / lanes * 0.52) + '%';
      d.style.transform = 'translateX(-50%)';
      row.appendChild(d);
    }
    keysEl.appendChild(row);
  }

  /** 실제 건반 모드 — 곡이 쓰는 음역만큼 실제 흰/검은 건반을 가변으로 만든다 */
  function buildRealKeys() {
    var range = realKeyRange(G.notes);
    var whites = [], blacks = [];
    for (var m = range.lo; m <= range.hi; m++) {
      if (isSharp(m)) blacks.push(m); else whites.push(m);
    }
    var nW = whites.length;
    G.real = { lo: range.lo, hi: range.hi, whites: whites, blacks: blacks, nW: nW };

    keysEl.innerHTML = '';
    keyEls = [];
    keysEl.classList.add('is-real', 'pkeys');
    playDock.classList.add('is-real');

    var row = el('div', 'key-row real-row');
    whites.forEach(function (midi, i) {
      var k = el('div', 'key white rkey');
      k.setAttribute('data-midi', String(midi));
      k.setAttribute('data-white-index', String(i));
      if (midi === 60) k.classList.add('c4');
      k.appendChild(el('span', 'key-glow'));
      var lbl = realKeyLabel(midi);
      if (!lbl) k.classList.add('no-label');
      k.appendChild(el('span', 'key-label', lbl));
      bindRealPointer(k, midi);
      row.appendChild(k);
      keyEls.push(k);
    });
    keysEl.appendChild(row);

    // 검은 건반은 흰 건반 위 실제 레이어의 진짜 터치 대상
    var blackBed = el('div', 'black-bed');
    var bw = 100 / nW * REAL_BLACK_RATIO;
    blacks.forEach(function (midi) {
      var k = el('div', 'key black rkey');
      k.setAttribute('data-midi', String(midi));
      var li = whites.indexOf(midi - 1);
      k.style.left = ((li + 1) * 100 / nW - bw / 2) + '%';
      k.style.width = bw + '%';
      var lbl = realKeyLabel(midi);
      if (!lbl) k.classList.add('no-label');
      k.appendChild(el('span', 'key-label', lbl));
      bindRealPointer(k, midi);
      blackBed.appendChild(k);
      keyEls.push(k);
    });
    keysEl.appendChild(blackBed);
  }

  /** 실제 건반 위 이름 — 흰 건반은 옥타브까지(도4 / C4), 좁은 검은 건반은 이름만(도♯ / C♯) */
  function realKeyLabel(midi) {
    var mode = store.settings.labels;
    if (mode === 'none') return '';
    if (mode === 'letter') {
      var nm = PR.midiToName(midi).replace('#', '♯');
      return isSharp(midi) ? nm.replace(/\d+$/, '') : nm;
    }
    var sol = PR.midiToSolfege(midi);
    return isSharp(midi) ? sol : sol + (Math.floor(midi / 12) - 1);
  }

  function realNodeFor(midi) {
    return keysEl.querySelector('.rkey[data-midi="' + midi + '"]');
  }
  function realDown(midi, node) {
    realCount[midi] = (realCount[midi] || 0) + 1;
    if (!node) node = realNodeFor(midi);
    if (node) node.classList.add('active');
    onKeyDown(midi);
  }
  function realUp(midi) {
    realCount[midi] = Math.max(0, (realCount[midi] || 0) - 1);
    if (realCount[midi] === 0) {
      var node = realNodeFor(midi);
      if (node) node.classList.remove('active');
    }
  }
  function bindRealPointer(node, midi) {
    node.addEventListener('pointerdown', function (e) {
      if (e.button != null && e.button > 0) return;
      e.preventDefault();
      if (realActive.has(e.pointerId)) return;
      realActive.set(e.pointerId, midi);
      try { node.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      Audio2.unlock();
      realDown(midi, node);
    }, { passive: false });
    function up(e) {
      if (realActive.get(e.pointerId) !== midi) return;
      realActive.delete(e.pointerId);
      realUp(midi);
    }
    node.addEventListener('pointerup', up);
    node.addEventListener('pointercancel', up);
    node.addEventListener('lostpointercapture', up);
  }

  var activePtr = new Map();     // pointerId -> lane
  var lanePtrCount = [0, 0, 0, 0, 0];

  function clearInputs() {
    activePtr.clear();
    for (var i = 0; i < lanePtrCount.length; i++) lanePtrCount[i] = 0;
    keyEls.forEach(function (k) { k.classList.remove('active'); });
    realActive.clear();
    realCount = {};
    var act = keysEl.querySelectorAll('.rkey.active');
    for (var j = 0; j < act.length; j++) act[j].classList.remove('active');
    keyDown.flush();
  }

  function pressLane(lane) {
    lanePtrCount[lane]++;
    if (lanePtrCount[lane] === 1) {
      var k = keyEls[lane];
      if (k) k.classList.add('active');
      onLaneDown(lane);
    }
  }
  function releaseLane(lane) {
    lanePtrCount[lane] = Math.max(0, lanePtrCount[lane] - 1);
    if (lanePtrCount[lane] === 0) {
      var k = keyEls[lane];
      if (k) k.classList.remove('active');
    }
  }

  function bindKeyPointer(node, lane) {
    node.addEventListener('pointerdown', function (e) {
      if (e.button != null && e.button > 0) return;
      e.preventDefault();
      if (activePtr.has(e.pointerId)) return;
      activePtr.set(e.pointerId, lane);
      try { node.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      Audio2.unlock();
      pressLane(lane);
    }, { passive: false });

    function up(e) {
      var l = activePtr.get(e.pointerId);
      if (l == null) return;
      activePtr.delete(e.pointerId);
      releaseLane(l);
    }
    node.addEventListener('pointerup', up);
    node.addEventListener('pointercancel', up);
    node.addEventListener('lostpointercapture', up);
    // 지나가다 떼는 경우까지 안전하게
    node.addEventListener('pointerleave', function (e) {
      if (activePtr.get(e.pointerId) === lane && e.pointerType !== 'touch') up(e);
    });
  }

  window.addEventListener('pointerup', function (e) {
    var l = activePtr.get(e.pointerId);
    if (l != null) { activePtr.delete(e.pointerId); releaseLane(l); }
    var rm = realActive.get(e.pointerId);
    if (rm != null) { realActive.delete(e.pointerId); realUp(rm); }
  });
  window.addEventListener('pointercancel', function (e) {
    var l = activePtr.get(e.pointerId);
    if (l != null) { activePtr.delete(e.pointerId); releaseLane(l); }
    var rm = realActive.get(e.pointerId);
    if (rm != null) { realActive.delete(e.pointerId); realUp(rm); }
  });

  /* ---------------- 키보드 ---------------- */
  var keyDown = {
    map: {},
    has: function (k) { return !!this.map[k]; },
    add: function (k) { this.map[k] = 1; },
    remove: function (k) { delete this.map[k]; },
    flush: function () { this.map = {}; }
  };

  function keyMapFor(lanes) {
    if (lanes === 5) return { d: 0, f: 1, ' ': 2, j: 3, k: 4 };
    return { d: 0, f: 1, j: 2, k: 3 };
  }

  window.addEventListener('keydown', function (e) {
    if (current === 'free') return;              // 자유연주는 자체 처리
    if (current !== 'play') return;
    if (store.settings.lanes === 'real') return; // 실제 건반 모드는 터치로 연주
    var k = e.key === ' ' ? ' ' : e.key.toLowerCase();
    var map = keyMapFor(store.settings.lanes);
    if (!(k in map)) return;
    e.preventDefault();
    if (e.repeat || keyDown.has(k)) return;
    keyDown.add(k);
    Audio2.unlock();
    pressLane(map[k]);
  });
  window.addEventListener('keyup', function (e) {
    if (current !== 'play') return;
    if (store.settings.lanes === 'real') return;
    var k = e.key === ' ' ? ' ' : e.key.toLowerCase();
    var map = keyMapFor(store.settings.lanes);
    if (!(k in map)) return;
    if (!keyDown.has(k)) return;
    keyDown.remove(k);
    releaseLane(map[k]);
  });

  /* ============================================================
     7. 게임 시작 / 정지
     ============================================================ */
  function startSong(song) {
    Audio2.unlock();
    if (!Audio2.ctx) {
      alert('이 브라우저에서는 소리를 낼 수 없어요. ㅠㅠ');
      return;
    }
    G.song = song;
    G.secPerBeat = 60 / (song.bpm * store.settings.speed);
    var realMode = store.settings.lanes === 'real';
    G.realMode = realMode;
    G.real = null;
    G.drawnRects = [];
    var filtered = filterByDifficulty(song.notes, store.settings.difficulty);
    if (realMode) {
      // 실제 건반: 음높이(midi)가 곧 건반 — 레인 배치 없이 원곡 음을 그대로 떨어뜨린다
      G.notes = filtered.map(function (x) { return { beat: x.beat, dur: x.dur, midi: x.midi, lane: 0 }; });
    } else {
      G.notes = assignLanes(filtered, store.settings.lanes);
    }
    G.notes.forEach(function (n) { n.t = n.beat * G.secPerBeat; n.hit = false; n.missed = false; });
    // 같은 박에 두 음 이상 = 화음(골드 엣지 강조 노트)
    var beatCount = {};
    G.notes.forEach(function (n) { var k = n.beat.toFixed(4); beatCount[k] = (beatCount[k] || 0) + 1; });
    G.notes.forEach(function (n) { n.chord = beatCount[n.beat.toFixed(4)] > 1; });

    G.total = G.notes.length;
    G.judged = 0;
    G.score = 0;
    G.combo = 0;
    G.maxCombo = 0;
    G.counts = { perfect: 0, great: 0, good: 0, miss: 0 };
    G.accSum = 0;
    G.nextChord = 0;
    G.nextTick = 0;
    G.finished = false;
    G.paused = false;
    G.running = true;
    particles = [];
    laneFlash = [0, 0, 0, 0, 0];
    realFlash = {};

    setScreen('play');
    buildKeys();
    resizeCanvas();

    $('hudTitle').innerHTML = '<span class="hud-emoji">' + song.emoji + '</span>' + song.title;
    $('hudMeta').textContent = 'BPM ' + song.bpm + ' · ' + LEVEL_LABEL[song.level] +
      ' · ' + (realMode
        ? ('실제 건반 ' + PR.midiToName(G.real.lo).replace('#', '♯') + '~' + PR.midiToName(G.real.hi).replace('#', '♯'))
        : (store.settings.lanes + '레인'));
    $('hudScore').textContent = '0';
    $('comboNum').textContent = '0';
    $('comboBox').classList.remove('show');
    $('progressBar').style.width = '0%';
    hideOverlay('pauseOverlay');
    hideOverlay('resultOverlay');

    var lead = Math.min(3.0, Math.max(1.7, 3 * G.secPerBeat));
    var now = Audio2.ctx.currentTime;
    G.startTime = now + lead;
    G.lead = lead;

    // 카운트다운 박자 소리
    for (var i = 3; i >= 1; i--) {
      Audio2.tick(G.startTime - i * lead / 3, i === 1 ? 1.5 : 1);
    }
    showCountdown(3);
    G.cdShown = 3;

    cancelAnimationFrame(G.raf);
    G.raf = requestAnimationFrame(loop);
  }

  function stopSong() {
    G.running = false;
    G.paused = false;
    cancelAnimationFrame(G.raf);
    clearInputs();
    $('comboBox').classList.remove('show');
    $('countdown').classList.remove('show');
  }

  var cdEl = $('countdown');
  function showCountdown(n) {
    cdEl.textContent = n > 0 ? String(n) : '시작!';
    cdEl.classList.add('show');
    cdEl.classList.remove('tick');
    void cdEl.offsetWidth;
    cdEl.classList.add('tick');
  }

  /* ---------------- 메인 루프 ---------------- */
  function loop() {
    if (!G.running) return;
    G.raf = requestAnimationFrame(loop);
    var now = Audio2.ctx.currentTime;
    var offsetSec = store.settings.offset / 1000;
    var rawBeat = (now - G.startTime) / G.secPerBeat;      // 반주용 (오디오 절대시간)
    var judgeBeat = rawBeat - offsetSec / G.secPerBeat;    // 판정·그림용
    G.lastRawBeat = rawBeat;
    G.lastJudgeBeat = judgeBeat;

    // 카운트다운 (곡 시계 기준으로 숨김 시점도 결정 → 타이머 지연에 안전)
    var rem = G.startTime - now;
    if (rem > 0) {
      var n = Math.ceil(rem / (G.lead / 3));
      if (n !== G.cdShown) { G.cdShown = n; showCountdown(n); }
    } else {
      if (G.cdShown !== 0) { G.cdShown = 0; showCountdown(0); }
      else if (-rem > 0.42 && cdEl.classList.contains('show')) cdEl.classList.remove('show');
    }

    scheduleAudio(rawBeat);

    // 놓친 음 처리
    var judgeSec = judgeBeat * G.secPerBeat;
    for (var i = 0; i < G.notes.length; i++) {
      var n = G.notes[i];
      if (n.hit || n.missed) continue;
      if (judgeSec - n.t > WINDOW_MS.good / 1000) {
        n.missed = true;
        G.counts.miss++;
        G.judged++;
        G.combo = 0;
        G.lastJudge = 'miss';
        Audio2.miss(n.midi, now);
        showJudge('miss', n.lane);
        updateCombo();
      }
    }

    draw(judgeBeat);

    // 진행 바
    var prog = Math.max(0, Math.min(1, rawBeat / G.song.lengthBeats));
    $('progressBar').style.width = (prog * 100).toFixed(1) + '%';

    // 끝났는지
    if (G.judged >= G.total && !G.finished) {
      G.finished = true;
      G.finishAt = now + 1.1;
    }
    if (G.finished && now > G.finishAt) {
      stopSong();
      showResult();
    }
  }

  /* ---------------- 반주 스케줄러 ---------------- */
  function scheduleAudio(rawBeat) {
    var ctx = Audio2.ctx;
    var look = 0.6 / G.secPerBeat; // 0.6초 앞까지 예약
    var chords = G.song.chordList;
    var until = rawBeat + look;

    while (G.nextChord < chords.length && chords[G.nextChord].beat <= until) {
      var c = chords[G.nextChord];
      var when = G.startTime + c.beat * G.secPerBeat;
      if (when > ctx.currentTime - 0.02) {
        Audio2.chord(c.name, when, c.dur * G.secPerBeat, 0.9);
      }
      G.nextChord++;
    }

    if (store.settings.metronome) {
      var endBeat = G.song.lengthBeats;
      while (G.nextTick <= endBeat && G.nextTick <= until) {
        var w = G.startTime + G.nextTick * G.secPerBeat;
        if (w > ctx.currentTime - 0.02) {
          Audio2.tick(w, G.nextTick % G.song.barLen === 0 ? 1.0 : 0.5);
        }
        G.nextTick++;
      }
    }
  }

  /* ---------------- 판정 ---------------- */
  function judgeFor(absMs) {
    if (absMs <= WINDOW_MS.perfect) return 'perfect';
    if (absMs <= WINDOW_MS.great) return 'great';
    if (absMs <= WINDOW_MS.good) return 'good';
    return null;
  }

  function onLaneDown(lane) {
    if (!G.running || G.paused || !Audio2.ctx) return;
    var now = Audio2.ctx.currentTime;
    var judgeSec = (now - G.startTime) - store.settings.offset / 1000;

    var best = -1;
    var bestAbs = 1e9;
    for (var i = 0; i < G.notes.length; i++) {
      var n = G.notes[i];
      if (n.hit || n.missed || n.lane !== lane) continue;
      var d = Math.abs(judgeSec - n.t);
      if (d < bestAbs && d <= WINDOW_MS.good / 1000) { bestAbs = d; best = i; }
    }

    if (best < 0) {
      // 빈 터치 — 아주 작게 옆 음을 살짝
      var near = null;
      for (var j = 0; j < G.notes.length; j++) {
        var m = G.notes[j];
        if (m.lane === lane) { near = m; break; }
      }
      if (near) Audio2.note(near.midi, now, 0.18, 0.25, { muffled: true, lowpass: 900 });
      return;
    }

    hitNote(G.notes[best], judgeSec, now, lane);
  }

  /** 실제 건반 모드 판정 — 누른 건반의 음높이(midi)와 같은 떨어지는 노트를 찾는다 */
  function onKeyDown(midi) {
    if (!G.running || G.paused || !Audio2.ctx) return;
    var now = Audio2.ctx.currentTime;
    var judgeSec = (now - G.startTime) - store.settings.offset / 1000;

    var best = -1;
    var bestAbs = 1e9;
    for (var i = 0; i < G.notes.length; i++) {
      var n = G.notes[i];
      if (n.hit || n.missed || n.midi !== midi) continue;
      var d = Math.abs(judgeSec - n.t);
      if (d < bestAbs && d <= WINDOW_MS.good / 1000) { bestAbs = d; best = i; }
    }

    if (best < 0) {
      // 곡이 쓰지 않는 건반이라도 실제 피아노처럼 잔잔하게 울린다
      Audio2.note(midi, now, 0.42, 0.5, {});
      return;
    }

    hitNote(G.notes[best], judgeSec, now, null);
  }

  /** 판정 성공 공통 처리 — lane 인자가 null이면 실제 건반 모드 */
  function hitNote(note, judgeSec, now, lane) {
    var absMs = Math.abs(judgeSec - note.t) * 1000;
    var res = judgeFor(absMs) || 'good';
    note.hit = true;
    note.hitAt = now;
    G.judged++;

    var pts = { perfect: 1000, great: 700, good: 350 }[res];
    var accVal = { perfect: 1, great: 0.65, good: 0.3 }[res];

    G.combo++;
    G.maxCombo = Math.max(G.maxCombo, G.combo);
    var mult = 1 + Math.min(G.combo, 20) * 0.02;
    G.score += Math.round(pts * mult);
    G.accSum += accVal;
    G.counts[res]++;

    // 음 하나 크게 — 직접 연주하는 손맛
    var vel = res === 'perfect' ? 1 : res === 'great' ? 0.86 : 0.7;
    Audio2.note(note.midi, now, vel, Math.max(0.35, note.dur * G.secPerBeat * 1.2), {});

    if (lane != null) {
      laneFlash[lane] = 1;
      spawnParticles(lane, res);
    } else {
      realFlash[note.midi] = 1;
      var rb = realKeyBox(note.midi);
      if (rb) spawnParticlesAt(rb.cx, rb.w, res);
    }
    showJudge(res, note.lane);
    $('hudScore').textContent = fmt(G.score);
    updateCombo();
  }

  function updateCombo() {
    var box = $('comboBox');
    $('comboNum').textContent = G.combo;
    box.classList.toggle('show', G.combo >= 3);
  }

  var judgeEl = $('judgeBox');
  var judgeTimer = 0;
  function showJudge(kind, lane) {
    var text = { perfect: 'PERFECT!', great: 'GREAT!', good: 'GOOD!', miss: 'MISS' }[kind];
    judgeEl.textContent = text;
    judgeEl.className = 'judge-box pop ' + kind;
    judgeEl.style.paddingLeft = '';
    clearTimeout(judgeTimer);
    judgeTimer = setTimeout(function () { judgeEl.className = 'judge-box'; }, 520);
  }

  /* ---------------- 파티클 ---------------- */
  function spawnParticlesAt(x, w, res) {
    var y = ch - 14;
    var count = res === 'perfect' ? 16 : res === 'great' ? 10 : 6;
    for (var i = 0; i < count; i++) {
      var a = -Math.PI / 2 + (Math.random() - 0.5) * 2.4;
      var sp = 110 + Math.random() * (res === 'perfect' ? 260 : 180);
      particles.push({
        x: x + (Math.random() - 0.5) * w * 0.5,
        y: y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life: 1,
        size: 2.5 + Math.random() * (res === 'perfect' ? 5 : 3.5),
        color: SPARK_COLORS[(Math.random() * SPARK_COLORS.length) | 0],
        star: Math.random() < (res === 'perfect' ? 0.5 : 0.3)
      });
    }
  }
  function spawnParticles(lane, res) {
    var lanes = store.settings.lanes;
    var lw = cw / lanes;
    spawnParticlesAt(lw * (lane + 0.5), lw, res);
  }

  /* ---------------- 그리기 ---------------- */
  /** 실제 건반 모드 — 해당 MIDI 건반의 캔버스 X좌표/폭 (DOM 건반과 1:1) */
  function realKeyBox(midi) {
    var R = G.real;
    if (!R || !cw) return null;
    var lw = cw / R.nW;
    if (!isSharp(midi)) {
      var i = R.whites.indexOf(midi);
      if (i < 0) i = 0;
      return { x0: i * lw, x1: (i + 1) * lw, w: lw, cx: (i + 0.5) * lw, white: true };
    }
    var li = R.whites.indexOf(midi - 1);
    if (li < 0) li = 0;
    var bw = lw * REAL_BLACK_RATIO;
    var cx = (li + 1) * lw;
    return { x0: cx - bw / 2, x1: cx + bw / 2, w: bw, cx: cx, white: false };
  }

  function draw(judgeBeat) {
    if (G.realMode) { drawReal(judgeBeat); return; }
    drawLanes(judgeBeat);
  }

  /** 실제 건반 모드 그리기 — 곡 음역에 맞춘 진짜 건반 위로 노트가 그 건반 폭 그대로 떨어진다 */
  function drawReal(judgeBeat) {
    if (!cw || !ch) { resizeCanvas(); return; }
    var R = G.real;
    if (!R) return;
    var W = cw, H = ch;
    var nW = R.nW;
    var lw = W / nW;
    var judgeY = H - 8;
    var travelBeats = 4;
    var travelSec = travelBeats * G.secPerBeat;
    var dist = judgeY + 90;

    cctx.clearRect(0, 0, W, H);

    // 1) 매트 블랙 에보니 바탕
    var base = cctx.createLinearGradient(0, 0, 0, H);
    base.addColorStop(0, PAL.ebonyLo);
    base.addColorStop(0.45, PAL.ebony);
    base.addColorStop(1, '#0E0E11');
    cctx.fillStyle = base;
    cctx.fillRect(0, 0, W, H);

    // 2) 흰 건반 열 — 은은한 명암 차이 + 수직 구분선 + 판정선 위 화이트 반사
    for (var i = 0; i < nW; i++) {
      var x = i * lw;
      if (i % 2 === 1) {
        cctx.fillStyle = 'rgba(255,255,255,0.018)';
        cctx.fillRect(x, 0, lw, H);
      }
      var rg = cctx.createLinearGradient(0, judgeY - 90, 0, judgeY);
      rg.addColorStop(0, 'rgba(250,249,246,0)');
      rg.addColorStop(1, 'rgba(250,249,246,0.06)');
      cctx.fillStyle = rg;
      cctx.fillRect(x, judgeY - 90, lw, 90);
      if (i > 0) {
        cctx.fillStyle = 'rgba(255,255,255,0.085)';
        cctx.fillRect(x - 0.5, 0, 1, H);
      }
    }
    cctx.fillStyle = 'rgba(255,255,255,0.06)';
    cctx.fillRect(0, 0, 1, H);
    cctx.fillRect(W - 1, 0, 1, H);

    // 2b) 검은 건반 열 — 살짝 더 어두운 칼럼
    for (var b = 0; b < R.blacks.length; b++) {
      var bkb = realKeyBox(R.blacks[b]);
      cctx.fillStyle = 'rgba(0,0,0,0.26)';
      cctx.fillRect(bkb.x0, 0, bkb.w, H);
      cctx.fillStyle = 'rgba(255,255,255,0.05)';
      cctx.fillRect(bkb.x0 - 0.5, 0, 1, H);
      cctx.fillRect(bkb.x1 - 0.5, 0, 1, H);
    }

    // 3) 박자 안내선 — 얇은 화이트, 마디선은 옅은 골드
    var beatStart = Math.floor(judgeBeat);
    for (var bb = beatStart; bb <= judgeBeat + travelBeats + 0.01; bb++) {
      var rel = bb - judgeBeat;
      if (rel < 0) continue;
      var ly = judgeY - (rel / travelBeats) * dist;
      if (ly < -2 || ly > judgeY) continue;
      var isBar = bb % G.song.barLen === 0;
      var fade = 1 - rel / (travelBeats + 1.2);
      if (isBar) {
        cctx.fillStyle = 'rgba(229,193,88,' + (0.20 * fade).toFixed(3) + ')';
        cctx.fillRect(0, ly - 0.5, W, 1.5);
      } else {
        cctx.fillStyle = 'rgba(255,255,255,' + (0.075 * fade).toFixed(3) + ')';
        cctx.fillRect(0, ly - 0.5, W, 1);
      }
    }

    // 4) 골드 판정선
    var glowBand = cctx.createLinearGradient(0, judgeY - 30, 0, judgeY + 4);
    glowBand.addColorStop(0, 'rgba(212,175,55,0)');
    glowBand.addColorStop(0.75, 'rgba(212,175,55,0.16)');
    glowBand.addColorStop(1, 'rgba(229,193,88,0.38)');
    cctx.fillStyle = glowBand;
    cctx.fillRect(0, judgeY - 30, W, 34);

    cctx.save();
    cctx.shadowColor = 'rgba(229,193,88,0.75)';
    cctx.shadowBlur = 14;
    var lg = cctx.createLinearGradient(0, 0, W, 0);
    lg.addColorStop(0, '#7C6216');
    lg.addColorStop(0.18, '#D4AF37');
    lg.addColorStop(0.5, '#F7E9B5');
    lg.addColorStop(0.82, '#D4AF37');
    lg.addColorStop(1, '#7C6216');
    cctx.fillStyle = lg;
    cctx.fillRect(0, judgeY - 2, W, 4);
    cctx.restore();
    cctx.fillStyle = 'rgba(255,255,255,0.55)';
    cctx.fillRect(0, judgeY - 2, W, 1);

    // 건반별 판정 패드 빛 + 흰 건반 다이아 마커
    for (var k = 0; k < R.whites.length; k++) {
      var wm = R.whites[k];
      var wb = realKeyBox(wm);
      paintRealFlash(wm, wb, judgeY);
      cctx.fillStyle = 'rgba(229,193,88,0.75)';
      diamond(cctx, wb.cx, judgeY, 4, 4);
      cctx.fill();
    }
    for (var bk = 0; bk < R.blacks.length; bk++) {
      paintRealFlash(R.blacks[bk], realKeyBox(R.blacks[bk]), judgeY);
    }

    // 5) 위쪽 사라짐 페이드 (에보니)
    var tf = cctx.createLinearGradient(0, 0, 0, 76);
    tf.addColorStop(0, 'rgba(11,11,14,0.96)');
    tf.addColorStop(1, 'rgba(11,11,14,0)');
    cctx.fillStyle = tf;
    cctx.fillRect(0, 0, W, 76);

    // 6) 노트 — 흰 건반 노트(아이보리) → 검은 건반 노트(다크 차콜 + 골드) 순으로 겹쳐 그린다
    var labels = store.settings.labels !== 'none';
    var fontFamily = getComputedStyle(document.body).fontFamily;
    cctx.textAlign = 'center';
    cctx.textBaseline = 'middle';
    G.drawnRects = [];
    for (var pass = 0; pass < 2; pass++) {
      var wantSharp = pass === 1;
      for (var n = 0; n < G.notes.length; n++) {
        var note = G.notes[n];
        if (isSharp(note.midi) !== wantSharp) continue;
        if (note.hit && note.hitAt && Audio2.ctx.currentTime - note.hitAt > 0.16) continue;
        var dt = note.t - judgeBeat * G.secPerBeat;
        var y = judgeY - (dt / travelSec) * dist;
        var hgt = Math.max(32, Math.min(60, 30 + note.dur * G.secPerBeat * 42));
        if (y < -hgt - 20 || y > H + 20) continue;
        var kb = realKeyBox(note.midi);
        if (!kb) continue;
        var nw, nx0, rad;
        if (wantSharp) {
          nx0 = kb.x0; nw = kb.w; rad = 9;
        } else {
          var pad = Math.max(3, Math.min(6, lw * 0.05));
          nx0 = kb.x0 + pad; nw = kb.w - pad * 2; rad = 10;
        }
        var top = y - hgt / 2;
        G.drawnRects.push({ midi: note.midi, white: !wantSharp, x0: nx0, x1: nx0 + nw, y: y, top: top, hgt: hgt });

        if (wantSharp) {
          // 검은 건반 노트 — 다크 차콜 + 골드 테두리
          cctx.fillStyle = 'rgba(0,0,0,0.6)';
          roundRect(cctx, nx0 + 2, top + 5, nw, hgt, rad);
          cctx.fill();

          var bg = cctx.createLinearGradient(0, top, 0, top + hgt);
          bg.addColorStop(0, '#5A5C68');
          bg.addColorStop(0.18, '#3B3D47');
          bg.addColorStop(0.56, '#23242B');
          bg.addColorStop(0.88, '#151519');
          bg.addColorStop(1, '#0B0B0E');
          cctx.fillStyle = bg;
          roundRect(cctx, nx0, top, nw, hgt, rad);
          cctx.fill();

          cctx.fillStyle = 'rgba(255,255,255,0.30)';
          roundRect(cctx, nx0 + 4, top + 3, nw - 8, Math.min(4, hgt * 0.16), 2);
          cctx.fill();

          cctx.save();
          cctx.shadowColor = 'rgba(229,193,88,' + (note.chord ? '0.9' : '0.55') + ')';
          cctx.shadowBlur = note.chord ? 14 : 8;
          cctx.strokeStyle = note.chord ? PAL.goldP : PAL.goldL;
          cctx.lineWidth = note.chord ? 2.8 : 2.2;
          roundRect(cctx, nx0 + 1.2, top + 1.2, nw - 2.4, hgt - 2.4, rad - 1);
          cctx.stroke();
          cctx.restore();
          if (note.chord) {
            cctx.strokeStyle = 'rgba(244,227,168,0.5)';
            cctx.lineWidth = 1;
            roundRect(cctx, nx0 + 4.5, top + 4.5, nw - 9, hgt - 9, rad - 3);
            cctx.stroke();
          }

          if (labels) {
            var lbk = noteLabel(note.midi);
            if (lbk) {
              cctx.font = '900 ' + Math.round(Math.min(18, hgt * 0.5, nw * 0.44)) + 'px ' + fontFamily;
              cctx.fillStyle = PAL.goldP;
              cctx.fillText(lbk, nx0 + nw / 2, top + hgt * 0.54);
            }
          }
        } else {
          // 흰 건반 노트 — 입체 아이보리 건반 바
          cctx.fillStyle = 'rgba(0,0,0,0.55)';
          roundRect(cctx, nx0 + 3, top + 5, nw, hgt, rad);
          cctx.fill();

          var ng = cctx.createLinearGradient(0, top, 0, top + hgt);
          ng.addColorStop(0, '#FFFFFF');
          ng.addColorStop(0.22, '#FBF9F2');
          ng.addColorStop(0.62, '#EDE8DA');
          ng.addColorStop(0.9, '#D4CCB8');
          ng.addColorStop(1, '#B9B09A');
          cctx.fillStyle = ng;
          roundRect(cctx, nx0, top, nw, hgt, rad);
          cctx.fill();

          var side = cctx.createLinearGradient(nx0, 0, nx0 + nw, 0);
          side.addColorStop(0, 'rgba(0,0,0,0.20)');
          side.addColorStop(0.10, 'rgba(255,255,255,0.35)');
          side.addColorStop(0.16, 'rgba(255,255,255,0)');
          side.addColorStop(0.86, 'rgba(0,0,0,0)');
          side.addColorStop(0.93, 'rgba(0,0,0,0.10)');
          side.addColorStop(1, 'rgba(0,0,0,0.28)');
          cctx.fillStyle = side;
          roundRect(cctx, nx0, top, nw, hgt, rad);
          cctx.fill();

          cctx.fillStyle = 'rgba(255,255,255,0.95)';
          roundRect(cctx, nx0 + 4, top + 3, nw - 8, Math.min(4, hgt * 0.16), 2);
          cctx.fill();

          if (note.chord) {
            cctx.save();
            cctx.shadowColor = 'rgba(229,193,88,0.65)';
            cctx.shadowBlur = 12;
            cctx.strokeStyle = PAL.goldL;
            cctx.lineWidth = 2.6;
            roundRect(cctx, nx0 + 1.3, top + 1.3, nw - 2.6, hgt - 2.6, rad - 1);
            cctx.stroke();
            cctx.restore();
            cctx.strokeStyle = 'rgba(156,123,28,0.55)';
            cctx.lineWidth = 1;
            roundRect(cctx, nx0 + 4.5, top + 4.5, nw - 9, hgt - 9, rad - 3);
            cctx.stroke();
          } else {
            cctx.strokeStyle = 'rgba(16,16,20,0.95)';
            cctx.lineWidth = 2;
            roundRect(cctx, nx0 + 1, top + 1, nw - 2, hgt - 2, rad - 1);
            cctx.stroke();
          }

          if (labels) {
            var lb = noteLabel(note.midi);
            if (lb) {
              cctx.font = '900 ' + Math.round(Math.min(24, hgt * 0.56)) + 'px ' + fontFamily;
              cctx.fillStyle = note.chord ? '#5C4510' : PAL.ink;
              cctx.fillText(lb, nx0 + nw / 2, top + hgt * 0.54);
            }
          }
        }
      }
    }

    // 7) 골드·화이트 스파크 파티클
    drawParticles();
  }

  /** 실제 건반 판정 패드 빛 (판정 순간 건반 폭만큼 골드/화이트) */
  function paintRealFlash(midi, kb, judgeY) {
    var flash = realFlash[midi] || 0;
    if (flash <= 0 || !kb) return;
    var fg = cctx.createLinearGradient(0, judgeY - 120, 0, judgeY);
    fg.addColorStop(0, 'rgba(244,227,168,0)');
    fg.addColorStop(0.65, 'rgba(229,193,88,' + (0.12 * flash).toFixed(3) + ')');
    fg.addColorStop(1, 'rgba(255,248,220,' + (0.42 * flash).toFixed(3) + ')');
    cctx.fillStyle = fg;
    cctx.fillRect(kb.x0 + 1, judgeY - 120, kb.w - 2, 120);
    cctx.fillStyle = 'rgba(255,250,230,' + (0.85 * flash).toFixed(3) + ')';
    cctx.fillRect(kb.x0 + 2, judgeY - 3, kb.w - 4, 6);
    realFlash[midi] = Math.max(0, flash - 0.06);
  }

  function drawParticles() {
    for (var p = particles.length - 1; p >= 0; p--) {
      var q = particles[p];
      q.life -= 0.028;
      if (q.life <= 0) { particles.splice(p, 1); continue; }
      q.x += q.vx * 0.016;
      q.y += q.vy * 0.016;
      q.vy += 420 * 0.016;
      cctx.save();
      cctx.globalAlpha = Math.max(0, Math.min(1, q.life));
      cctx.fillStyle = q.color;
      cctx.shadowColor = q.color;
      cctx.shadowBlur = q.star ? 12 : 6;
      if (q.star) drawSparkle(cctx, q.x, q.y, q.size * 1.7);
      else {
        cctx.beginPath();
        cctx.arc(q.x, q.y, Math.max(0.5, q.size * q.life), 0, Math.PI * 2);
        cctx.fill();
      }
      cctx.restore();
    }
  }

  function drawLanes(judgeBeat) {
    if (!cw || !ch) { resizeCanvas(); return; }
    var W = cw, H = ch;
    var lanes = store.settings.lanes;
    var lw = W / lanes;
    var judgeY = H - 8;
    var travelBeats = 4;
    var travelSec = travelBeats * G.secPerBeat;
    var dist = judgeY + 90;

    cctx.clearRect(0, 0, W, H);

    // 1) 매트 블랙 에보니 바탕
    var base = cctx.createLinearGradient(0, 0, 0, H);
    base.addColorStop(0, PAL.ebonyLo);
    base.addColorStop(0.45, PAL.ebony);
    base.addColorStop(1, '#0E0E11');
    cctx.fillStyle = base;
    cctx.fillRect(0, 0, W, H);

    // 2) 레인 — 은은한 명암 차이 + 얇은 수직 구분선 + 판정선 위 화이트 반사
    for (var i = 0; i < lanes; i++) {
      var x = i * lw;
      if (i % 2 === 1) {
        cctx.fillStyle = 'rgba(255,255,255,0.016)';
        cctx.fillRect(x, 0, lw, H);
      }
      var rg = cctx.createLinearGradient(0, judgeY - 90, 0, judgeY);
      rg.addColorStop(0, 'rgba(250,249,246,0)');
      rg.addColorStop(1, 'rgba(250,249,246,0.055)');
      cctx.fillStyle = rg;
      cctx.fillRect(x, judgeY - 90, lw, 90);
      if (i > 0) {
        cctx.fillStyle = 'rgba(255,255,255,0.08)';
        cctx.fillRect(x - 0.5, 0, 1, H);
      }
    }
    cctx.fillStyle = 'rgba(255,255,255,0.06)';
    cctx.fillRect(0, 0, 1, H);
    cctx.fillRect(W - 1, 0, 1, H);

    // 3) 박자 안내선 — 얇은 화이트, 마디선은 옅은 골드
    var beatStart = Math.floor(judgeBeat);
    for (var bb = beatStart; bb <= judgeBeat + travelBeats + 0.01; bb++) {
      var rel = bb - judgeBeat;
      if (rel < 0) continue;
      var ly = judgeY - (rel / travelBeats) * dist;
      if (ly < -2 || ly > judgeY) continue;
      var isBar = bb % G.song.barLen === 0;
      var fade = 1 - rel / (travelBeats + 1.2);
      if (isBar) {
        cctx.fillStyle = 'rgba(229,193,88,' + (0.20 * fade).toFixed(3) + ')';
        cctx.fillRect(0, ly - 0.5, W, 1.5);
      } else {
        cctx.fillStyle = 'rgba(255,255,255,' + (0.075 * fade).toFixed(3) + ')';
        cctx.fillRect(0, ly - 0.5, W, 1);
      }
    }

    // 4) 골드 판정선
    var glowBand = cctx.createLinearGradient(0, judgeY - 30, 0, judgeY + 4);
    glowBand.addColorStop(0, 'rgba(212,175,55,0)');
    glowBand.addColorStop(0.75, 'rgba(212,175,55,0.16)');
    glowBand.addColorStop(1, 'rgba(229,193,88,0.38)');
    cctx.fillStyle = glowBand;
    cctx.fillRect(0, judgeY - 30, W, 34);

    cctx.save();
    cctx.shadowColor = 'rgba(229,193,88,0.75)';
    cctx.shadowBlur = 14;
    var lg = cctx.createLinearGradient(0, 0, W, 0);
    lg.addColorStop(0, '#7C6216');
    lg.addColorStop(0.18, '#D4AF37');
    lg.addColorStop(0.5, '#F7E9B5');
    lg.addColorStop(0.82, '#D4AF37');
    lg.addColorStop(1, '#7C6216');
    cctx.fillStyle = lg;
    cctx.fillRect(0, judgeY - 2, W, 4);
    cctx.restore();
    cctx.fillStyle = 'rgba(255,255,255,0.55)';
    cctx.fillRect(0, judgeY - 2, W, 1);

    // 레인별 판정 패드(입력 순간 골드/화이트 빛) + 다이아 마커
    for (var k = 0; k < lanes; k++) {
      var flash = laneFlash[k];
      if (flash > 0) {
        var fg = cctx.createLinearGradient(0, judgeY - 120, 0, judgeY);
        fg.addColorStop(0, 'rgba(244,227,168,0)');
        fg.addColorStop(0.65, 'rgba(229,193,88,' + (0.12 * flash).toFixed(3) + ')');
        fg.addColorStop(1, 'rgba(255,248,220,' + (0.42 * flash).toFixed(3) + ')');
        cctx.fillStyle = fg;
        cctx.fillRect(k * lw + 1, judgeY - 120, lw - 2, 120);
        cctx.fillStyle = 'rgba(255,250,230,' + (0.85 * flash).toFixed(3) + ')';
        cctx.fillRect(k * lw + 2, judgeY - 3, lw - 4, 6);
        laneFlash[k] = Math.max(0, flash - 0.06);
      }
      var cx = k * lw + lw / 2;
      cctx.fillStyle = 'rgba(229,193,88,0.75)';
      diamond(cctx, cx, judgeY, 4, 4);
      cctx.fill();
    }

    // 5) 위쪽 사라짐 페이드 (에보니)
    var tf = cctx.createLinearGradient(0, 0, 0, 76);
    tf.addColorStop(0, 'rgba(11,11,14,0.96)');
    tf.addColorStop(1, 'rgba(11,11,14,0)');
    cctx.fillStyle = tf;
    cctx.fillRect(0, 0, W, 76);

    // 6) 노트 — 입체 아이보리 건반 바 (화음·강조 노트는 골드 엣지)
    var labels = store.settings.labels !== 'none';
    cctx.textAlign = 'center';
    cctx.textBaseline = 'middle';
    var fontFamily = getComputedStyle(document.body).fontFamily;
    for (var n = 0; n < G.notes.length; n++) {
      var note = G.notes[n];
      if (note.hit && note.hitAt && Audio2.ctx.currentTime - note.hitAt > 0.16) continue;
      var dt = note.t - judgeBeat * G.secPerBeat;
      var y = judgeY - (dt / travelSec) * dist;
      var hgt = Math.max(32, Math.min(60, 30 + note.dur * G.secPerBeat * 42));
      if (y < -hgt - 20 || y > H + 20) continue;
      var nw = lw - 14;
      var nx0 = note.lane * lw + 7;
      var top = y - hgt / 2;
      var rad = 10;

      // 그림자
      cctx.fillStyle = 'rgba(0,0,0,0.55)';
      roundRect(cctx, nx0 + 3, top + 5, nw, hgt, rad);
      cctx.fill();

      // 본체 — 아이보리 그라데이션 (위가 밝고 아래로 갈수록 살짝 어둡게 = 입체)
      var ng = cctx.createLinearGradient(0, top, 0, top + hgt);
      ng.addColorStop(0, '#FFFFFF');
      ng.addColorStop(0.22, '#FBF9F2');
      ng.addColorStop(0.62, '#EDE8DA');
      ng.addColorStop(0.9, '#D4CCB8');
      ng.addColorStop(1, '#B9B09A');
      cctx.fillStyle = ng;
      roundRect(cctx, nx0, top, nw, hgt, rad);
      cctx.fill();

      // 좌우 베벨
      var side = cctx.createLinearGradient(nx0, 0, nx0 + nw, 0);
      side.addColorStop(0, 'rgba(0,0,0,0.20)');
      side.addColorStop(0.10, 'rgba(255,255,255,0.35)');
      side.addColorStop(0.16, 'rgba(255,255,255,0)');
      side.addColorStop(0.86, 'rgba(0,0,0,0)');
      side.addColorStop(0.93, 'rgba(0,0,0,0.10)');
      side.addColorStop(1, 'rgba(0,0,0,0.28)');
      cctx.fillStyle = side;
      roundRect(cctx, nx0, top, nw, hgt, rad);
      cctx.fill();

      // 상단 하이라이트
      cctx.fillStyle = 'rgba(255,255,255,0.95)';
      roundRect(cctx, nx0 + 4, top + 3, nw - 8, Math.min(4, hgt * 0.16), 2);
      cctx.fill();

      // 테두리 — 기본: 피아노 블랙 / 화음·강조: 골드
      if (note.chord) {
        cctx.save();
        cctx.shadowColor = 'rgba(229,193,88,0.65)';
        cctx.shadowBlur = 12;
        cctx.strokeStyle = PAL.goldL;
        cctx.lineWidth = 2.6;
        roundRect(cctx, nx0 + 1.3, top + 1.3, nw - 2.6, hgt - 2.6, rad - 1);
        cctx.stroke();
        cctx.restore();
        cctx.strokeStyle = 'rgba(156,123,28,0.55)';
        cctx.lineWidth = 1;
        roundRect(cctx, nx0 + 4.5, top + 4.5, nw - 9, hgt - 9, rad - 3);
        cctx.stroke();
      } else {
        cctx.strokeStyle = 'rgba(16,16,20,0.95)';
        cctx.lineWidth = 2;
        roundRect(cctx, nx0 + 1, top + 1, nw - 2, hgt - 2, rad - 1);
        cctx.stroke();
      }

      if (labels) {
        var lb = noteLabel(note.midi);
        if (lb) {
          cctx.font = '900 ' + Math.round(Math.min(22, hgt * 0.56)) + 'px ' + fontFamily;
          cctx.fillStyle = note.chord ? '#5C4510' : PAL.ink;
          cctx.fillText(lb, nx0 + nw / 2, top + hgt * 0.54);
        }
      }
    }

    // 7) 골드·화이트 스파크 파티클
    for (var p = particles.length - 1; p >= 0; p--) {
      var q = particles[p];
      q.life -= 0.028;
      if (q.life <= 0) { particles.splice(p, 1); continue; }
      q.x += q.vx * 0.016;
      q.y += q.vy * 0.016;
      q.vy += 420 * 0.016;
      cctx.save();
      cctx.globalAlpha = Math.max(0, Math.min(1, q.life));
      cctx.fillStyle = q.color;
      cctx.shadowColor = q.color;
      cctx.shadowBlur = q.star ? 12 : 6;
      if (q.star) drawSparkle(cctx, q.x, q.y, q.size * 1.7);
      else {
        cctx.beginPath();
        cctx.arc(q.x, q.y, Math.max(0.5, q.size * q.life), 0, Math.PI * 2);
        cctx.fill();
      }
      cctx.restore();
    }
  }

  function roundRect(ctx, x, y, w, h, r) {
    var rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }
  function diamond(ctx, x, y, rw, rh) {
    ctx.beginPath();
    ctx.moveTo(x, y - rh);
    ctx.lineTo(x + rw, y);
    ctx.lineTo(x, y + rh);
    ctx.lineTo(x - rw, y);
    ctx.closePath();
  }
  function drawSparkle(ctx, x, y, r) {
    var c = r * 0.14;
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.quadraticCurveTo(x + c, y - c, x + r, y);
    ctx.quadraticCurveTo(x + c, y + c, x, y + r);
    ctx.quadraticCurveTo(x - c, y + c, x - r, y);
    ctx.quadraticCurveTo(x - c, y - c, x, y - r);
    ctx.closePath();
    ctx.fill();
  }

  /* ============================================================
     8. 일시정지 / 결과
     ============================================================ */
  function showOverlay(id) { $(id).classList.add('show'); }
  function hideOverlay(id) { $(id).classList.remove('show'); }

  function pauseGame() {
    if (!G.running || G.paused) return;
    G.paused = true;
    G.pauseAt = Audio2.ctx.currentTime;
    cancelAnimationFrame(G.raf);
    clearInputs();
    try { Audio2.ctx.suspend(); } catch (e) { /* ignore */ }
    showOverlay('pauseOverlay');
  }

  function resumeGame() {
    if (!G.running || !G.paused) return;
    hideOverlay('pauseOverlay');
    var ctx = Audio2.ctx;
    var then = G.pauseAt;
    ctx.resume().then(function () {
      var delta = ctx.currentTime - then;
      if (delta > 0.02) G.startTime += delta;      // currentTime이 흐른 경우 보정
      var curBeat = (ctx.currentTime - G.startTime) / G.secPerBeat;
      G.nextChord = 0;
      while (G.nextChord < G.song.chordList.length && G.song.chordList[G.nextChord].beat < curBeat) G.nextChord++;
      G.nextTick = Math.floor(curBeat) + 1;
      G.paused = false;
      G.raf = requestAnimationFrame(loop);
    });
  }

  function showResult() {
    var song = G.song;
    var acc = G.total ? G.accSum / G.total : 0;
    var stars = acc >= 0.92 ? 3 : acc >= 0.75 ? 2 : 1;
    var prev = store.best[song.id];
    var isNew = !prev || G.score > prev.score;

    $('resTitle').innerHTML = '<span class="hud-emoji">' + song.emoji + '</span>' + song.title;
    $('resSub').textContent = stars === 3 ? '완벽해요! 정말 멋졌어요'
      : stars === 2 ? '아주 잘했어요!' : '끝까지 완주했어요! 최고!';
    $('resScore').textContent = fmt(G.score);
    $('resAcc').textContent = Math.round(acc * 100) + '%';
    $('resCombo').textContent = G.maxCombo;
    $('resPerfect').textContent = G.counts.perfect;
    $('resMiss').textContent = G.counts.miss;

    var starEls = $('resStars').children;
    for (var i = 0; i < 3; i++) {
      starEls[i].className = '';
      (function (i) {
        setTimeout(function () { if (i < stars) starEls[i].className = 'on'; }, 220 + i * 220);
      })(i);
    }

    if (isNew) {
      store.best[song.id] = {
        score: G.score, stars: stars, acc: acc, combo: G.maxCombo,
        accuracy: Math.round(acc * 100)
      };
      saveStore();
      $('resBest').textContent = '★ 새 최고 기록!';
    } else {
      // 별만 갱신
      if (stars > prev.stars) { prev.stars = stars; saveStore(); }
      $('resBest').textContent = '최고 기록 ' + fmt(prev.score) + '점';
    }
    showOverlay('resultOverlay');
  }

  /* ============================================================
     9. 자유 연주 — 진짜 피아노 건반 (1옥타브 13건반 ↔ 2옥타브 25건반 · ◀▶ 옥타브 이동)
     ============================================================ */
  var freeKeysEl = $('freeKeys');
  var freeNotesEl = $('freeNotes');
  var FREE_BASE_MIN = 2;     // 낮은 도 C2
  var FREE_BASE_MAX = 6;     // 높은 도 C6
  var FREE_WHITE_LETTERS = ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k'];
  var FREE_BLACK_LETTERS = ['w', 'e', 't', 'y', 'u'];
  var FREE_WHITE_OFFSETS = [0, 2, 4, 5, 7, 9, 11, 12];   // 도레미파솔라시도 (기준 옥타브 C~C)
  var FREE_BLACK_OFFSETS = [1, 3, 6, 8, 10];             // 도♯ 레♯ 파♯ 솔♯ 라♯
  var FREE_BLACK_RATIO = 0.62;                           // 검은 건반 폭 = 흰 건반 × 0.62
  var freeState = { octaves: 1, base: 4 };               // 기본: 1옥타브 · C4~C5
  var FREE_WHITE = [];
  var FREE_BLACK = [];
  var FREE_KEY_BY_LETTER = {};
  var FREE_HINT_BY_MIDI = {};
  var freePtr = new Map();
  var freeKb = {};

  function isSharp(midi) {
    var pc = ((midi % 12) + 12) % 12;
    return pc === 1 || pc === 3 || pc === 6 || pc === 8 || pc === 10;
  }

  /** 자유연주 큰 글씨·기록용 이름 (계이름이면 도♯, 알파벳이면 C♯4) */
  function freeName(midi) {
    if (store.settings.labels === 'solfege') return PR.midiToSolfege(midi);
    return PR.midiToName(midi).replace('-', '').replace('#', '♯');
  }
  /** 건반 위에 새길 이름 (없음 모드면 빈칸) */
  function freeKeyLabel(midi) {
    if (store.settings.labels === 'none') return '';
    if (store.settings.labels === 'letter') return PR.midiToName(midi).replace('-', '').replace('#', '♯').replace(/\d+$/, '');
    return PR.midiToSolfege(midi);
  }

  /** 지금 보이는 음역 [낮은 도, 높은 도] (MIDI) */
  function freeRangeMidi() {
    var base = 12 * (freeState.base + 1);
    return { base: base, top: base + 12 * freeState.octaves };
  }
  function freeRangeLabel() {
    var o = freeState.octaves;
    return 'C' + freeState.base + ' ~ C' + (freeState.base + o) + ' · ' +
      (o === 1 ? '도~높은 도' : '도~두 옥타브 위 도');
  }

  function freeNodeFor(midi) {
    return freeKeysEl.querySelector('.key[data-midi="' + midi + '"]');
  }
  function freeIsHeld(midi) {
    var held = false;
    freePtr.forEach(function (m) { if (m === midi) held = true; });
    if (held) return true;
    var ks = Object.keys(freeKb);
    for (var i = 0; i < ks.length; i++) if (FREE_KEY_BY_LETTER[ks[i]] === midi) return true;
    return false;
  }
  function freeRelease(midi) {
    if (freeIsHeld(midi)) return;
    var node = freeNodeFor(midi);
    if (node) node.classList.remove('active');
  }

  function bindFreePointer(node, midi) {
    node.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      if (freePtr.has(e.pointerId)) return;
      freePtr.set(e.pointerId, midi);
      try { node.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      Audio2.unlock();
      playFree(midi, node);
    }, { passive: false });
    function up(e) {
      if (freePtr.get(e.pointerId) !== midi) return;
      freePtr.delete(e.pointerId);
      freeRelease(midi);
    }
    node.addEventListener('pointerup', up);
    node.addEventListener('pointercancel', up);
    node.addEventListener('lostpointercapture', up);
  }

  function updateFreeChrome() {
    var o = freeState.octaves;
    $('freeRange').textContent = freeRangeLabel();
    $('freeMeta').textContent = o === 1 ? '도~높은 도 · 흰 건반 8 + 검은 건반 5'
      : '도~두 옥타브 위 도 · 흰 건반 15 + 검은 건반 10';
    $('btnFreeOctDown').disabled = freeState.base <= FREE_BASE_MIN;
    $('btnFreeOctUp').disabled = freeState.base >= FREE_BASE_MAX;
    syncChips('freeSizeChips', o);
  }

  function buildFreeKeys() {
    var r = freeRangeMidi();
    var whites = [], blacks = [];
    for (var m = r.base; m <= r.top; m++) { if (isSharp(m)) blacks.push(m); else whites.push(m); }
    var nW = whites.length;

    // PC 키보드(A~K 흰, W E T Y U 검)는 지금 보이는 기준 옥타브(아래 옥타브의 도~도)에 매핑
    FREE_WHITE = FREE_WHITE_OFFSETS.map(function (off, i) { return { midi: r.base + off, key: FREE_WHITE_LETTERS[i] }; });
    FREE_BLACK = FREE_BLACK_OFFSETS.map(function (off, i) { return { midi: r.base + off, key: FREE_BLACK_LETTERS[i] }; });
    FREE_KEY_BY_LETTER = {};
    FREE_HINT_BY_MIDI = {};
    FREE_WHITE.concat(FREE_BLACK).forEach(function (f) {
      FREE_KEY_BY_LETTER[f.key] = f.midi;
      FREE_HINT_BY_MIDI[f.midi] = f.key.toUpperCase();
    });

    freeKeysEl.innerHTML = '';
    freeKeysEl.classList.toggle('dense', freeState.octaves === 2);
    freePtr.clear();
    freeKb = {};

    var whiteBed = el('div', 'white-bed');
    whites.forEach(function (midi) {
      var k = el('div', 'key white');
      k.setAttribute('data-midi', String(midi));
      var lbl = freeKeyLabel(midi);
      if (!lbl) k.classList.add('no-label');
      k.appendChild(el('span', 'key-glow'));
      k.appendChild(el('span', 'key-label', lbl));
      k.appendChild(el('span', 'key-hint', FREE_HINT_BY_MIDI[midi] || ''));
      bindFreePointer(k, midi);
      whiteBed.appendChild(k);
    });
    freeKeysEl.appendChild(whiteBed);

    var blackBed = el('div', 'black-bed');
    var bw = 100 / nW * FREE_BLACK_RATIO;
    blacks.forEach(function (midi) {
      var k = el('div', 'key black');
      k.setAttribute('data-midi', String(midi));
      var li = whites.indexOf(midi - 1);
      k.style.left = ((li + 1) * 100 / nW - bw / 2) + '%';
      k.style.width = bw + '%';
      k.appendChild(el('span', 'key-hint', FREE_HINT_BY_MIDI[midi] || ''));
      var lbl = freeKeyLabel(midi);
      if (!lbl) k.classList.add('no-label');
      k.appendChild(el('span', 'key-label', lbl));
      bindFreePointer(k, midi);
      blackBed.appendChild(k);
    });
    freeKeysEl.appendChild(blackBed);

    updateFreeChrome();
  }

  function playFree(midi, node) {
    Audio2.unlock();
    if (!node) node = freeNodeFor(midi);
    if (node) node.classList.add('active');
    if (Audio2.ctx) Audio2.note(midi, Audio2.ctx.currentTime, 1, 1.4, {});
    var sharp = isSharp(midi);
    var text = freeName(midi);
    var big = $('freeBig');
    big.textContent = text;
    big.classList.toggle('sharp', sharp);
    big.classList.remove('show');
    void big.offsetWidth;
    big.classList.add('show');
    clearTimeout(playFree._t);
    playFree._t = setTimeout(function () { big.classList.remove('show'); }, 620);
    var b = el('b', sharp ? 'sharp' : null, text);
    freeNotesEl.appendChild(b);
    while (freeNotesEl.children.length > 10) freeNotesEl.removeChild(freeNotesEl.firstChild);
  }

  window.addEventListener('pointerup', function (e) {
    var m = freePtr.get(e.pointerId);
    if (m != null) { freePtr.delete(e.pointerId); freeRelease(m); }
  });

  window.addEventListener('keydown', function (e) {
    if (current !== 'free') return;
    var k = e.key.toLowerCase();
    var midi = FREE_KEY_BY_LETTER[k];
    if (midi == null) return;
    e.preventDefault();
    if (e.repeat || freeKb[k]) return;
    freeKb[k] = true;
    playFree(midi, freeNodeFor(midi));
  });
  window.addEventListener('keyup', function (e) {
    if (current !== 'free') return;
    var k = e.key.toLowerCase();
    if (!freeKb[k]) return;
    delete freeKb[k];
    freeRelease(FREE_KEY_BY_LETTER[k]);
  });

  /* ============================================================
     10. 설정
     ============================================================ */
  function openSettings() {
    $('offsetRange').value = store.settings.offset;
    $('offsetVal').textContent = (store.settings.offset > 0 ? '+' : '') + store.settings.offset + 'ms';
    $('volRange').value = Math.round(store.settings.volume * 100);
    syncChips('labelChips', store.settings.labels);
    syncChips('metroChips', store.settings.metronome ? '1' : '0');
    syncChips('laneChips2', store.settings.lanes);
    showOverlay('settingsOverlay');
  }

  $('btnSettings').addEventListener('click', function () { Audio2.unlock(); openSettings(); });
  $('btnCloseSettings').addEventListener('click', function () { hideOverlay('settingsOverlay'); });

  $('offsetRange').addEventListener('input', function () {
    var v = parseInt(this.value, 10);
    store.settings.offset = v;
    $('offsetVal').textContent = (v > 0 ? '+' : '') + v + 'ms';
    saveStore();
  });
  $('volRange').addEventListener('input', function () {
    Audio2.unlock();
    var v = parseInt(this.value, 10) / 100;
    Audio2.setVolume(v);
    saveStore();
  });

  chipGroup('labelChips', 'labels', null, function () { buildFreeKeys(); });
  chipGroup('metroChips', 'metronome', function (v) { return v === '1'; });
  chipGroup('laneChips2', 'lanes', castLanes, function (v) { syncChips('laneChips', v); });

  $('btnSoundTest').addEventListener('click', function () {
    Audio2.unlock();
    var ctx = Audio2.ctx;
    if (!ctx) return;
    var t = ctx.currentTime + 0.05;
    [60, 64, 67, 72].forEach(function (m, i) {
      Audio2.note(m, t + i * 0.22, 0.9, 0.9, {});
    });
    Audio2.chord('C', t + 0.94, 1.0, 0.8);
  });

  // 멀티터치 테스트 패드
  (function () {
    var pad = $('touchPad');
    var ids = new Set();
    function upd() {
      $('touchCount').textContent = ids.size;
      Array.prototype.forEach.call(pad.children, function (c) {
        var lane = parseInt(c.getAttribute('data-lane'), 10);
        c.style.setProperty('--tc', PAL.goldL);
        var on = Array.prototype.some.call(ids, function (id) {
          return id.lane === lane;
        });
        c.classList.toggle('on', on);
      });
    }
    Array.prototype.forEach.call(pad.children, function (c) {
      var lane = parseInt(c.getAttribute('data-lane'), 10);
      c.addEventListener('pointerdown', function (e) {
        e.preventDefault();
        try { c.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        ids.add({ id: e.pointerId, lane: lane });
        upd();
      }, { passive: false });
      function up(e) {
        var found = false;
        ids.forEach(function (o) { if (o.id === e.pointerId) { ids.delete(o); found = true; } });
        if (found) upd();
      }
      c.addEventListener('pointerup', up);
      c.addEventListener('pointercancel', up);
      c.addEventListener('lostpointercapture', up);
    });
  })();

  /* ============================================================
     11. 버튼 연결
     ============================================================ */
  $('btnPause').addEventListener('click', pauseGame);
  $('btnResume').addEventListener('click', resumeGame);
  $('btnRestart').addEventListener('click', function () {
    stopSong();
    hideOverlay('pauseOverlay');
    startSong(G.song);
  });
  $('btnQuit').addEventListener('click', function () {
    stopSong();
    hideOverlay('pauseOverlay');
    setScreen('lobby');
    renderLobby();
  });
  $('btnAgain').addEventListener('click', function () {
    hideOverlay('resultOverlay');
    startSong(G.song);
  });
  $('btnToLobby').addEventListener('click', function () {
    hideOverlay('resultOverlay');
    setScreen('lobby');
    renderLobby();
  });
  $('btnFree').addEventListener('click', function () {
    Audio2.unlock();
    setScreen('free');
    buildFreeKeys();
    freeNotesEl.innerHTML = '';
  });
  $('btnFreeBack').addEventListener('click', function () {
    setScreen('lobby');
    renderLobby();
  });
  // 자유 연주 옥타브 이동 ◀ ▶ / 1·2옥타브 전환
  $('btnFreeOctDown').addEventListener('click', function () {
    if (freeState.base > FREE_BASE_MIN) { freeState.base--; buildFreeKeys(); }
  });
  $('btnFreeOctUp').addEventListener('click', function () {
    if (freeState.base < FREE_BASE_MAX) { freeState.base++; buildFreeKeys(); }
  });
  Array.prototype.forEach.call($('freeSizeChips').children, function (b) {
    b.addEventListener('click', function () {
      freeState.octaves = parseInt(b.getAttribute('data-v'), 10);
      buildFreeKeys();
    });
  });
  $('btnFreeLabel').addEventListener('click', function () {
    var order = ['solfege', 'letter', 'none'];
    var i = order.indexOf(store.settings.labels);
    store.settings.labels = order[(i + 1) % order.length];
    saveStore();
    this.textContent = { solfege: '계이름', letter: '알파벳', none: '없음' }[store.settings.labels];
    buildFreeKeys();
  });

  /* 일시정지 자동 처리 */
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && G.running && !G.paused) pauseGame();
  });
  window.addEventListener('blur', function () {
    if (G.running && !G.paused) pauseGame();
  });

  /* ============================================================
     12. 시작
     ============================================================ */
  function boot() {
    renderLobby();
    buildFreeKeys();
    $('btnFreeLabel').textContent = { solfege: '계이름', letter: '알파벳', none: '없음' }[store.settings.labels];
    if (window.innerWidth > window.innerHeight) resizeCanvas();
    // PWA
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('./sw.js').catch(function () { /* ignore */ });
      });
    }
  }
  boot();

  /* ============================================================
     13. 테스트 훅
     ============================================================ */
  window.__PR = {
    G: G,
    store: store,
    songs: PR.songs,
    startSong: startSong,
    stopSong: stopSong,
    pause: pauseGame,
    resume: resumeGame,
    setScreen: setScreen,
    buildFreeKeys: buildFreeKeys,
    buildKeys: buildKeys,
    playFree: playFree,
    freeName: freeName,
    freeState: freeState,
    get freeWhite() { return FREE_WHITE; },
    get freeBlack() { return FREE_BLACK; },
    freeRange: freeRangeMidi,
    freeRangeLabel: freeRangeLabel,
    realKeyRange: realKeyRange,
    realKeyBox: realKeyBox,
    realKeyLabel: realKeyLabel,
    judgeKey: onKeyDown,
    onKeyDown: onKeyDown,
    REAL_BLACK_RATIO: REAL_BLACK_RATIO,
    realActive: realActive,
    freePtr: freePtr,
    judge: onLaneDown,
    audio: Audio2,
    lanePtrCount: lanePtrCount,
    activePtr: activePtr,
    assignLanes: assignLanes,
    filterByDifficulty: filterByDifficulty,
    get secPerBeat() { return G.secPerBeat; },
    timeLeft: function () { return Audio2.ctx ? Audio2.ctx.currentTime : 0; }
  };
})();
