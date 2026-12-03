const $ = selector => document.querySelector(selector);
const state = {
  mode: 'topic',
  studyDepth: 'cram',
  files: [],
  pack: null,
  activeCard: 0,
  activeQuiz: 0,
  score: 0,
  answered: false,
  roomCode: null,
  participantName: '',
  timerSeconds: null, // null = untimed; or e.g. 120, 300, 600
  timeRemaining: null,
  quizStartedAt: null,
  quizFinished: false,
  scores: []
};

let timerIntervalId = null;

const form = $('#pack-form');
const fileInput = $('#files');
const cameraInput = $('#camera');
const status = $('#status');
const STORAGE_KEY = 'exam-sprint-study-pack';
const NAME_STORAGE_KEY = 'exam-sprint-participant-name';
const MAX_FILE_SIZE = 25 * 1024 * 1024;
const MAX_FILES = 30;
const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'text/plain'
]);
const ALLOWED_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.pdf', '.txt']);

function setStatus(message) {
  if (status) status.textContent = message;
}

function isPermittedFile(file) {
  if (!file || typeof file.name !== 'string') return false;
  if (file.size > MAX_FILE_SIZE) return false;
  const ext = file.name.includes('.') ? `.${file.name.split('.').pop().toLowerCase()}` : '';
  const mime = (file.type || '').toLowerCase();
  if (ext === '.pdf' || mime.includes('pdf')) return true;
  return ALLOWED_MIME_TYPES.has(mime) || ALLOWED_EXTENSIONS.has(ext);
}

function updateHeader() {
  const course = $('#course')?.value?.trim() || '';
  const date = $('#exam-date')?.value || '';
  const type = $('#exam-type')?.value || '';
  const depthLabel = state.studyDepth === 'indepth' ? 'In-Depth Study' : 'Fast Cram';

  if ($('#header-course')) {
    $('#header-course').textContent = course || (state.pack ? state.pack.title : 'Your study space');
  }
  if ($('#badge-date')) {
    $('#badge-date').textContent = date
      ? new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(`${date}T12:00:00`))
      : 'Set your exam date';
  }
  if ($('#badge-type')) $('#badge-type').textContent = type;
  const depthBadge = $('#badge-depth');
  if (depthBadge) depthBadge.textContent = depthLabel;
}

function setStudyDepth(depth) {
  state.studyDepth = depth === 'indepth' ? 'indepth' : 'cram';
  const isIndepth = state.studyDepth === 'indepth';

  const cramBtn = $('#depth-cram-btn');
  const indepthBtn = $('#depth-indep-btn');

  if (cramBtn) {
    cramBtn.classList.toggle('active', !isIndepth);
    cramBtn.setAttribute('aria-pressed', String(!isIndepth));
  }
  if (indepthBtn) {
    indepthBtn.classList.toggle('active', isIndepth);
    indepthBtn.setAttribute('aria-pressed', String(isIndepth));
  }

  updateHeader();
}

function setMode(mode) {
  state.mode = mode;
  const isTopic = mode === 'topic';
  const topicBtn = $('#mode-topic-btn');
  const notesBtn = $('#mode-notes-btn');

  if (topicBtn) {
    topicBtn.classList.toggle('active', isTopic);
    topicBtn.setAttribute('aria-selected', String(isTopic));
  }
  if (notesBtn) {
    notesBtn.classList.toggle('active', !isTopic);
    notesBtn.setAttribute('aria-selected', String(!isTopic));
  }

  const packForm = $('#pack-form');
  if (packForm) {
    packForm.classList.toggle('mode-topic', isTopic);
    packForm.classList.toggle('mode-notes', !isTopic);
  }

  const labelText = $('#course-label-text');
  const courseInput = $('#course');
  if (isTopic) {
    if (labelText) labelText.textContent = 'Topic to study';
    if (courseInput) courseInput.placeholder = 'e.g. Operating Systems or Report Writing';
    const consent = $('#consent');
    if (consent) consent.checked = true;
  } else {
    if (labelText) labelText.textContent = 'Course name';
    if (courseInput) courseInput.placeholder = 'e.g. Communication & Technical Writing';
  }
  updateHeader();
}

