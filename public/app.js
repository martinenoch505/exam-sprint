const BEST_SCORES_KEY = 'exam-sprint-minigames-best';

const GAMES = [
  { id: 'match', icon: '⚡', accent: '#38bdf8', name: 'Speed Match', sub: '10 Pairs • +10s Per Match' },
  { id: 'blitz', icon: '🔥', accent: '#fb923c', name: 'True / False Blitz', sub: 'Random Calls • +10s Streak' },
  { id: 'fill', icon: '🧩', accent: '#a78bfa', name: 'Fill the Blank', sub: '4 Chips • Quick Recall' },
  { id: 'scramble', icon: '🔤', accent: '#34d399', name: 'Term Scramble', sub: 'Unscramble Key Terms' },
  { id: 'sudden', icon: '💀', accent: '#f87171', name: 'Sudden Death', sub: '1 Life • High-Score Run' }
];

let muted = false;
let activeTimer = null;
let bestScores = loadBest();
let audioCtx = null;

function loadBest() {
  try { return JSON.parse(localStorage.getItem(BEST_SCORES_KEY) || '{}'); }
  catch (_) { return {}; }
}

function saveBest(gameId, score) {
  if ((bestScores[gameId] || 0) < score) {
    bestScores[gameId] = score;
    try { localStorage.setItem(BEST_SCORES_KEY, JSON.stringify(bestScores)); } catch (_) {}
  }
}

