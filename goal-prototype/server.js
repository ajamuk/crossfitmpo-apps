// GOAL — juego en directo para eventos de CrossFit Metropolitano
// Quiz con premios/castigos + votación del WOD. Estado en memoria (un evento a la vez).
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const crypto = require('crypto');

const PORT = process.env.PORT || 3070;
const BASE = (process.env.BASE_PATH ?? '/goal').replace(/\/$/, '');
const ADMIN_PIN = process.env.ADMIN_PIN || '1234';
const PUBLIC_URL = process.env.PUBLIC_URL || ''; // p.ej. https://metrotools.example.com

const app = express();
const server = http.createServer(app);
const io = new Server(server, { path: `${BASE}/socket.io` });

// ---------- Datos por defecto ----------
const DEFAULT_QUESTIONS = [
  { q: '¿Cuántas repeticiones tiene el WOD "Murph" de pull-ups?', options: ['50', '100', '150', '200'], correct: 1 },
  { q: '¿Qué significa AMRAP?', options: ['As Many Reps As Possible', 'All Movements Rest And Pause', 'Athletic Max Rep Power', 'Any Move Rapid Pace'], correct: 0 },
  { q: '¿Cuántos minutos dura "Cindy"?', options: ['12', '15', '20', '30'], correct: 2 },
  { q: '¿Qué movimientos tiene "Fran"?', options: ['Clean y burpees', 'Thrusters y pull-ups', 'Snatch y box jumps', 'Deadlift y HSPU'], correct: 1 },
  { q: 'En un EMOM 10\', ¿cada cuánto empiezas una ronda?', options: ['30 segundos', '1 minuto', '2 minutos', 'Cuando quieras'], correct: 1 },
  { q: '¿Cuántos kilos pesa una barra olímpica masculina estándar?', options: ['15 kg', '18 kg', '20 kg', '25 kg'], correct: 2 },
  { q: '¿Qué es un "chipper"?', options: ['Un WOD con muchos ejercicios seguidos', 'Un tipo de kettlebell', 'Un estiramiento', 'Una dieta'], correct: 0 },
  { q: 'Tabata: ¿cuál es el intervalo de trabajo/descanso?', options: ['30/30', '40/20', '20/10', '45/15'], correct: 2 },
];
const DEFAULT_EXERCISES = [
  'Burpees', 'Wall balls', 'Box jumps', 'Kettlebell swings', 'Pull-ups',
  'Thrusters', 'Double unders', 'Remo (cal)', 'Push-ups', 'Air squats',
];
const DEFAULT_PUNISHMENTS = [
  '10 burpees', '20 air squats', '15 push-ups', '30" de plancha', '20 lunges',
  '10 burpees over the bar', '30 jumping jacks', '15 sit-ups', '20" de wall sit', '5 burpees + 10 squats',
];
const DEFAULT_PRIZES = [
  'Inmunidad en el próximo castigo', 'Eliges quién hace tu castigo', '+50 puntos extra',
  'Te saltas una ronda del WOD final', 'Batido gratis 🥤',
];
const DEFAULT_FORMATS = ["AMRAP 12'", "For Time (cap 15')", "EMOM 16'", '3 rondas For Time', 'Chipper (todo seguido)'];
const DEFAULT_REPS = [10, 15, 20, 25];

// ---------- Estado ----------
const newCode = () => String(Math.floor(1000 + Math.random() * 9000));
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

const game = {
  code: newCode(),
  participants: [],            // nombres introducidos por el coach
  players: {},                 // name -> { token, points, connected, log: [] }
  mode: 'lobby',               // lobby | quiz | vote
  punishments: [...DEFAULT_PUNISHMENTS],
  prizes: [...DEFAULT_PRIZES],
  quiz: {
    questions: DEFAULT_QUESTIONS.map((x) => ({ ...x })),
    index: -1, phase: 'idle',  // idle | question | reveal
    seconds: 20, startedAt: 0, endsAt: 0, answers: {}, results: [],
  },
  vote: {
    exercises: [...DEFAULT_EXERCISES], pickCount: 4,
    repOptions: [...DEFAULT_REPS], formats: [...DEFAULT_FORMATS],
    phase: 'idle',             // idle | exercises | reps | format | result
    exVotes: {}, chosen: [], repVotes: {}, reps: {}, formatVotes: {}, format: '',
  },
};
let quizTimer = null;

