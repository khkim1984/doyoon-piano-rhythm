/* ============================================================
   도윤 피아노 리듬게임 — 곡 데이터 (100% 퍼블릭 도메인)
   ------------------------------------------------------------
   · melodies: 실제 음높이(어쿠스틱 건반 그대로) + 박자(beat)
   · chords  : 반주 코드(베이스 + 화음) — 마디마다 1~2개
   · 모든 곡은 저작권이 만료된 민요/클래식(작곡가 사후 70년 경과)
   ============================================================ */
(function (global) {
  'use strict';

  var PITCH = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

  /** "C4" / "D#5" / "Bb3" → MIDI 번호 */
  function nameToMidi(name) {
    var m = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(name.trim());
    if (!m) throw new Error('bad note name: ' + name);
    var base = PITCH[m[1].toUpperCase()];
    if (m[2] === '#') base += 1;
    else if (m[2] === 'b') base -= 1;
    return base + (parseInt(m[3], 10) + 1) * 12;
  }

  var MIDI_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  function midiToName(m) {
    return MIDI_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
  }
  var SOLFEGE = { 0: '도', 1: '도♯', 2: '레', 3: '레♯', 4: '미', 5: '파', 6: '파♯', 7: '솔', 8: '솔♯', 9: '라', 10: '라♯', 11: '시' };
  function midiToSolfege(m) {
    var pc = ((m % 12) + 12) % 12;
    return SOLFEGE[pc] || MIDI_NAMES[pc];
  }

  /**
   * 멜로디 문자열 파서
   *   "C4 C4 G4:2 | r:1 E4:0.5 D4:0.5"
   *   · "|" = 마디 구분, ":숫자" = 길이(박), "r" = 쉼표
   *   · "E4+C3:2" 처럼 "+"로 동시에 치는 음(화음)을 표시
   */
  function parseMelody(src, barLen) {
    var notes = [];
    var bars = src.split('|');
    for (var b = 0; b < bars.length; b++) {
      var tokens = bars[b].trim().split(/\s+/).filter(Boolean);
      var local = 0;
      for (var i = 0; i < tokens.length; i++) {
        var tk = tokens[i];
        var parts = tk.split(':');
        var dur = parts.length > 1 ? parseFloat(parts[1]) : 1;
        var head = parts[0];
        if (head !== 'r' && head !== 'R') {
          var names = head.split('+');
          for (var k = 0; k < names.length; k++) {
            notes.push({
              beat: b * barLen + local,
              dur: dur,
              midi: nameToMidi(names[k])
            });
          }
        }
        local += dur;
      }
      if (local > barLen + 1e-6) {
        console.warn('bar ' + (b + 1) + ' overflow: ' + local + ' > ' + barLen);
      }
    }
    notes.sort(function (x, y) { return x.beat - y.beat || x.midi - y.midi; });
    return notes;
  }

  /** 코드 문자열 "C|G G|Am" → [{beat, name, dur}] (마디 안에서 균등 분할) */
  function parseChords(src, barLen) {
    var out = [];
    var bars = src.split('|');
    for (var b = 0; b < bars.length; b++) {
      var cs = bars[b].trim().split(/\s+/).filter(Boolean);
      if (!cs.length) continue;
      var each = barLen / cs.length;
      for (var i = 0; i < cs.length; i++) {
        out.push({ beat: b * barLen + i * each, dur: each, name: cs[i] });
      }
    }
    return out;
  }

  /* --------------------------------------------------------------
     수록곡 22곡
     level: easy(쉬움) / normal(보통) / hard(도전)
     -------------------------------------------------------------- */
  var SONGS = [
    /* ================= 쉬움 (9곡) ================= */
    {
      id: 'twinkle', title: '반짝반짝 작은 별', emoji: '⭐', level: 'easy',
      composer: '프랑스 민요 (1761)', bpm: 100, barLen: 4,
      desc: '가장 먼저 치기 좋은 입문곡',
      melody:
        'C4 C4 G4 G4 | A4 A4 G4:2 | F4 F4 E4 E4 | D4 D4 C4:2 | ' +
        'G4 G4 F4 F4 | E4 E4 D4:2 | G4 G4 F4 F4 | E4 E4 D4:2 | ' +
        'C4 C4 G4 G4 | A4 A4 G4:2 | F4 F4 E4 E4 | D4 D4 C4:2 | r:4',
      chords:
        'C|C|F|C|F|C|G|C|C|C|F|C|F|C'
    },
    {
      id: 'nabiya', title: '나비야', emoji: '🦋', level: 'easy',
      composer: '독일 민요 «Hänschen klein»', bpm: 108, barLen: 4,
      desc: '밝고 경쾌한 멜로디',
      melody:
        'G4:0.5 E4:0.5 E4:2 r:1 | F4:0.5 D4:0.5 D4:2 r:1 | C4 D4 E4 F4 | G4 G4 G4:2 | ' +
        'G4:0.5 E4:0.5 E4:2 r:1 | F4:0.5 D4:0.5 D4:2 r:1 | C4 E4 G4 G4 | E4 E4 E4:2 | ' +
        'D4 D4 D4 D4 | D4 E4 F4:2 | E4 E4 E4 E4 | E4 F4 G4:2 | ' +
        'G4:0.5 E4:0.5 E4:2 r:1 | F4:0.5 D4:0.5 D4:2 r:1 | C4 E4 G4 G4 | C4 C4 C4:2',
      chords:
        'C C|G G|C C|C C|C C|G G|C C|C C|G G|G G|C C|C C|C C|G G|C C|C C'
    },
    {
      id: 'airplane', title: '비행기', emoji: '✈️', level: 'easy',
      composer: '미국 민요 «Mary Had a Little Lamb»', bpm: 112, barLen: 4,
      desc: '떴다 떴다 비행기 — 2절까지',
      melody:
        'E4 D4 C4 D4 | E4 E4 E4:2 | D4 D4 D4:2 | E4 G4 G4:2 | ' +
        'E4 D4 C4 D4 | E4 E4 E4:2 | D4 D4 E4 D4 | C4:2 r:2 | ' +
        'E4 D4 C4 D4 | E4 E4 E4:2 | D4 D4 D4:2 | E4 G4 G4:2 | ' +
        'E4 D4 C4 D4 | E4 E4 E4:2 | D4 D4 E4 D4 | C4:2 r:2',
      chords:
        'C|C|G|C|C|C|G|C|C|C|G|C|C|C|G|C'
    },
    {
      id: 'jingle', title: '징글벨', emoji: '🔔', level: 'easy',
      composer: 'J. L. Pierpont (1857)', bpm: 120, barLen: 4,
      desc: '썰매 타는 신나는 노래',
      melody:
        'E4 E4 E4:2 | E4 E4 E4:2 | E4 G4 C4 D4 | E4:4 | ' +
        'F4 F4 F4:2 | F4 E4 E4:2 | E4 D4 D4 E4 | D4:2 G4:2 | ' +
        'E4 E4 E4:2 | E4 E4 E4:2 | E4 G4 C4 D4 | E4:4 | ' +
        'F4 F4 F4:2 | F4 E4 E4:2 | G4 G4 F4 D4 | C4:4',
      chords:
        'C|C|C|C|F|C|G7|G7|C|C|C|C|F|C|G7|C'
    },
    {
      id: 'london', title: '런던 브릿지', emoji: '🌉', level: 'easy',
      composer: '영국 민요 (17세기)', bpm: 112, barLen: 4,
      desc: '다리 놀이하며 부르는 노래',
      melody:
        'G4:1.5 A4:0.5 G4 F4 | E4 F4 G4:2 | D4 E4 F4:2 | E4 F4 G4:2 | ' +
        'G4:1.5 A4:0.5 G4 F4 | E4 F4 G4:2 | D4:2 G4:2 | E4:2 C4:2 | ' +
        'G4:1.5 A4:0.5 G4 F4 | E4 F4 G4:2 | D4 E4 F4:2 | E4 F4 G4:2 | ' +
        'G4:1.5 A4:0.5 G4 F4 | E4 F4 G4:2 | D4:2 G4:2 | E4:2 C4:2',
      chords:
        'C|C|G7|C|C|C|G7|C|C|C|G7|C|C|C|G7|C'
    },
    {
      id: 'mcdonald', title: '올드 맥도날드', emoji: '🐮', level: 'easy',
      composer: '미국 전래 동요', bpm: 112, barLen: 4,
      desc: '이야 아이 아이 오!',
      melody:
        'C4 C4 C4 G4 | A4 A4 G4:2 | E4 E4 D4 D4 | C4:4 | ' +
        'C4 C4 C4 G4 | A4 A4 G4:2 | E4 E4 D4 D4 | C4:4 | ' +
        'C4 C4 C4 G4 | A4 A4 G4:2 | E4 E4 D4 D4 | C4:4 | ' +
        'C4 C4 C4 G4 | A4 A4 G4:2 | E4 E4 D4 D4 | C4:4',
      chords:
        'C|F|C|C|C|F|C|C|C|F|C|C|C|F|C|C'
    },
    {
      id: 'frere', title: '종이 울리네', emoji: '🔔', level: 'easy',
      composer: '프랑스 민요 «Frère Jacques»', bpm: 110, barLen: 4,
      desc: '아침 종이 땡땡땡',
      melody:
        'C4 D4 E4 C4 | C4 D4 E4 C4 | E4 F4 G4:2 | E4 F4 G4:2 | ' +
        'G4:0.5 A4:0.5 G4:0.5 F4:0.5 E4 C4 | G4:0.5 A4:0.5 G4:0.5 F4:0.5 E4 C4 | ' +
        'C4 G3 C4:2 | C4 G3 C4:2 | ' +
        'C4 D4 E4 C4 | C4 D4 E4 C4 | E4 F4 G4:2 | E4 F4 G4:2 | ' +
        'G4:0.5 A4:0.5 G4:0.5 F4:0.5 E4 C4 | G4:0.5 A4:0.5 G4:0.5 F4:0.5 E4 C4 | ' +
        'C4 G3 C4:2 | C4 G3 C4:2',
      chords:
        'C|C|C|C|C G7|C G7|C|C|C|C|C|C|C G7|C G7|C|C'
    },
    {
      id: 'spider', title: '작은 거미', emoji: '🕷️', level: 'easy',
      composer: '미국 전래 동요', bpm: 104, barLen: 4,
      desc: '거미가 줄을 타고 올라가요',
      melody:
        'C4:0.5 C4:0.5 C4:0.5 D4:0.5 E4:0.5 E4:0.5 E4:1 | D4:0.5 C4:0.5 D4:0.5 E4:0.5 C4:2 | ' +
        'E4:0.5 E4:0.5 F4:0.5 G4:0.5 G4:0.5 F4:0.5 E4:1 | F4:0.5 G4:0.5 E4:3 | ' +
        'C4:0.5 C4:0.5 D4:0.5 E4:0.5 E4:0.5 D4:0.5 C4:1 | D4:0.5 E4:0.5 C4:3 | ' +
        'G3:0.5 G3:0.5 C4:0.5 C4:0.5 C4:0.5 D4:0.5 E4:1 | E4:0.5 D4:0.5 C4:0.5 D4:0.5 E4:0.5 C4:1.5 | ' +
        'C4:0.5 C4:0.5 C4:0.5 D4:0.5 E4:0.5 E4:0.5 E4:1 | D4:0.5 C4:0.5 D4:0.5 E4:0.5 C4:2 | ' +
        'E4:0.5 E4:0.5 F4:0.5 G4:0.5 G4:0.5 F4:0.5 E4:1 | F4:0.5 G4:0.5 E4:3 | ' +
        'C4:0.5 C4:0.5 D4:0.5 E4:0.5 E4:0.5 D4:0.5 C4:1 | D4:0.5 E4:0.5 C4:3 | ' +
        'G3:0.5 G3:0.5 C4:0.5 C4:0.5 C4:0.5 D4:0.5 E4:1 | E4:0.5 D4:0.5 C4:0.5 D4:0.5 E4:0.5 C4:1.5',
      chords:
        'C|C|C|C|C|C|G7|C|C|C|C|C|C|C|G7|C'
    },
    {
      id: 'birthday', title: '생일 축하 노래', emoji: '🎂', level: 'easy',
      composer: '전통 (퍼블릭 도메인)', bpm: 108, barLen: 3,
      desc: '생일 파티에서 꼭!',
      melody:
        'G4:0.5 G4:0.5 r:2 | G4 A4 G4 | C5 B4:2 | ' +
        'G4:0.5 G4:0.5 r:2 | G4 A4 G4 | D5 C5:2 | ' +
        'G4:0.5 G4:0.5 r:2 | G5 E5 C5 | B4 A4:2 | ' +
        'F5:0.5 F5:0.5 r:2 | F5 E5 C5 | D5 C5:2 | ' +
        'G4:0.5 G4:0.5 r:2 | G4 A4 G4 | C5 B4:2 | ' +
        'G4:0.5 G4:0.5 r:2 | G4 A4 G4 | D5 C5:2 | ' +
        'G4:0.5 G4:0.5 r:2 | G5 E5 C5 | B4 A4:2 | ' +
        'F5:0.5 F5:0.5 r:2 | F5 E5 C5 | C5:3',
      chords:
        'C|C|G7|C|C|G7|C|C|F|C|G7|C|C|C|G7|C|C|G7|C|C|F|C|G7|C'
    },

    /* ================= 보통 (6곡) ================= */
    {
      id: 'ode', title: '환희의 송가', emoji: '🎼', level: 'normal',
      composer: '베토벤 (1824)', bpm: 116, barLen: 4,
      desc: '합창 교향곡 4악장 — 동시타 첫걸음',
      melody:
        'E4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | E4:1.5 D4:0.5 D4+C3:2 | ' +
        'E4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | D4:1.5 C4:0.5 C4+C3:2 | ' +
        'D4 D4 E4 C4 | D4 E4:0.5 F4:0.5 E4 C4 | D4 E4:0.5 F4:0.5 E4 D4 | C4 D4 G3:2 | ' +
        'E4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | D4:1.5 C4:0.5 C4+C3:2',
      chords:
        'C|G7|C|G7|C|G7|C|C|G7|C|G7|C|C|G7|C|C'
    },
    {
      id: 'canon', title: '파헬벨의 캐논', emoji: '💐', level: 'normal',
      composer: 'J. 파헬벨 (1680년경)', bpm: 104, barLen: 4,
      desc: '결혼식 단골 음악',
      melody:
        'E5:0.5 D5:0.5 C5:0.5 B4:0.5 A4:0.5 G4:0.5 A4:0.5 B4:0.5 | ' +
        'C5:0.5 B4:0.5 A4:0.5 G4:0.5 F4:0.5 E4:0.5 F4:0.5 D4:0.5 | ' +
        'E5:0.5 D5:0.5 C5:0.5 B4:0.5 A4:0.5 G4:0.5 A4:0.5 B4:0.5 | ' +
        'C5:0.5 B4:0.5 A4:0.5 G4:0.5 F4:0.5 E4:0.5 F4:0.5 D4:0.5 | ' +
        'E5:0.5 D5:0.5 C5:0.5 B4:0.5 A4:0.5 G4:0.5 A4:0.5 B4:0.5 | ' +
        'C5:0.5 B4:0.5 A4:0.5 G4:0.5 F4:0.5 E4:0.5 F4:0.5 D4:0.5 | ' +
        'E5:0.5 D5:0.5 C5:0.5 B4:0.5 A4:0.5 G4:0.5 A4:0.5 B4:0.5 | ' +
        'C5:2 r:2 | ' +
        'E5:0.5 D5:0.5 C5:0.5 B4:0.5 A4:0.5 G4:0.5 A4:0.5 B4:0.5 | ' +
        'C5:0.5 B4:0.5 A4:0.5 G4:0.5 F4:0.5 E4:0.5 F4:0.5 D4:0.5 | ' +
        'E5:0.5 D5:0.5 C5:0.5 B4:0.5 A4:0.5 G4:0.5 A4:0.5 B4:0.5 | ' +
        'C5:0.5 B4:0.5 A4:0.5 G4:0.5 F4:0.5 E4:0.5 F4:0.5 D4:0.5 | ' +
        'C5:2 r:2',
      chords:
        'C G|Am Em|F C|F G|C G|Am Em|F C|F G|C G|Am Em|F C|F G|C'
    },
    {
      id: 'arirang', title: '아리랑', emoji: '🏔️', level: 'normal',
      composer: '한국 전통 민요 (경기)', bpm: 96, barLen: 3,
      desc: '아리랑 아리랑 아라리요',
      melody:
        'C4:1.5 D4:0.5 C4:0.5 D4:0.5 | F4:1.5 G4:0.5 F4:0.5 G4:0.5 | ' +
        'A4:0.5 G4:0.5 A4:0.5 G4:0.5 F4:0.5 D4:0.5 | C4:1.5 D4:0.5 C4:0.5 D4:0.5 | ' +
        'F4:1.5 G4:0.5 F4:0.5 G4:0.5 | A4:0.5 G4:0.5 F4:0.5 D4:0.5 C4:0.5 D4:0.5 | ' +
        'F4:1.5 G4:0.5 F4:1 | F4:3 | ' +
        'C5:2 C5:1 | C5:1 A4:1 G4:1 | A4:0.5 G4:0.5 A4:0.5 F4:0.5 D4:1 | ' +
        'C4:1.5 D4:0.5 C4:0.5 D4:0.5 | ' +
        'F4:1.5 G4:0.5 F4:0.5 G4:0.5 | A4:0.5 G4:0.5 F4:0.5 D4:0.5 C4:0.5 D4:0.5 | ' +
        'F4:1.5 G4:0.5 F4:1 | F4:3',
      chords:
        'F|F|Dm|F|F|Dm|C7 F|F|F|Dm|Dm|F|F|Dm|C7 F|F'
    },
    {
      id: 'doraji', title: '도라지 타령', emoji: '💜', level: 'normal',
      composer: '한국 전통 민요 (경기)', bpm: 108, barLen: 3,
      desc: '도라지 도라지 백도라지',
      melody:
        'A4 A4 A4 | A4 G4 F4 | C5 D5 C5 | A4 G4 F4 | ' +
        'G4 A4 A4 | G4 A4 G4 | F4 D4 C4 | D4:0.5 F4:0.5 D4:0.5 C4:1.5 | ' +
        'A4 A4 A4 | G4 F4 C5 | D5:0.5 C5:0.5 A4 G4 | F4:3 | ' +
        'G4 A4 A4 | A4 G4 A4 | G4 F4 D4 | C4:0.5 D4:0.5 F4:0.5 D4:0.5 C4:1 | ' +
        'D4 D4 F4 | C4 D4 D4 | F4 C4 F4 | F4:0.5 G4:0.5 F4:0.5 G4:1.5 | ' +
        'A4 A4 A4 | A4 G4 F4 | C5 C5 C5 | D5:0.5 C5:0.5 A4 G4 | ' +
        'G4 A4 A4 | A4 G4 A4 | G4 F4 D4 | C4:0.5 D4:0.5 F4:0.5 D4:0.5 C4:1 | ' +
        'D4:0.5 F4:0.5 D4:0.5 C4:1.5 | F4:1.5 G4:0.5 F4:1 | F4:3 | F4:3',
      chords:
        'F|F|C7|F|F|C7|C7|F|F|F|F|C7|F|F|C7|F|F|F|F|C7|F|F|C7|F|F|F|C7|F|F'
    },
    {
      id: 'yankee', title: '양키 두들', emoji: '🥁', level: 'normal',
      composer: '미국 민요 (18세기)', bpm: 120, barLen: 4,
      desc: '행진곡처럼 신나게',
      melody:
        'C4 C4 D4 E4 | C4 E4 D4 G4 | C4 C4 D4 E4 | C4:2 B3:2 | ' +
        'C4 C4 D4 E4 | F4 E4 D4 C4 | B3 G3 A3 B3 | C4:2 r:2 | ' +
        'A4 B4 A4 G4 | A4 B4 C5:2 | G4 A4 G4 F4 | E4:2 G4:2 | ' +
        'A4 B4 A4 G4 | A4 B4 C5 A4 | G4 C5 B4 D5 | C5:2 r:2',
      chords:
        'C|G7|C|G7|C|C|G7|C|F|C|G7|C|F|C|G7|C'
    },
    {
      id: 'greensleeves', title: '그린슬리브스', emoji: '🌿', level: 'normal',
      composer: '영국 민요 (1580년 등록)', bpm: 104, barLen: 3,
      desc: '고풍스러운 영국 가락',
      melody:
        'A4:1 r:2 | C5:1.5 D5:1.5 | E5 F5 E5 | D5:2 B4:1 | ' +
        'G4 A4 B4 | C5:2 A4:1 | A4 G#4 A4 | B4:2 G#4:1 | E4:1.5 A4:1.5 | ' +
        'C5:1.5 D5:1.5 | E5 F5 E5 | D5:2 B4:1 | G4 A4 B4 | ' +
        'C5:1.5 B4:0.75 A4:0.75 | G#4 F#4 G#4 | A4:3 | ' +
        'G5:3 | G5 F#5 E5 | D5:2 B4:1 | G4 A4 B4 | C5:2 A4:1 | ' +
        'A4 G#4 A4 | B4:2 G#4:1 | E4:3 | ' +
        'G5:3 | G5 F#5 E5 | D5:2 B4:1 | G4 A4 B4 | ' +
        'C5:1.5 B4:0.75 A4:0.75 | G#4 F#4 G#4 | A4:3',
      chords:
        'Am|C|Am|G|Em|Am|Am|E|Am|C|Am|G|Em|Am|E|Am|Am|C|G|Em|Am|Am|E|Am|Am|C|G|Em|Am|E|Am'
    },

    /* ================= 도전 (7곡) ================= */
    {
      id: 'elise', title: '엘리제를 위하여', emoji: '🎹', level: 'hard',
      composer: '베토벤 (1810)', bpm: 124, barLen: 4,
      desc: '클래식 대표곡 — 양손 연주',
      melody:
        'E5:0.5 D#5:0.5 E5:0.5 D#5:0.5 E5:0.5 B4:0.5 D5:0.5 C5:0.5 | ' +
        'A4:1 r:0.5 C4:0.5 E4:0.5 A4:0.5 r:1 | ' +
        'B4:1 r:0.5 E4:0.5 G#4:0.5 B4:0.5 r:1 | ' +
        'C5:1 r:0.5 E4:0.5 E5:0.5 D#5:0.5 r:1 | ' +
        'E5:0.5 D#5:0.5 E5:0.5 B4:0.5 D5:0.5 C5:0.5 r:1 | ' +
        'A4:1 r:0.5 C4:0.5 E4:0.5 A4:0.5 r:1 | ' +
        'B4:1 r:0.5 E4:0.5 C5:0.5 B4:0.5 r:1 | ' +
        'A4:2 r:2 | ' +
        'E4:0.5 E5:0.5 D#5:0.5 E5:0.5 D#5:0.5 E5:0.5 B4:0.5 D5:0.5 | ' +
        'C5:1 r:0.5 A4:0.5 C4:0.5 E4:0.5 r:1 | ' +
        'B4:1 r:0.5 E4:0.5 G#4:0.5 B4:0.5 r:1 | ' +
        'C5:1 r:0.5 E4:0.5 E5:0.5 D#5:0.5 r:1 | ' +
        'E5:0.5 D#5:0.5 E5:0.5 B4:0.5 D5:0.5 C5:0.5 r:1 | ' +
        'A4:2 r:2',
      chords:
        'Am|Am|E7|Am|Am|Am|E7|Am|Am|Am|E7|Am|Am|Am'
    },
    {
      id: 'cancan', title: '캉캉', emoji: '🎪', level: 'hard',
      composer: '오펜바흐 (1858)', bpm: 144, barLen: 4,
      desc: '지옥의 갈롭 — 무지 빠르게!',
      melody:
        'C4:2 D4:0.5 F4:0.5 E4:0.5 D4:0.5 | G4:1 G4:1 G4:0.5 A4:0.5 E4:0.5 F4:0.5 | ' +
        'D4:1 D4:1 D4:0.5 F4:0.5 E4:0.5 D4:0.5 | ' +
        'C5:0.5 C5:0.5 B4:0.5 A4:0.5 G4:0.5 F4:0.5 E4:0.5 D4:0.5 | ' +
        'C4:2 D4:0.5 F4:0.5 E4:0.5 D4:0.5 | G4:1 G4:1 G4:0.5 A4:0.5 E4:0.5 F4:0.5 | ' +
        'D4:1 D4:1 D4:0.5 F4:0.5 E4:0.5 D4:0.5 | ' +
        'C4:0.5 G4:0.5 D4:0.5 E4:0.5 C4:2 | ' +
        'C4:2 D4:0.5 F4:0.5 E4:0.5 D4:0.5 | G4:1 G4:1 G4:0.5 A4:0.5 E4:0.5 F4:0.5 | ' +
        'D4:1 D4:1 D4:0.5 F4:0.5 E4:0.5 D4:0.5 | ' +
        'C5:0.5 C5:0.5 B4:0.5 A4:0.5 G4:0.5 F4:0.5 E4:0.5 D4:0.5 | ' +
        'C4:2 D4:0.5 F4:0.5 E4:0.5 D4:0.5 | G4:1 G4:1 G4:0.5 A4:0.5 E4:0.5 F4:0.5 | ' +
        'D4:1 D4:1 D4:0.5 F4:0.5 E4:0.5 D4:0.5 | ' +
        'C4:0.5 G4:0.5 D4:0.5 E4:0.5 C4:2',
      chords:
        'C|C|G7|C|C|C|G7|C|C|C|G7|C|C|C|G7|C'
    },
    {
      id: 'turkish', title: '터키 행진곡', emoji: '🥁', level: 'hard',
      composer: '모차르트 (1784)', bpm: 128, barLen: 4,
      desc: '피아노 소나타 11번 3악장',
      melody:
        'B4:0.5 A4:0.5 G#4:0.5 A4:0.5 C5:0.5 D5:0.5 C5:0.5 B4:0.5 | ' +
        'C5:1 E5:0.5 F5:0.5 E5:0.5 D#5:0.5 E5:1 | ' +
        'B5:0.5 A5:0.5 G#5:0.5 A5:0.5 B5:0.5 A5:0.5 G#5:0.5 A5:0.5 | ' +
        'C6:1 A5:0.5 C6:0.5 B5:0.5 A5:0.5 G5:0.5 A5:0.5 | ' +
        'B5:0.5 A5:0.5 G5:0.5 A5:0.5 B5:0.5 A5:0.5 G5:0.5 A5:0.5 | ' +
        'B5:0.5 A5:0.5 G5:0.5 F#5:0.5 E5:2 | ' +
        'A5:0.5 B5:0.5 C6:0.5 B5:0.5 A5:0.5 G#5:0.5 E5:0.5 r:0.5 | ' +
        'A5:0.5 E5:0.5 F5:0.5 D5:0.5 C5:0.5 B4:0.5 A4:0.5 B4:0.5 | ' +
        'A4:3 r:1 | ' +
        'B4:0.5 A4:0.5 G#4:0.5 A4:0.5 C5:0.5 D5:0.5 C5:0.5 B4:0.5 | ' +
        'C5:1 E5:0.5 F5:0.5 E5:0.5 D#5:0.5 E5:1 | ' +
        'B5:0.5 A5:0.5 G#5:0.5 A5:0.5 B5:0.5 A5:0.5 G#5:0.5 A5:0.5 | ' +
        'C6:1 A5:0.5 C6:0.5 B5:0.5 A5:0.5 G5:0.5 A5:0.5 | ' +
        'B5:0.5 A5:0.5 G5:0.5 A5:0.5 B5:0.5 A5:0.5 G5:0.5 A5:0.5 | ' +
        'B5:0.5 A5:0.5 G5:0.5 F#5:0.5 E5:2 | ' +
        'A5:0.5 B5:0.5 C6:0.5 B5:0.5 A5:0.5 G#5:0.5 E5:0.5 r:0.5 | ' +
        'A5:0.5 E5:0.5 F5:0.5 D5:0.5 C5:0.5 B4:0.5 A4:0.5 B4:0.5 | ' +
        'A4:3 r:1',
      chords:
        'Am|Am|Am|Am|Am|Am|Am|E7|Am|Am|Am|Am|Am|Am|Am|Am|Am|E7|Am'
    },
    {
      id: 'sugarplum', title: '사탕 요정의 춤', emoji: '🧚', level: 'hard',
      composer: '차이콥스키 (1892)', bpm: 112, barLen: 2,
      desc: '호두까기 인형 — 첼레스타의 종소리',
      melody:
        'E5 F#5 | G5 D#5 | E5 F#5 | G5 D#5 | ' +
        'G5:0.5 E5:0.5 G5:0.5 F#5:0.5 | D#5:0.5 E5:0.5 D5:0.25 D5:0.25 D5:0.5 | ' +
        'C#5:0.25 C#5:0.25 C#5:0.5 C5:0.25 C5:0.25 C5:0.5 | ' +
        'B4:0.4 E5:0.4 C5:0.4 E5:0.4 B4:0.4 | ' +
        'G5:0.5 E5:0.5 G5:0.5 F#5:0.5 | C5:0.4 B4:0.4 G4:0.4 G4:0.4 G4:0.4 | ' +
        'F#4:0.25 F#4:0.25 F#4:0.5 E4:0.25 E4:0.25 E4:0.5 | ' +
        'D#4:0.4 F#4:0.4 E4:0.4 F#4:0.4 D#4:0.4 | ' +
        'G5:0.5 E5:0.5 G5:0.5 F#5:0.5 | D#5:0.5 E5:0.5 D5:0.25 D5:0.25 D5:0.5 | ' +
        'C#5:0.25 C#5:0.25 C#5:0.5 C5:0.25 C5:0.25 C5:0.5 | ' +
        'B4:0.4 E5:0.4 C5:0.4 E5:0.4 B4:0.4 | ' +
        'E5 F#5 | G5 D#5 | E5 F#5 | G5:0.5 D#5:0.5 E5:1 | ' +
        'G5:0.5 E5:0.5 G5:0.5 F#5:0.5 | C5:0.4 B4:0.4 G4:0.4 G4:0.4 G4:0.4 | ' +
        'F#4:0.25 F#4:0.25 F#4:0.5 E4:0.25 E4:0.25 E4:0.5 | ' +
        'B4:0.4 E5:0.4 C5:0.4 E5:0.4 B4:0.4',
      chords:
        'Em|C7|Em|C7|C|C|Am|Em|C|C|Am|Em|Em|C7|Em|C7|C|C|Am|Em|C|C|Am|Em'
    },
    {
      id: 'trepak', title: '호두까기 인형 - 트레팍', emoji: '🇷🇺', level: 'hard',
      composer: '차이콥스키 (1892)', bpm: 148, barLen: 2,
      desc: '러시아 춤 — 아주 빠르게',
      melody:
        'G5:0.4 G5:0.4 F#5:0.4 G5:0.4 G5:0.4 | E5:0.5 D5:0.5 C5:0.5 E5:0.5 | ' +
        'D5:0.4 D5:0.4 C#5:0.4 D5:0.4 D5:0.4 | B4:0.5 A4:0.5 G4:0.5 B4:0.25 D5:0.25 | ' +
        'A4:0.34 A4:0.33 D5:0.33 G4:0.33 G4:0.33 D5:0.34 | ' +
        'F#4:0.34 F#4:0.33 D5:0.33 A4:0.33 A4:0.33 D5:0.34 | ' +
        'B4:0.34 B4:0.33 D5:0.33 G4:0.33 G4:0.33 D5:0.34 | ' +
        'A4:0.34 G4:0.33 A4:0.33 D5:0.33 E5:0.33 F#5:0.34 | ' +
        'G5:0.4 G5:0.4 F#5:0.4 G5:0.4 G5:0.4 | E5:0.5 D5:0.5 C5:0.5 E5:0.5 | ' +
        'D5:0.4 D5:0.4 C#5:0.4 D5:0.4 D5:0.4 | B4:0.5 A4:0.5 G4:0.5 B4:0.25 D5:0.25 | ' +
        'A4:0.34 A4:0.33 D5:0.33 G4:0.33 G4:0.33 D5:0.34 | ' +
        'F#4:0.34 F#4:0.33 D5:0.33 A4:0.33 A4:0.33 D5:0.34 | ' +
        'B4:0.34 B4:0.33 D5:0.33 A4:0.33 A4:0.33 D5:0.34 | ' +
        'G4:0.34 E4:0.33 G4:0.33 D5:0.33 E5:0.33 F#5:0.34 | ' +
        'G5:0.4 G5:0.4 F#5:0.4 G5:0.4 G5:0.4 | E5:0.5 D5:0.5 C5:0.5 E5:0.5 | ' +
        'D5:0.4 D5:0.4 C#5:0.4 D5:0.4 D5:0.4 | B4:0.5 A4:0.5 G4:0.5 B4:0.25 D5:0.25 | ' +
        'A4:0.34 A4:0.33 D5:0.33 G4:0.33 G4:0.33 D5:0.34 | ' +
        'F#4:0.34 F#4:0.33 D5:0.33 A4:0.33 A4:0.33 D5:0.34 | ' +
        'B4:0.34 B4:0.33 D5:0.33 G4:0.33 G4:0.33 D5:0.34 | ' +
        'G4:0.5 G5:0.5 G4:0.5 D5:0.25 G5:0.25 | ' +
        'G5:0.4 G5:0.4 F#5:0.4 G5:0.4 G5:0.4 | E5:0.5 D5:0.5 C5:0.5 E5:0.5 | ' +
        'D5:0.4 D5:0.4 C#5:0.4 D5:0.4 D5:0.4 | B4:0.5 A4:0.5 G4:0.5 B4:0.25 D5:0.25 | ' +
        'A4:0.34 A4:0.33 D5:0.33 G4:0.33 G4:0.33 D5:0.34 | ' +
        'F#4:0.34 F#4:0.33 D5:0.33 A4:0.33 A4:0.33 D5:0.34 | ' +
        'G4:0.5 G5:0.5 G4:0.5 D5:0.25 G5:0.25',
      chords:
        'G|C|G|G|D|G|G|D|G|C|G|G|D|G|G|D|G|C|G|G|D|G|G|D|G|C|G|G|D|G|G|D'
    },
    {
      id: 'spring', title: "사계 중 '봄'", emoji: '🌸', level: 'hard',
      composer: '비발디 (1725)', bpm: 128, barLen: 4,
      desc: '새소리처럼 경쾌하게',
      melody:
        'C4:0.5 E4:0.5 E4:0.5 E4:0.5 D4:0.5 C4:0.5 G4:1 | ' +
        'G4:0.5 F4:0.5 E4:0.5 E4:0.5 E4:0.5 D4:0.5 C4:0.5 G4:0.5 | ' +
        'G4:0.5 F4:0.5 E4:0.5 F4:0.5 G4:1 F4:0.5 E4:0.5 | ' +
        'F4:0.5 E4:0.5 D4:1 C4:2 | ' +
        'C4:0.5 E4:0.5 E4:0.5 E4:0.5 D4:0.5 C4:0.5 G4:1 | ' +
        'G4:0.5 F4:0.5 E4:0.5 E4:0.5 E4:0.5 D4:0.5 C4:0.5 G4:0.5 | ' +
        'G4:0.5 F4:0.5 E4:0.5 F4:0.5 G4:1 F4:0.5 E4:0.5 | ' +
        'F4:0.5 E4:0.5 D4:1 C4:2 | ' +
        'C5:0.25 D5:0.25 E5:0.25 F5:0.25 E5:0.25 D5:0.25 C5:0.25 B4:0.25 ' +
        'A4:0.25 B4:0.25 C5:0.25 D5:0.25 E5:0.5 C5:0.5 | ' +
        'G4:0.5 A4:0.5 B4:0.5 C5:0.5 D5:0.5 C5:0.5 B4:0.5 G4:0.5 | ' +
        'C5:0.5 E5:0.5 D5:0.5 C5:0.5 B4:0.5 A4:0.5 G4:1 | ' +
        'F4:0.5 E4:0.5 D4:1 C4:2 | ' +
        'C4:0.5 E4:0.5 E4:0.5 E4:0.5 D4:0.5 C4:0.5 G4:1 | ' +
        'G4:0.5 F4:0.5 E4:0.5 E4:0.5 E4:0.5 D4:0.5 C4:0.5 G4:0.5 | ' +
        'G4:0.5 F4:0.5 E4:0.5 F4:0.5 G4:1 F4:0.5 E4:0.5 | ' +
        'F4:0.5 E4:0.5 D4:1 C4:2',
      chords:
        'C|G7|C|G7|C|G7|C|G7|C|G7|C|G7|C|G7|C|G7'
    },
    {
      id: 'bumblebee', title: '왕벌의 비행', emoji: '🐝', level: 'hard',
      composer: '림스키코르사코프 (1900)', bpm: 152, barLen: 4,
      desc: '가장 어려운 곡 — 벌처럼 부지런히!',
      melody:
        'E5:0.5 D#5:0.5 D5:0.5 C#5:0.5 D5:0.5 C#5:0.5 C5:0.5 B4:0.5 | ' +
        'C5:0.5 B4:0.5 A#4:0.5 A4:0.5 G#4:0.5 G4:0.5 F#4:0.5 F4:0.5 | ' +
        'E4:0.5 D#4:0.5 D4:0.5 C#4:0.5 D4:0.5 C#4:0.5 C4:0.5 B3:0.5 | ' +
        'E4:0.5 D#4:0.5 D4:0.5 C#4:0.5 D4:0.5 C#4:0.5 C4:0.5 B3:0.5 | ' +
        'E4:0.5 D#4:0.5 D4:0.5 C#4:0.5 C4:0.5 F4:0.5 E4:0.5 D#4:0.5 | ' +
        'E4:0.5 D#4:0.5 D4:0.5 C#4:0.5 C4:0.5 C#4:0.5 D4:0.5 D#4:0.5 | ' +
        'E4:0.5 D#4:0.5 D4:0.5 C#4:0.5 C4:0.5 F4:0.5 E4:0.5 D#4:0.5 | ' +
        'E4:0.5 D#4:0.5 D4:0.5 C#4:0.5 C4:0.5 C#4:0.5 D4:0.5 D#4:0.5 | ' +
        'E4:0.5 D#4:0.5 D4:0.5 C#4:0.5 D4:0.5 C#4:0.5 C4:0.5 B3:0.5 | ' +
        'C4:0.5 C#4:0.5 D4:0.5 D#4:0.5 E4:0.5 F4:0.5 E4:0.5 D#4:0.5 | ' +
        'E4:0.5 D#4:0.5 D4:0.5 C#4:0.5 D4:0.5 C#4:0.5 C4:0.5 B3:0.5 | ' +
        'C4:0.5 C#4:0.5 D4:0.5 D#4:0.5 E4:0.5 F#4:0.5 G4:0.5 G#4:0.5 | ' +
        'A4:0.5 G#4:0.5 G4:0.5 F#4:0.5 F4:0.5 A#4:0.5 A4:0.5 G#4:0.5 | ' +
        'A4:0.5 G#4:0.5 G4:0.5 F#4:0.5 F4:0.5 F#4:0.5 G4:0.5 G#4:0.5 | ' +
        'A4:0.5 G#4:0.5 G4:0.5 F#4:0.5 F4:0.5 A#4:0.5 A4:0.5 G#4:0.5 | ' +
        'A4:3 r:1',
      chords:
        'Am|E7|Am|Am|Am|Am|Am|Am|Am|Dm|Am|Am|Dm|Dm|Dm|Am'
    }
  ];

  /* 곡의 연주 길이(박) 와 노트 수 확정 */
  SONGS.forEach(function (s) {
    s.notes = parseMelody(s.melody, s.barLen);
    s.chordList = parseChords(s.chords, s.barLen);
    var endBeat = 0;
    s.notes.forEach(function (n) { endBeat = Math.max(endBeat, n.beat + n.dur); });
    s.chordList.forEach(function (c) { endBeat = Math.max(endBeat, c.beat + c.dur); });
    var barEnd = Math.ceil(endBeat / s.barLen) * s.barLen;
    s.lengthBeats = Math.max(barEnd, endBeat + 2);
    var lo = 999, hi = 0;
    s.notes.forEach(function (n) { lo = Math.min(lo, n.midi); hi = Math.max(hi, n.midi); });
    s.range = [lo, hi];
    s.seconds = Math.round(s.lengthBeats * 60 / s.bpm);
  });

  /* 코드 이름 → MIDI 구성음 */
  function chordNotes(name) {
    var m = /^([A-G])(#|b)?(m|maj|dim|7|m7|maj7|sus)?/.exec(name);
    if (!m) return { root: 60, notes: [60, 64, 67] };
    var root = PITCH[m[1]];
    if (m[2] === '#') root += 1; else if (m[2] === 'b') root -= 1;
    var q = m[3] || '';
    var third = (q === 'm' || q === 'm7' || q === 'dim') ? 3 : 4;
    var fifth = (q === 'dim') ? 6 : 7;
    var pcs = [root, root + third, root + fifth];
    if (q === '7' || q === 'm7') pcs.push(root + 10);
    if (q === 'maj7') pcs.push(root + 11);
    return { root: root, intervals: pcs };
  }

  global.PR = global.PR || {};
  global.PR.nameToMidi = nameToMidi;
  global.PR.midiToName = midiToName;
  global.PR.midiToSolfege = midiToSolfege;
  global.PR.parseMelody = parseMelody;
  global.PR.parseChords = parseChords;
  global.PR.chordNotes = chordNotes;
  global.PR.songs = SONGS;
})(typeof window !== 'undefined' ? window : this);