function getAudioCtx() {
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) audioCtx = new Ctx();
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function tone(freq, startOffset, duration, type = 'triangle', volume = 0.24) {
  const ctx = getAudioCtx();
  if (!ctx) return;
  const now = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.linearRampToValueAtTime(volume, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

function playBeep(type, combo = 1) {
  if (muted) return;
  try {
    if (type === 'win') {
      const pitchBoost = Math.min(combo - 1, 6) * 35;
      tone(523.25 + pitchBoost, 0, 0.09, 'triangle', 0.26);
      tone(659.25 + pitchBoost, 0.07, 0.09, 'triangle', 0.26);
      tone(783.99 + pitchBoost, 0.14, 0.16, 'triangle', 0.28);
    } else {
      tone(220, 0, 0.14, 'sawtooth', 0.24);
      tone(146.83, 0.11, 0.22, 'sawtooth', 0.24);
    }
  } catch (_) {}
}

function clearGameTimer() {
  if (activeTimer) {
    clearInterval(activeTimer);
    activeTimer = null;
  }
}

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function buildPairs(pack) {
  const pairs = [];
  (pack?.keyTerms || []).forEach(t => {
    if (t?.term && t?.definition) pairs.push({ prompt: t.term, answer: t.definition });
  });
  (pack?.flashcards || []).forEach(c => {
    if (c?.question && c?.answer) pairs.push({ prompt: c.question, answer: c.answer });
  });
  while (pairs.length > 0 && pairs.length < 10) {
    pairs.push(pairs[pairs.length % Math.min(pairs.length, 4)]);
  }
  return shuffle(pairs);
}

export function mountFlashcardArcade(containerSelector, getPack) {
  const host = document.querySelector(containerSelector);
  if (!host) return;

  function renderHub() {
    clearGameTimer();
    host.innerHTML = `
      <div class="arcade-wrap">
        <div class="arcade-top">
          <div class="arcade-title-group">
            <h3>🕹️ Study Minigames</h3>
            <p>Pick a word or recall minigame to drill your terms &amp; flashcards fast.</p>
          </div>
          <div class="arcade-controls">
            <button type="button" class="arcade-pill-btn" id="arcade-mute-btn">${muted ? '🔇 Muted' : '🔊 Sound On'}</button>
          </div>
        </div>
        <div class="arcade-grid">
          ${GAMES.map(g => `
            <button type="button" class="game-tile" style="--accent:${g.accent}" data-game="${g.id}">
              <span class="game-badge">${g.icon}</span>
              <span class="game-tile-name">${g.name}</span>
              <span class="game-tile-sub">${g.sub}</span>
              <span class="game-tile-best">Best: ${bestScores[g.id] || 0}</span>
            </button>
          `).join('')}
        </div>
      </div>
    `;

    host.querySelector('#arcade-mute-btn')?.addEventListener('click', () => {
      muted = !muted;
      if (!muted) playBeep('win', 1);
      renderHub();
    });

    host.querySelectorAll('.game-tile').forEach(btn => {
      btn.addEventListener('click', () => {
        getAudioCtx();
        startGame(btn.dataset.game);
      });
    });
  }

  function startGame(gameId) {
    const pack = getPack();
    const pairs = buildPairs(pack);
    if (!pairs.length) {
      host.innerHTML = `<div class="arcade-wrap"><p>Generate a study pack first to play minigames.</p></div>`;
      return;
    }

    let score = 0;
    let combo = 0;
    let lives = gameId === 'sudden' ? 1 : 3;
    const totalTime = gameId === 'match' ? 60 : 45;
    const maxCap = totalTime + 20;
    let timeLeft = totalTime;

    function syncTimerUI() {
      const fill = host.querySelector('#arcade-timer-fill');
      const label = host.querySelector('#arcade-time-label');
      if (fill) {
        const pct = Math.max(0, Math.min(100, (timeLeft / totalTime) * 100));
        fill.style.width = `${pct}%`;
        fill.classList.toggle('danger', timeLeft <= 10);
      }
      if (label) label.textContent = `${Math.max(0, timeLeft)}s`;
    }

    function endRun(title) {
      clearGameTimer();
      saveBest(gameId, score);
      host.innerHTML = `
        <div class="arcade-wrap">
          <div class="arena-box" style="text-align:center">
            <h3>${title}</h3>
            <p>Final Score: <strong>${score}</strong> · Best: <strong>${bestScores[gameId] || 0}</strong></p>
            <div style="display:flex;gap:0.6rem;justify-content:center;margin-top:0.8rem">
              <button type="button" class="arcade-pill-btn" id="replay-game-btn">Play Again</button>
              <button type="button" class="arcade-pill-btn" id="back-hub-btn">All Minigames</button>
            </div>
          </div>
        </div>
      `;
      host.querySelector('#replay-game-btn')?.addEventListener('click', () => startGame(gameId));
      host.querySelector('#back-hub-btn')?.addEventListener('click', renderHub);
    }

    function tickTimer(onExpire) {
      clearGameTimer();
      syncTimerUI();
      activeTimer = setInterval(() => {
        timeLeft -= 1;
        syncTimerUI();
        if (timeLeft <= 0) {
          clearGameTimer();
          onExpire();
        }
      }, 1000);
    }

    function hudHtml() {
      return `
        <div class="hud-bar">
          <button type="button" class="arcade-pill-btn" id="exit-game-btn">← Minigames</button>
          <div class="hud-stats">
            <span>Score: <strong id="hud-score">${score}</strong></span>
            <span>🔥 <strong id="hud-combo">${combo}x</strong></span>
            <span>${'❤️'.repeat(Math.max(0, lives)) || '💀'}</span>
            <span id="arcade-time-label">${timeLeft}s</span>
          </div>
        </div>
        <div class="timer-track"><div class="timer-fill" id="arcade-timer-fill"></div></div>
      `;
    }

    function award(ok, msg, arenaEl) {
      let bonusNote = '';
      if (ok) {
        combo += 1;
        score += 100 * Math.max(1, combo);
        timeLeft = Math.min(maxCap, timeLeft + 10);
        syncTimerUI();
        bonusNote = ' (+10s)';
        playBeep('win', combo);
        arenaEl?.classList.remove('flash-bad');
        arenaEl?.classList.add('flash-ok');
      } else {
        combo = 0;
        lives -= 1;
        playBeep('lose');
        arenaEl?.classList.remove('flash-ok');
        arenaEl?.classList.add('flash-bad');
      }
      saveBest(gameId, score);
      const fb = host.querySelector('#arcade-feedback');
      if (fb) fb.textContent = `${msg}${bonusNote}`;
      if (lives <= 0) {
        setTimeout(() => endRun('Game Over!'), 450);
        return true;
      }
      return false;
    }

    if (gameId === 'match') {
      const sample = pairs.slice(0, 10);
      const lefts = shuffle(sample.map((p, idx) => ({ id: idx, text: p.prompt })));
      const rights = shuffle(sample.map((p, idx) => ({ id: idx, text: p.answer })));
      let pickedLeft = null;
      let matchedCount = 0;

      host.innerHTML = `
        <div class="arcade-wrap">
          <div class="arena-box" id="game-arena">
            ${hudHtml()}
            <div class="match-grid">
              <div style="display:flex;flex-direction:column;gap:0.5rem" id="match-left">
                ${lefts.map(item => `<button type="button" class="match-btn" data-id="${item.id}">${item.text}</button>`).join('')}
              </div>
              <div style="display:flex;flex-direction:column;gap:0.5rem" id="match-right">
                ${rights.map(item => `<button type="button" class="match-btn" data-id="${item.id}">${item.text}</button>`).join('')}
              </div>
            </div>
            <div class="arcade-feedback" id="arcade-feedback">Tap a prompt on the left, then its match on the right.</div>
          </div>
        </div>
      `;

      host.querySelector('#exit-game-btn')?.addEventListener('click', renderHub);
      tickTimer(() => endRun("Time's Up!"));

      const arena = host.querySelector('#game-arena');
      host.querySelectorAll('#match-left .match-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          host.querySelectorAll('#match-left .match-btn').forEach(b => b.classList.remove('selected'));
          btn.classList.add('selected');
          pickedLeft = Number(btn.dataset.id);
        });
      });

      host.querySelectorAll('#match-right .match-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          if (pickedLeft === null) return;
          const rightId = Number(btn.dataset.id);
          const leftBtn = host.querySelector(`#match-left .match-btn[data-id="${pickedLeft}"]`);
          if (pickedLeft === rightId) {
            leftBtn?.classList.remove('selected');
            leftBtn?.classList.add('matched');
            btn.classList.add('matched');
            matchedCount += 1;
            pickedLeft = null;
            const ended = award(true, `Matched! (${matchedCount}/${sample.length})`, arena);
            if (!ended && matchedCount === sample.length) endRun('Board Cleared! 🎉');
          } else {
            leftBtn?.classList.remove('selected');
            pickedLeft = null;
            award(false, 'Mismatch! Try another pair.', arena);
          }
          if (host.querySelector('#hud-score')) {
            host.querySelector('#hud-score').textContent = score;
            host.querySelector('#hud-combo').textContent = `${combo}x`;
          }
        });
      });
      return;
    }

    const deck = shuffle(pairs);
    let step = 0;
    tickTimer(() => endRun("Time's Up!"));

    function renderRound() {
      const current = deck[step % deck.length];
      const isTrueStatement = Math.random() < 0.5;
      const decoys = deck.filter(item => item !== current);
      const decoy = decoys.length
        ? decoys[Math.floor(Math.random() * decoys.length)]
        : current;
      const shownAnswer = isTrueStatement ? current.answer : decoy.answer;

      host.innerHTML = `
        <div class="arcade-wrap">
          <div class="arena-box" id="game-arena">
            ${hudHtml()}
            <div id="round-body"></div>
            <div class="arcade-feedback" id="arcade-feedback"></div>
          </div>
        </div>
      `;

      host.querySelector('#exit-game-btn')?.addEventListener('click', renderHub);
      syncTimerUI();
      const arena = host.querySelector('#game-arena');
      const body = host.querySelector('#round-body');

      if (gameId === 'blitz' || gameId === 'sudden') {
        body.innerHTML = `
          <div class="blitz-card">
            <div style="font-size:0.85rem;opacity:0.75">Prompt: <strong>${current.prompt}</strong></div>
            <div style="font-size:1.05rem;margin-top:0.4rem">"${shownAnswer}"</div>
          </div>
          <div class="blitz-actions">
            <button type="button" class="smash-true" data-val="true">TRUE</button>
            <button type="button" class="smash-false" data-val="false">FALSE</button>
          </div>
        `;
        body.querySelectorAll('button').forEach(btn => {
          btn.addEventListener('click', () => {
            const guess = btn.dataset.val === 'true';
            const ok = guess === isTrueStatement;
            step += 1;
            const ended = award(ok, ok ? 'Spot on!' : `Actually ${isTrueStatement ? 'TRUE' : 'FALSE'}!`, arena);
            if (!ended) setTimeout(renderRound, 320);
          });
        });
      } else if (gameId === 'fill') {
        const choices = shuffle([current, ...shuffle(decoys).slice(0, 3)]);
        body.innerHTML = `
          <div class="fill-card">
            <p style="margin:0 0 0.4rem;opacity:0.8">Match the right prompt to this clue:</p>
            <strong>${current.answer}</strong>
          </div>
          <div class="chip-row">
            ${choices.map(c => `<button type="button" class="choice-chip" data-ans="${encodeURIComponent(c.prompt)}">${c.prompt}</button>`).join('')}
          </div>
        `;
        body.querySelectorAll('.choice-chip').forEach(chip => {
          chip.addEventListener('click', () => {
            const picked = decodeURIComponent(chip.dataset.ans);
            const ok = picked === current.prompt;
            step += 1;
            const ended = award(ok, ok ? 'Locked in!' : `Answer: ${current.prompt}`, arena);
            if (!ended) setTimeout(renderRound, 350);
          });
        });
      } else {
        const cleanWord = current.prompt.replace(/[^a-zA-Z]/g, '').toUpperCase().slice(0, 10) || 'SPRINT';
        const tiles = shuffle(cleanWord.split('').map((ch, idx) => ({ id: idx, ch })));
        let built = '';
        body.innerHTML = `
          <div class="scramble-card">
            <p style="margin:0 0 0.4rem;opacity:0.8">Clue: ${current.answer}</p>
            <div style="font-size:1.25rem;letter-spacing:0.2em;font-weight:800" id="scramble-out">_</div>
          </div>
          <div class="letter-pool">
            ${tiles.map(t => `<button type="button" class="letter-tile" data-ch="${t.ch}">${t.ch}</button>`).join('')}
          </div>
        `;
        body.querySelectorAll('.letter-tile').forEach(tile => {
          tile.addEventListener('click', () => {
            tile.classList.add('used');
            built += tile.dataset.ch;
            const out = body.querySelector('#scramble-out');
            if (out) out.textContent = built;
            if (built.length === cleanWord.length) {
              const ok = built === cleanWord;
              step += 1;
              const ended = award(ok, ok ? `Unscrambled: ${cleanWord}!` : `Word was ${cleanWord}`, arena);
              if (!ended) setTimeout(renderRound, 450);
            }
          });
        });
      }
    }

    renderRound();
  }

  renderHub();
}