function tally(votesByPlayer, options) {
  const counts = Object.fromEntries(options.map((o) => [o, 0]));
  for (const v of Object.values(votesByPlayer)) for (const o of [].concat(v)) if (o in counts) counts[o]++;
  return counts;
}
function topN(counts, n) {
  return Object.entries(counts)
    .map(([k, c], i) => ({ k, c, i }))
    .sort((a, b) => b.c - a.c || a.i - b.i)
    .slice(0, n).map((x) => x.k);
}

// Vista que reciben pantallas y jugadores (sin la respuesta correcta antes de revelar)
function publicState() {
  const q = game.quiz, v = game.vote;
  const cur = q.questions[q.index];
  const exCounts = tally(v.exVotes, v.exercises);
  const repCounts = Object.fromEntries(v.chosen.map((ex) => [
    ex, tally(Object.fromEntries(Object.entries(v.repVotes).map(([p, m]) => [p, String(m[ex] ?? '')])), v.repOptions.map(String)),
  ]));
  return {
    code: game.code,
    mode: game.mode,
    participants: game.participants,
    players: Object.entries(game.players).map(([name, p]) => ({ name, points: p.points, connected: p.connected }))
      .sort((a, b) => b.points - a.points),
    quiz: {
      index: q.index, total: q.questions.length, phase: q.phase, endsAt: q.endsAt, seconds: q.seconds,
      question: cur ? { q: cur.q, options: cur.options, correct: q.phase === 'reveal' ? cur.correct : null } : null,
      answeredCount: Object.keys(q.answers).length,
      answered: Object.keys(q.answers),
      results: q.phase === 'reveal' ? q.results : [],
    },
    vote: {
      phase: v.phase, exercises: v.exercises, pickCount: v.pickCount, repOptions: v.repOptions, formats: v.formats,
      exCounts, chosen: v.chosen, repCounts, reps: v.reps,
      formatCounts: tally(v.formatVotes, v.formats), format: v.format,
      voters: Object.keys(v.phase === 'exercises' ? v.exVotes : v.phase === 'reps' ? v.repVotes : v.formatVotes),
    },
  };
}
function adminState() {
  return {
    ...publicState(),
    admin: {
      questions: game.quiz.questions, punishments: game.punishments, prizes: game.prizes,
      answers: game.quiz.answers,
    },
  };
}
function broadcast() {
  io.to('public').emit('state', publicState());
  io.to('admin').emit('state', adminState());
}

// ---------- Lógica del quiz ----------
function startQuestion(i) {
  const q = game.quiz;
  if (!q.questions[i]) return;
  clearTimeout(quizTimer);
  game.mode = 'quiz';
  Object.assign(q, { index: i, phase: 'question', answers: {}, results: [], startedAt: Date.now() });
  q.endsAt = q.startedAt + q.seconds * 1000;
  quizTimer = setTimeout(reveal, q.seconds * 1000 + 300);
}
function reveal() {
  const q = game.quiz;
  if (q.phase !== 'question') return;
  clearTimeout(quizTimer);
  const cur = q.questions[q.index];
  const correctOnes = Object.entries(q.answers).filter(([, a]) => a.choice === cur.correct)
    .sort((a, b) => a[1].at - b[1].at);
  const fastest = correctOnes[0]?.[0];
  q.results = Object.keys(game.players).map((name) => {
    const a = q.answers[name];
    const p = game.players[name];
    if (a && a.choice === cur.correct) {
      const speed = Math.max(0, 1 - (a.at - q.startedAt) / (q.seconds * 1000));
      const pts = 100 + Math.round(speed * 50);
      p.points += pts;
      const prize = name === fastest ? pick(game.prizes) : null;
      return { name, ok: true, pts, prize };
    }
    return { name, ok: false, pts: 0, punishment: pick(game.punishments), noAnswer: !a };
  }).sort((a, b) => (b.ok - a.ok) || (b.pts - a.pts));
  q.phase = 'reveal';
  broadcast();
}

