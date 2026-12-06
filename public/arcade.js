const BEST_SCORES_KEY = 'exam-sprint-arcade-best';

const GAMES = [
  { id: 'match', icon: '⚡', accent: '#38bdf8', name: 'Speed Match', sub: '10 Pairs • Beat the Clock' },
  { id: 'blitz', icon: '🔥', accent: '#fb923c', name: 'True / False Blitz', sub: 'Fast Calls • Streak Bonus' },
  { id: 'fill', icon: '🧩', accent: '#a78bfa', name: 'Fill the Blank', sub: '4 Chips • Quick Recall' },
  { id: 'scramble', icon: '🔤', accent: '#34d399', name: 'Term Scramble', sub: 'Unscramble Key Terms' },
  { id: 'sudden', icon: '💀', accent: '#f87171', name: 'Sudden Death', sub: '1 Life • High-Score Run' }
];

let muted = false;
let activeTimer = null;
let bestScores = loadBest();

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

function playBeep(type) {
  if (muted) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type === 'win' ? 'triangle' : 'sawtooth';
    osc.frequency.setValueAtTime(type === 'win' ? 587 : 190, ctx.currentTime);
    if (type === 'win') osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.16);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.17);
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

function randomBool() {
  return Math.random() < 0.5;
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
            <h3>🕹️ Study Arcade</h3>
            <p>Pick a mini-game to drill your terms &amp; flashcards fast.</p>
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
      renderHub();
    });

    host.querySelectorAll('.game-tile').forEach(btn => {
      btn.addEventListener('click', () => startGame(btn.dataset.game));
    });
  }

  function startGame(gameId) {
    const pack = getPack();
    const pairs = buildPairs(pack);
    if (!pairs.length) {
      host.innerHTML = `<div class="arcade-wrap"><p>Generate a study pack first to play mini-games.</p></div>`;
      return;
    }

    let score = 0;
    let combo = 0;
    let lives = gameId === 'sudden' ? 1 : 3;
    const totalTime = gameId === 'match' ? 60 : 45;
    let timeLeft = totalTime;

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
              <button type="button" class="arcade-pill-btn" id="back-hub-btn">All Games</button>
            </div>
          </div>
        </div>
      `;
      host.querySelector('#replay-game-btn')?.addEventListener('click', () => startGame(gameId));
      host.querySelector('#back-hub-btn')?.addEventListener('click', renderHub);
    }

    function tickTimer(onExpire) {
      clearGameTimer();
      activeTimer = setInterval(() => {
        timeLeft -= 1;
        const fill = host.querySelector('#arcade-timer-fill');
        const label = host.querySelector('#arcade-time-label');
        if (fill) {
          const pct = Math.max(0, (timeLeft / totalTime) * 100);
          fill.style.width = `${pct}%`;
          fill.classList.toggle('danger', pct <= 25);
        }
        if (label) label.textContent = `${Math.max(0, timeLeft)}s`;
        if (timeLeft <= 0) {
          clearGameTimer();
          onExpire();
        }
      }, 1000);
    }

    function hudHtml() {
      return `
        <div class="hud-bar">
          <button type="button" class="arcade-pill-btn" id="exit-game-btn">← Games</button>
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
      if (ok) {
        combo += 1;
        score += 100 * Math.max(1, combo);
        playBeep('win');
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
      if (fb) fb.textContent = msg;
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
            const ended = award(true, `Matched! (${matchedCount}/10)`, arena);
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

    let deck = shuffle(pairs);
    let deckIndex = 0;
    tickTimer(() => endRun("Time's Up!"));

    function drawNextPair() {
      if (deckIndex >= deck.length) {
        deck = shuffle(pairs);
        deckIndex = 0;
      }
      const item = deck[deckIndex];
      deckIndex += 1;
      return item;
    }

    function renderRound() {
      const current = drawNextPair();
      const candidates = pairs.filter(p => p.answer !== current.answer);
      const decoy = candidates.length
        ? candidates[Math.floor(Math.random() * candidates.length)]
        : current;
      const isTrueStatement = candidates.length ? randomBool() : true;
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
            const ended = award(ok, ok ? 'Spot on!' : `Actually ${isTrueStatement ? 'TRUE' : 'FALSE'}!`, arena);
            if (!ended) setTimeout(renderRound, 320);
          });
        });
      } else if (gameId === 'fill') {
        const choices = shuffle([current, ...shuffle(pairs.filter(p => p !== current)).slice(0, 3)]);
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