function makeChip(file, index) {
  const chip = document.createElement('div');
  chip.className = 'file-chip';
  const name = document.createElement('span');
  name.textContent = file.name;
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.setAttribute('aria-label', `Remove ${file.name}`);
  remove.textContent = '×';
  remove.addEventListener('click', () => {
    state.files.splice(index, 1);
    renderFiles();
    setStatus(state.files.length ? `${state.files.length} file${state.files.length === 1 ? '' : 's'} ready.` : '');
  });
  chip.append(name, remove);
  return chip;
}

function renderFiles() {
  if ($('#file-chips')) $('#file-chips').replaceChildren(...state.files.map(makeChip));
}

function addFiles(files) {
  const incoming = [...files];
  if (!incoming.length) return;
  const permitted = incoming.filter(isPermittedFile);
  const remaining = Math.max(0, MAX_FILES - state.files.length);
  const toAdd = permitted.slice(0, remaining);
  state.files.push(...toAdd);
  renderFiles();

  if (permitted.length !== incoming.length) {
    const oversized = incoming.some(f => f && f.size > MAX_FILE_SIZE);
    setStatus(
      oversized
        ? 'One or more files exceeded 25 MB. Supported formats: PDF, JPG, PNG, WEBP, or TXT (up to 25 MB each).'
        : 'Some files were skipped. Supported formats: PDF, JPG, PNG, WEBP, or TXT (up to 25 MB each).'
    );
  } else if (incoming.length > remaining) {
    setStatus(`Added ${toAdd.length} file(s). Maximum is ${MAX_FILES} files.`);
  } else {
    setStatus(`${state.files.length} file${state.files.length === 1 ? '' : 's'} ready.`);
  }
}

function createSubheadingCard(section) {
  const card = document.createElement('article');
  card.className = 'content-card subheading-card';

  const heading = document.createElement('h3');
  heading.textContent = section.subheading;

  const list = document.createElement('ul');
  list.className = 'sub-items-list';

  const validItems = Array.isArray(section.items)
    ? section.items.filter(item => item && item.label && item.detail)
    : [];

  validItems.forEach(item => {
    const li = document.createElement('li');
    const strong = document.createElement('strong');
    strong.textContent = item.label;
    const text = document.createElement('span');
    text.textContent = item.detail;
    li.append(strong, text);
    list.append(li);
  });

  card.append(heading, list);
  return card;
}

function renderSubheadingSections(sections) {
  const wrap = $('#indepth-sections');
  if (!wrap) return;

  const validSections = Array.isArray(sections)
    ? sections.filter(sec => sec && sec.subheading && Array.isArray(sec.items) && sec.items.some(i => i && i.label && i.detail))
    : [];

  if (!validSections.length) {
    wrap.replaceChildren();
    wrap.hidden = true;
    return;
  }

  wrap.replaceChildren(...validSections.map(createSubheadingCard));
  wrap.hidden = false;
}

function renderEndNotes(endNotes) {
  const card = $('#end-notes-card');
  const list = $('#end-notes-list');
  if (!card || !list) return;

  const validNotes = Array.isArray(endNotes)
    ? endNotes.filter(note => note && note.label && note.detail)
    : [];

  if (!validNotes.length) {
    list.replaceChildren();
    card.hidden = true;
    return;
  }

  list.replaceChildren(
    ...validNotes.map(note => {
      const li = document.createElement('li');
      const strong = document.createElement('strong');
      strong.textContent = note.label;
      const text = document.createElement('span');
      text.textContent = note.detail;
      li.append(strong, text);
      return li;
    })
  );
  card.hidden = false;
}

function switchTab(tab) {
  document.querySelectorAll('.tab').forEach(button => button.classList.toggle('active', button.dataset.tab === tab));
  document.querySelectorAll('.panel').forEach(panel => panel.classList.toggle('active', panel.dataset.panel === tab));
}

function stopQuizTimer() {
  if (timerIntervalId) {
    clearInterval(timerIntervalId);
    timerIntervalId = null;
  }
}