// ---------- Lógica de la votación ----------
function closeVotePhase() {
  const v = game.vote;
  if (v.phase === 'exercises') {
    v.chosen = topN(tally(v.exVotes, v.exercises), v.pickCount);
    v.phase = 'reps';
  } else if (v.phase === 'reps') {
    for (const ex of v.chosen) {
      const per = {};
      for (const [p, m] of Object.entries(v.repVotes)) if (m[ex] != null) per[p] = String(m[ex]);
      v.reps[ex] = Number(topN(tally(per, v.repOptions.map(String)), 1)[0]);
    }
    v.phase = 'format';
  } else if (v.phase === 'format') {
    v.format = topN(tally(v.formatVotes, v.formats), 1)[0];
    v.phase = 'result';
  }
}

// ---------- Sockets ----------
io.on('connection', (socket) => {
  // Un mensaje mal formado de cualquier cliente no debe tumbar el servidor (y perder la partida)
  const on = socket.on.bind(socket);
  socket.on = (ev, fn) => on(ev, (...args) => {
    if (args[0] == null && ev !== 'answer' && ev !== 'disconnect') args[0] = undefined;
    try { fn(...args); } catch (e) { console.error(`[${ev}]`, e.message); }
  });
  socket.on('hello', ({ role, pin, token } = {}, cb = () => {}) => {
    if (role === 'admin') {
      if (pin !== ADMIN_PIN) return cb({ ok: false, error: 'PIN incorrecto' });
      socket.join('admin');
      socket.emit('state', adminState());
      return cb({ ok: true });
    }
    socket.join('public');
    if (token) {
      const entry = Object.entries(game.players).find(([, p]) => p.token === token);
      if (entry) { socket.data.name = entry[0]; entry[1].connected++; broadcast(); return cb({ ok: true, name: entry[0] }); }
    }
    socket.emit('state', publicState());
    cb({ ok: true });
  });

  socket.on('join', ({ code, name } = {}, cb = () => {}) => {
    if (String(code) !== game.code) return cb({ ok: false, error: 'Código incorrecto' });
    if (!game.participants.includes(name)) return cb({ ok: false, error: 'Ese nombre no está en la lista' });
    let p = game.players[name];
    if (p && p.connected > 0) return cb({ ok: false, error: 'Ese jugador ya está conectado en otro móvil' });
    if (!p) p = game.players[name] = { token: '', points: 0, connected: 0 };
    p.token = crypto.randomBytes(12).toString('hex');
    p.connected++;
    socket.data.name = name;
    broadcast();
    cb({ ok: true, name, token: p.token });
  });

  socket.on('answer', (choice) => {
    const name = socket.data.name, q = game.quiz;
    if (!name || q.phase !== 'question' || name in q.answers || Date.now() > q.endsAt) return;
    q.answers[name] = { choice: Number(choice), at: Date.now() };
    broadcast();
    if (Object.keys(q.answers).length >= Object.keys(game.players).length) reveal();
  });

  socket.on('vote', (payload) => {
    const name = socket.data.name, v = game.vote;
    if (!name) return;
    if (v.phase === 'exercises') {
      const list = [...new Set([].concat(payload))].filter((e) => v.exercises.includes(e)).slice(0, v.pickCount);
      v.exVotes[name] = list;
    } else if (v.phase === 'reps' && payload && typeof payload === 'object') {
      const m = {};
      for (const ex of v.chosen) if (v.repOptions.includes(Number(payload[ex]))) m[ex] = Number(payload[ex]);
      v.repVotes[name] = m;
    } else if (v.phase === 'format' && v.formats.includes(payload)) {
      v.formatVotes[name] = payload;
    } else return;
    broadcast();
  });

  socket.on('admin', (action = {}) => {
    if (!socket.rooms.has('admin')) return;
    const { type, data } = action;
    const v = game.vote;
    switch (type) {
      case 'setParticipants': {
        const names = [...new Set(String(data).split('\n').map((s) => s.trim()).filter(Boolean))];
        game.participants = names;
        for (const n of Object.keys(game.players)) if (!names.includes(n)) delete game.players[n];
        break;
      }
      case 'kick': if (game.players[data]) { game.players[data].token = ''; game.players[data].connected = 0; } break;
      case 'newCode': game.code = newCode(); break;
      case 'resetPoints': for (const p of Object.values(game.players)) p.points = 0; break;
      case 'adjustPoints': if (game.players[data?.name]) game.players[data.name].points += Number(data.delta) || 0; break;
      case 'mode': game.mode = ['lobby', 'quiz', 'vote'].includes(data) ? data : 'lobby'; break;
      // Quiz
      case 'setQuestions': if (Array.isArray(data)) game.quiz.questions = data; game.quiz.index = -1; game.quiz.phase = 'idle'; break;
      case 'setLists':
        if (Array.isArray(data?.punishments) && data.punishments.length) game.punishments = data.punishments;
        if (Array.isArray(data?.prizes) && data.prizes.length) game.prizes = data.prizes;
        break;
      case 'setSeconds': game.quiz.seconds = Math.min(120, Math.max(5, Number(data) || 20)); break;
      case 'startQuestion': startQuestion(Number(data)); break;
      case 'reveal': reveal(); return;
      // Votación
      case 'setVoteConfig':
        if (Array.isArray(data?.exercises) && data.exercises.length >= 2) v.exercises = data.exercises;
        if (data?.pickCount) v.pickCount = Math.max(1, Math.min(v.exercises.length, Number(data.pickCount)));
        if (Array.isArray(data?.repOptions) && data.repOptions.length) v.repOptions = data.repOptions.map(Number).filter(Boolean);
        if (Array.isArray(data?.formats) && data.formats.length) v.formats = data.formats;
        break;
      case 'startVote':
        game.mode = 'vote';
        Object.assign(v, { phase: 'exercises', exVotes: {}, chosen: [], repVotes: {}, reps: {}, formatVotes: {}, format: '' });
        break;
      case 'closeVotePhase': closeVotePhase(); break;
      default: return;
    }
    broadcast();
  });

  socket.on('disconnect', () => {
    const p = game.players[socket.data.name];
    if (p && p.connected > 0) { p.connected--; broadcast(); }
  });
});