function formatClock(seconds) {
  const safe = Math.max(0, Number(seconds) || 0);
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function renderTimerDisplay() {
  const el = $('#quiz-timer');
  if (!el) return;
  if (!state.timerSeconds || state.timeRemaining === null) {
    el.textContent = 'Untimed';
    return;
  }
  el.textContent = formatClock(state.timeRemaining);
}

function startQuizSession(seconds = null) {
  stopQuizTimer();
  state.activeQuiz = 0;
  state.score = 0;
  state.answered = false;
  state.quizFinished = false;
  state.quizStartedAt = Date.now();
  state.timerSeconds = seconds && seconds > 0 ? Number(seconds) : null;
  state.timeRemaining = state.timerSeconds;
  renderTimerDisplay();
  renderQuiz();

  if (state.timerSeconds) {
    timerIntervalId = setInterval(() => {
      state.timeRemaining -= 1;
      renderTimerDisplay();
      if (state.timeRemaining <= 0) {
        stopQuizTimer();
        state.quizFinished = true;
        if ($('#quiz-feedback')) {
          $('#quiz-feedback').textContent = 'Time is up! Submit your name and score to the leaderboard.';
        }
        $('#quiz-options')?.querySelectorAll('input').forEach(input => { input.disabled = true; });
      }
    }, 1000);
  }
}

function renderLeaderboard() {
  const list = $('#leaderboard-list');
  if (!list) return;
  if (!state.scores.length) {
    list.replaceChildren();
    return;
  }
  list.replaceChildren(
    ...state.scores.map((row, idx) => {
      const li = document.createElement('li');
      const timeText = row.elapsed_seconds != null ? ` · ${formatClock(row.elapsed_seconds)}` : '';
      li.textContent = `#${idx + 1} ${row.participant_name} — ${row.score}/${row.total_questions}${timeText}`;
      return li;
    })
  );
}

async function shareCurrentPack() {
  if (!state.pack) return;
  const res = await fetch('/api/shared-packs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pack: state.pack })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Could not share study pack.');
  state.roomCode = data.code;
  if ($('#room-code-display')) $('#room-code-display').textContent = data.code;
  return data.code;
}

async function joinSharedRoom(codeInput, nameInput) {
  const code = String(codeInput || '').trim().toUpperCase();
  const name = String(nameInput || '').trim();
  if (!code) throw new Error('Enter a room code.');
  if (!name) throw new Error('Enter your name so the group knows who played.');

  const res = await fetch(`/api/shared-packs/${encodeURIComponent(code)}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Could not join shared room.');

  state.roomCode = data.code;
  state.participantName = name;
  state.scores = Array.isArray(data.scores) ? data.scores : [];
  try { localStorage.setItem(NAME_STORAGE_KEY, name); } catch (_) {}

  if ($('#room-code-display')) $('#room-code-display').textContent = data.code;
  renderLeaderboard();
  showPack(data.pack, { silent: false });
}

async function submitQuizScore() {
  if (!state.pack || !state.roomCode) {
    throw new Error('Share or join a room code first to post to the group leaderboard.');
  }
  const name = ($('#participant-name')?.value || state.participantName || '').trim();
  if (!name) {
    throw new Error('Enter your name before submitting your score.');
  }
  state.participantName = name;
  try { localStorage.setItem(NAME_STORAGE_KEY, name); } catch (_) {}

  const totalQuestions = (state.pack.quiz || []).length;
  const elapsedSeconds = state.quizStartedAt ? Math.max(0, Math.round((Date.now() - state.quizStartedAt) / 1000)) : null;

  const res = await fetch(`/api/shared-packs/${encodeURIComponent(state.roomCode)}/scores`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      participantName: name,
      score: state.score,
      totalQuestions,
      timerSeconds: state.timerSeconds,
      elapsedSeconds
    })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Could not submit score.');

  await refreshLeaderboard();
  return data.entry;
}

async function refreshLeaderboard() {
  if (!state.roomCode) return;
  const res = await fetch(`/api/shared-packs/${encodeURIComponent(state.roomCode)}`);
  if (!res.ok) return;
  const data = await res.json();
  state.scores = Array.isArray(data.scores) ? data.scores : [];
  renderLeaderboard();
}

function showPack(pack, options = {}) {
  stopQuizTimer();
  state.pack = pack;
  state.activeCard = 0;
  state.activeQuiz = 0;
  state.score = 0;
  state.answered = false;
  state.timerSeconds = null;
  state.timeRemaining = null;
  state.quizStartedAt = Date.now();
  state.quizFinished = false;

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(pack));
  } catch (_) {}

  if ($('#workspace-course')) $('#workspace-course').textContent = pack.title;
  if ($('#course-summary')) $('#course-summary').textContent = pack.summary;
  if ($('#source-note')) {
    $('#source-note').textContent = options.restored
      ? 'Restored from local storage. Ready for calm offline review.'
      : 'Structured for clear reading and steady recall.';
  }

  const terms = $('#key-terms');
  if (terms) {
    terms.replaceChildren(
      ...(pack.keyTerms || []).map(item => {
        const term = document.createElement('dt');
        const definition = document.createElement('dd');
        term.textContent = item.term;
        definition.textContent = item.definition;
        return [term, definition];
      }).flat()
    );
  }

  renderSubheadingSections(pack.sections);
  renderEndNotes(pack.endNotes);
  renderTimerDisplay();

  if ($('#workspace')) $('#workspace').hidden = false;
  if ($('#setup-card')) $('#setup-card').hidden = true;
  renderFlashcard();
  renderQuiz();
  switchTab('summary');
  if (!options.silent && $('#workspace')) $('#workspace').scrollIntoView({ behavior: 'smooth' });
}

function hasSavedPack() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return false;
    const pack = JSON.parse(raw);
    return Boolean(pack && pack.title && pack.summary && Array.isArray(pack.keyTerms));
  } catch (_) {
    return false;
  }
}

function restoreSavedPack() {
  try {
    const savedName = localStorage.getItem(NAME_STORAGE_KEY);
    if (savedName) {
      state.participantName = savedName;
      if ($('#participant-name')) $('#participant-name').value = savedName;
    }
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return false;
    const pack = JSON.parse(raw);
    if (pack && pack.title && pack.summary && Array.isArray(pack.keyTerms)) {
      showPack(pack, { restored: true, silent: true });
      return true;
    }
  } catch (_) {}
  return false;
}

function renderFlashcard() {
  const cards = state.pack.flashcards || [];
  if (!cards.length) {
    $('#card-counter').textContent = 'No flashcards available';
    $('#card-progress').textContent = '0 / 0';
    $('#card-question').textContent = 'The material did not contain enough concepts for flashcards.';
    $('#card-answer').textContent = 'Try another topic or clearer notes.';
    $('#flashcard').disabled = true;
    $('#review-card').disabled = true;
    $('#got-card').disabled = true;
    return;
  }
  const card = cards[state.activeCard];
  $('#card-counter').textContent = `Card ${state.activeCard + 1}`;
  $('#card-progress').textContent = `${state.activeCard + 1} / ${cards.length}`;
  $('#card-question').textContent = card.question;
  $('#card-answer').textContent = card.answer;
  $('#flashcard').disabled = false;
  $('#review-card').disabled = false;
  $('#got-card').disabled = false;
  $('#flashcard').classList.remove('flipped');
}

function advanceCard() {
  state.activeCard = (state.activeCard + 1) % state.pack.flashcards.length;
  renderFlashcard();
}

function renderQuiz() {
  const quiz = state.pack.quiz || [];
  if (!quiz.length) {
    $('#quiz-count').textContent = 'No practice questions available';
    $('#quiz-score').textContent = '0 correct';
    $('#quiz-question').textContent = 'The material did not contain enough content to build a quiz.';
    $('#quiz-options').replaceChildren();
    $('#quiz-feedback').textContent = 'Try another topic and generate a new study pack.';
    $('#toggle-explanation').hidden = true;
    $('#quiz-explanation').hidden = true;
    $('#next-question').disabled = true;
    return;
  }
  const item = quiz[state.activeQuiz];
  state.answered = false;
  $('#next-question').disabled = state.quizFinished;
  $('#quiz-count').textContent = `Question ${state.activeQuiz + 1} of ${quiz.length}`;
  $('#quiz-score').textContent = `${state.score} correct`;
  $('#quiz-question').textContent = item.question;
  $('#quiz-feedback').textContent = '';
  $('#toggle-explanation').hidden = true;
  $('#quiz-explanation').hidden = true;
  $('#quiz-explanation').textContent = item.explanation;

  const options = $('#quiz-options');
  options.replaceChildren(
    ...item.options.map((option, index) => {
      const label = document.createElement('label');
      label.className = 'option';
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'quiz-option';
      radio.value = String(index);
      radio.disabled = state.quizFinished;
      const text = document.createElement('span');
      text.textContent = option;
      radio.addEventListener('change', () => gradeQuiz(index));
      label.append(radio, text);
      return label;
    })
  );
}

function gradeQuiz(index) {
  if (state.answered || state.quizFinished) return;
  state.answered = true;
  const item = state.pack.quiz[state.activeQuiz];
  const labels = [...$('#quiz-options').querySelectorAll('.option')];
  labels.forEach((label, optionIndex) => {
    const radio = label.querySelector('input');
    radio.disabled = true;
    if (optionIndex === item.correctIndex) label.classList.add('correct');
    if (optionIndex === index && index !== item.correctIndex) label.classList.add('incorrect');
  });
  const correct = index === item.correctIndex;
  if (correct) state.score += 1;
  $('#quiz-score').textContent = `${state.score} correct`;
  $('#quiz-feedback').textContent = correct ? 'Correct — steady progress.' : 'Not quite. Read the note below and continue.';
  $('#toggle-explanation').hidden = false;
}

function showOfflineMessage() {
  const savedHint = hasSavedPack()
    ? ' Your previously saved pack is still stored on this device if you want to review it.'
    : '';
  setStatus(`Your internet connection is off. Check your network and try again.${savedHint}`);
}

async function submitPack(event) {
  event.preventDefault();
  const courseOrTopic = $('#course').value.trim();
  if (courseOrTopic.length < 2) {
    return setStatus(state.mode === 'topic' ? 'Enter a topic to study (at least 2 characters).' : 'Enter your course name.');
  }
  if (state.mode === 'notes' && !state.files.length && !$('#pasted-notes').value.trim()) {
    return setStatus('Add a note, image, PDF, text file, or paste your notes.');
  }
  if (!$('#consent').checked) {
    return setStatus('Confirm that you have permission to upload these materials.');
  }

  if (!navigator.onLine) {
    return showOfflineMessage();
  }

  $('#loading').hidden = false;
  $('#submit').disabled = true;
  setStatus('');

  const data = new FormData();
  data.set('mode', state.mode);
  data.set('studyDepth', state.studyDepth);
  data.set('course', courseOrTopic);
  const context = $('#topic-context')?.value?.trim();
  if (context) data.set('topicContext', context);
  data.set('examDate', $('#exam-date').value);
  data.set('examType', $('#exam-type').value);
  data.set('pastedNotes', state.mode === 'notes' ? $('#pasted-notes').value.trim() : '');
  data.set('consent', 'true');
  if (state.mode === 'notes') {
    state.files.forEach(file => data.append('files', file, file.name));
  }

  try {
    const response = await fetch('/api/study-pack', { method: 'POST', body: data });
    const rawText = await response.text();
    let body = {};
    if (rawText) {
      try {
        body = JSON.parse(rawText);
      } catch (_) {
        if (!response.ok) {
          throw new Error('Your internet connection is off or unstable. Check your network and try again.');
        }
        throw new Error('Received an invalid response from the server. Please try again.');
      }
    }
    if (!response.ok) {
      const serverMsg = body.error || 'Could not create this study pack.';
      if (/timeout|connect|network|offline|etimedout|econnreset|enotfound/i.test(serverMsg)) {
        throw new Error('Your internet connection is off or timed out. Check your network and try again.');
      }
      throw new Error(serverMsg);
    }
    showPack(body);
  } catch (error) {
    const msg = error?.message || '';
    const isNetworkError =
      !navigator.onLine ||
      error?.name === 'TypeError' ||
      /network|failed to fetch|load failed|offline|internet connection|timed out|connect/i.test(msg);

    if (isNetworkError) {
      showOfflineMessage();
    } else {
      setStatus(msg || 'Could not create this study pack. Please try again.');
    }
  } finally {
    $('#loading').hidden = true;
    $('#submit').disabled = false;
  }
}

function updateOnlineStatus() {
  const dot = document.querySelector('.status-dot');
  if (!dot) return;
  if (navigator.onLine) {
    dot.innerHTML = '<i></i> Ready';
    dot.style.color = '';
  } else {
    dot.innerHTML = '<i style="background:#d97706"></i> Offline';
    dot.style.color = 'var(--muted)';
  }
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
window.addEventListener('online', updateOnlineStatus);
window.addEventListener('offline', updateOnlineStatus);
updateOnlineStatus();

$('#depth-cram-btn')?.addEventListener('click', () => setStudyDepth('cram'));
$('#depth-indepth-btn')?.addEventListener('click', () => setStudyDepth('indepth'));
$('#mode-topic-btn')?.addEventListener('click', () => setMode('topic'));
$('#mode-notes-btn')?.addEventListener('click', () => setMode('notes'));
['#course', '#exam-date', '#exam-type'].forEach(selector => $(selector)?.addEventListener('input', updateHeader));
$('#choose-files')?.addEventListener('click', () => fileInput.click());
$('#snap-notes')?.addEventListener('click', () => cameraInput.click());
fileInput?.addEventListener('change', () => {
  addFiles(fileInput.files);
  fileInput.value = '';
});
cameraInput?.addEventListener('change', () => {
  addFiles(cameraInput.files);
  cameraInput.value = '';
});

const dropzone = $('#dropzone');
if (dropzone) {
  ['dragenter', 'dragover'].forEach(type =>
    dropzone.addEventListener(type, event => {
      event.preventDefault();
      dropzone.classList.add('dragging');
    })
  );
  ['dragleave', 'drop'].forEach(type =>
    dropzone.addEventListener(type, event => {
      event.preventDefault();
      dropzone.classList.remove('dragging');
    })
  );
  dropzone.addEventListener('drop', event => addFiles(event.dataTransfer.files));
  dropzone.addEventListener('click', event => {
    if (event.target.closest('button')) return;
    fileInput.click();
  });
  dropzone.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      fileInput.click();
    }
  });
}

form?.addEventListener('submit', submitPack);
document.querySelectorAll('.tab').forEach(button => button.addEventListener('click', () => switchTab(button.dataset.tab)));
$('#flashcard')?.addEventListener('click', () => $('#flashcard').classList.toggle('flipped'));
$('#review-card')?.addEventListener('click', advanceCard);
$('#got-card')?.addEventListener('click', advanceCard);
$('#next-question')?.addEventListener('click', () => {
  state.activeQuiz = (state.activeQuiz + 1) % state.pack.quiz.length;
  renderQuiz();
});
$('#toggle-explanation')?.addEventListener('click', () => {
  const explanation = $('#quiz-explanation');
  explanation.hidden = !explanation.hidden;
  $('#toggle-explanation').textContent = explanation.hidden ? 'Show explanation' : 'Hide explanation';
});
$('#save-local')?.addEventListener('click', () => {
  if (!state.pack) return;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state.pack));
  $('#save-status').textContent = 'Saved on this device.';
});
$('#print-pack')?.addEventListener('click', () => window.print());
$('#new-pack')?.addEventListener('click', () => {
  stopQuizTimer();
  $('#workspace').hidden = true;
  $('#setup-card').hidden = false;
  state.files = [];
  renderFiles();
  setStatus('');
  setStudyDepth(state.studyDepth);
  setMode(state.mode);
  window.scrollTo({ top: 0, behavior: 'smooth' });
});

setStudyDepth('cram');
setMode('topic');
updateHeader();
restoreSavedPack();