// ---------- HTTP ----------
const router = express.Router();
router.get('/config.js', (req, res) => {
  res.type('js').send(`window.GOAL_BASE=${JSON.stringify(BASE)};`);
});
router.get('/qr.svg', async (req, res) => {
  const origin = PUBLIC_URL || `${req.headers['x-forwarded-proto'] || req.protocol}://${req.headers['x-forwarded-host'] || req.get('host')}`;
  const url = `${origin}${BASE}/?c=${game.code}`;
  res.type('image/svg+xml').set('Cache-Control', 'no-store')
    .send(await QRCode.toString(url, { type: 'svg', margin: 1, color: { dark: '#000', light: '#fff' } }));
});
router.get('/join-url', (req, res) => {
  const origin = PUBLIC_URL || `${req.headers['x-forwarded-proto'] || req.protocol}://${req.headers['x-forwarded-host'] || req.get('host')}`;
  res.json({ url: `${origin}${BASE}/`, code: game.code });
});
router.use(express.static(require('path').join(__dirname, 'public'), { extensions: ['html'] }));
app.set('trust proxy', true);
app.use(BASE || '/', router);
if (BASE) app.get('/', (req, res) => res.redirect(`${BASE}/`));

server.listen(PORT, () => {
  console.log(`GOAL en http://localhost:${PORT}${BASE}/  (coach: ${BASE}/admin, pantalla: ${BASE}/pantalla)`);
});
