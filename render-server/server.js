require('dotenv').config();
const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const TelegramBot = require('node-telegram-bot-api');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const BOT_TOKEN = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
const SUPER_ADMIN_ID = parseInt(process.env.SUPER_ADMIN_ID || '8453381252', 10);
const ENV_EXTERNAL_API_KEY = (process.env.EXTERNAL_API_KEY || '').trim();

const DB_FILE = path.join(__dirname, 'data', 'smartboard_db.json');
const ONLINE_TIMEOUT_MS = 15000;
const DIVIDER = '────────────────────';
const { ensureDeployReset, wipeAllData, writeBuildDeployId, parseEnvItAdmins, LAST_DEPLOY_FILE } = require('./scripts/reset-data');

// Har yangi deploy yoki ōzgarişda eski ma’lumotlarni tegi bilan tozalaş
ensureDeployReset();

if (!fs.existsSync(path.join(__dirname, 'data'))) {
  fs.mkdirSync(path.join(__dirname, 'data'), { recursive: true });
}

// ==========================================
// YORDAMCHI FUNKSIYALAR
// ==========================================
function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function normalizeId(val) {
  return String(val || '').trim().toUpperCase();
}

function stripColons(val) {
  return normalizeId(val).replace(/:/g, '');
}

function isMeaningfulMac(mac) {
  const clean = normalizeId(mac);
  return (
    clean.length >= 10 &&
    clean !== 'UNKNOWN' &&
    clean !== 'N/A' &&
    clean !== '02:00:00:00:00:00'
  );
}

function looksLikeMacOrDeviceId(val) {
  const clean = normalizeId(val);
  const macRegex = /^([0-9A-F]{2}[:\-]){5}[0-9A-F]{2}$/;
  const boardRegex = /^BOARD_[A-Z0-9_-]{3,}$/;
  return macRegex.test(clean) || boardRegex.test(clean);
}

function isValidDeviceIdInput(val) {
  const clean = normalizeId(val);
  return clean.length >= 4 && clean.length <= 40 && /^[A-Z0-9_:-]+$/.test(clean);
}

function stripBotMention(rawText) {
  return String(rawText || '').replace(/^(\/[a-zA-Z0-9_]+)@[a-zA-Z0-9_]+(?=\s|$)/, '$1');
}

function getFormattedTime() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  const date = `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
  return `${time}/${date}`;
}

function getRoleLabel(role) {
  if (role === 'SUPER_ADMIN') return 'Boş Super Admin';
  if (role === 'IT_ADMIN') return 'IT Admin';
  if (role === 'TEACHER') return 'Ōqituvçi';
  return 'Foydalanuvçi';
}

// ==========================================
// MA'LUMOTLAR BAZASI
// ==========================================
function loadDatabase() {
  const defaultItAdmins = [
    { id: 8223415949, name: 'Husniddin', addedAt: getFormattedTime() },
    ...parseEnvItAdmins()
  ];

  const generateEpoch = () => `ep_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const defaultData = {
    deployEpoch: generateEpoch(),
    superAdminId: SUPER_ADMIN_ID,
    itAdmins: defaultItAdmins,
    teachers: [],
    rooms: [],
    logs: [],
    apiKeys: []
  };

  try {
    if (fs.existsSync(DB_FILE)) {
      const content = fs.readFileSync(DB_FILE, 'utf8');
      const parsed = JSON.parse(content);

      if (Array.isArray(parsed.rooms)) {
        parsed.rooms = parsed.rooms.filter(
          (r) =>
            r &&
            r.id &&
            !String(r.id).includes('Yangi') &&
            r.name !== 'Yangi xona qo\'shish' &&
            r.name !== 'Yangi xona qōşiş' &&
            String(r.id).trim().length >= 4
        );
      }

      const mergedItAdmins = Array.isArray(parsed.itAdmins) ? [...parsed.itAdmins] : [];
      for (const admin of defaultItAdmins) {
        if (!mergedItAdmins.some((a) => Number(a.id) === Number(admin.id))) {
          mergedItAdmins.push(admin);
        }
      }

      const finalData = {
        ...defaultData,
        ...parsed,
        deployEpoch: parsed.deployEpoch || defaultData.deployEpoch,
        itAdmins: mergedItAdmins,
        apiKeys: Array.isArray(parsed.apiKeys) ? parsed.apiKeys : [],
        superAdminId: SUPER_ADMIN_ID
      };
      saveDatabase(finalData);
      return finalData;
    }
  } catch (err) {
    console.error('Baza yuklaşda xatolik:', err);
  }

  saveDatabase(defaultData);
  return defaultData;
}

function saveDatabase(data) {
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2), 'utf8');
  } catch (err) {
    console.error('Baza saqlaşda xatolik:', err);
  }
}

const db = loadDatabase();

function resetEntireDatabase(actorName = 'Admin') {
  const preservedState = {
    superAdminId: SUPER_ADMIN_ID,
    itAdmins: Array.isArray(db.itAdmins) ? [...db.itAdmins] : [],
    apiKeys: Array.isArray(db.apiKeys) ? [...db.apiKeys] : []
  };

  wipeAllData(preservedState);
  const newDeployId = writeBuildDeployId() || `manual_${Date.now()}`;
  try {
    fs.writeFileSync(LAST_DEPLOY_FILE, newDeployId, 'utf8');
  } catch (_) {}

  const freshDb = loadDatabase();
  freshDb.teachers = [];
  freshDb.rooms = [];
  freshDb.logs = [];
  Object.keys(db).forEach((key) => delete db[key]);
  Object.assign(db, freshDb);
  saveDatabase(db);

  connectedBoards.clear();
  boardQueues.clear();
  notifiedNewBoards.clear();
  activeLessons.clear();
  chatStates.clear();

  console.log(`[SYSTEM RESET] Barcha ma’lumotlar tozalandi (${actorName}). Saqlandi: ${db.itAdmins.length} IT Admin, ${db.apiKeys.length} API kalit.`);
  return db;
}

function logAccess(userId, userName, role, action) {
  const entry = {
    timestamp: getFormattedTime(),
    userId: Number(userId) || 0,
    userName: userName || 'Tizim',
    role: getRoleLabel(role) || role || 'Foydalanuvçi',
    action: action || ''
  };
  db.logs.unshift(entry);
  if (db.logs.length > 500) db.logs = db.logs.slice(0, 500);
  saveDatabase(db);
}

function checkUserRole(userId) {
  const numId = Number(userId);
  if (numId === SUPER_ADMIN_ID) {
    return { isAuthorized: true, role: 'SUPER_ADMIN', name: 'Boş Admin' };
  }
  const it = db.itAdmins.find((a) => Number(a.id) === numId);
  if (it) return { isAuthorized: true, role: 'IT_ADMIN', name: it.name };
  const t = db.teachers.find((tc) => Number(tc.id) === numId);
  if (t) return { isAuthorized: true, role: 'TEACHER', name: t.name };
  return { isAuthorized: false, role: 'UNAUTHORIZED' };
}

// ==========================================
// DOSKALAR, NAVBATLAR VA SESSIYALAR XOTIRASI
// ==========================================
const connectedBoards = new Map();
const boardQueues = new Map();
const notifiedNewBoards = new Set();
const activeLessons = new Map(); // boardKeyOrRoomId -> { chatId, teacherName, roomTitle, startedAt }
const chatStates = new Map();    // chatId -> { step, payload, updatedAt }

function resolveBoardKey(mac, boardId, hardwareId, ip) {
  const cleanMac = normalizeId(mac);
  const cleanBoardId = normalizeId(boardId);
  const cleanHwId = normalizeId(hardwareId);

  if (isMeaningfulMac(cleanMac)) {
    return cleanMac;
  }
  if (cleanBoardId && cleanBoardId !== 'UNKNOWN' && cleanBoardId !== 'N/A') {
    return cleanBoardId;
  }
  if (cleanHwId && cleanHwId !== 'UNKNOWN' && cleanHwId !== 'N/A') {
    return cleanHwId;
  }
  return `BOARD_IP_${String(ip || 'LOCAL').replace(/[^a-zA-Z0-9]/g, '_')}`;
}

function findRoomForDevice({ mac, boardId, hardwareId, boardKey, roomName }) {
  const candidates = [boardKey, mac, boardId, hardwareId]
    .map(normalizeId)
    .filter((v) => v && v !== 'UNKNOWN' && v !== 'N/A' && v !== '02:00:00:00:00:00');
  const candidateNoColons = candidates.map(stripColons);

  const byId = db.rooms.find((r) => {
    const rId = normalizeId(r.id);
    const rBound = normalizeId(r.boundBoardKey);
    const rIdNoColon = stripColons(rId);
    return (
      candidates.includes(rId) ||
      (rBound && candidates.includes(rBound)) ||
      (rIdNoColon.length >= 6 && candidateNoColons.includes(rIdNoColon))
    );
  });
  if (byId) return byId;

  const cleanRoomName = String(roomName || '').trim().toLowerCase();
  if (cleanRoomName && cleanRoomName !== 'noma\'lum xona' && cleanRoomName !== 'noma’lum xona' && cleanRoomName !== 'biriktirilmagan') {
    return db.rooms.find(
      (r) =>
        r.name &&
        r.name.trim().toLowerCase() === cleanRoomName &&
        !r.boundBoardKey &&
        !looksLikeMacOrDeviceId(r.id)
    ) || null;
  }
  return null;
}

function findConnectedBoardForRoom(room) {
  if (!room) return null;
  const rId = normalizeId(room.id);
  const rBound = normalizeId(room.boundBoardKey);
  const rIdNoColon = stripColons(rId);

  if (connectedBoards.has(rId)) {
    return { key: rId, board: connectedBoards.get(rId) };
  }
  if (rBound && connectedBoards.has(rBound)) {
    return { key: rBound, board: connectedBoards.get(rBound) };
  }

  for (const [key, b] of connectedBoards.entries()) {
    const ids = [key, b.roomId, b.mac, b.boardId, b.hardwareId].map(normalizeId);
    const idsNoColon = ids.map(stripColons);
    if (
      ids.includes(rId) ||
      (rBound && ids.includes(rBound)) ||
      (rIdNoColon.length >= 6 && idsNoColon.includes(rIdNoColon))
    ) {
      return { key, board: b };
    }
  }
  return null;
}

function isBoardOnline(board, now = Date.now()) {
  return Boolean(board && now - board.lastSeen < ONLINE_TIMEOUT_MS);
}

function getUnassignedBoards() {
  const list = [];
  for (const [key, b] of connectedBoards.entries()) {
    const matched = findRoomForDevice({
      mac: b.mac,
      boardId: b.boardId,
      hardwareId: b.hardwareId,
      boardKey: key,
      roomName: b.roomName
    });
    if (!matched) {
      list.push({ key, board: b });
    }
  }
  return list;
}

function upsertRoom(rawId, rawName, addedBy, boundBoardKey = null) {
  const cleanId = normalizeId(rawId);
  const cleanName = String(rawName || '').trim();
  const existingIdx = db.rooms.findIndex(
    (r) => normalizeId(r.id) === cleanId || (stripColons(r.id).length >= 6 && stripColons(r.id) === stripColons(cleanId))
  );

  const nowStr = getFormattedTime();
  if (existingIdx !== -1) {
    db.rooms[existingIdx].id = cleanId;
    db.rooms[existingIdx].name = cleanName;
    db.rooms[existingIdx].addedBy = addedBy;
    db.rooms[existingIdx].addedAt = nowStr;
    if (boundBoardKey) db.rooms[existingIdx].boundBoardKey = normalizeId(boundBoardKey);
  } else {
    const newRoom = {
      id: cleanId,
      name: cleanName,
      addedBy,
      addedAt: nowStr
    };
    if (boundBoardKey) newRoom.boundBoardKey = normalizeId(boundBoardKey);
    db.rooms.push(newRoom);
  }
  saveDatabase(db);

  // Ulangan doskalardagi keshni ham darhol yangilash
  for (const [key, b] of connectedBoards.entries()) {
    const ids = [key, b.mac, b.boardId, b.hardwareId, b.roomId].map(normalizeId);
    if (ids.includes(cleanId) || ids.map(stripColons).includes(stripColons(cleanId))) {
      b.roomId = cleanId;
      b.roomName = cleanName;
      b.isRegistered = true;
      notifiedNewBoards.delete(key);
    }
  }
  notifiedNewBoards.delete(cleanId);
}

function enqueueCommandForTarget(target, command) {
  const cleanTarget = normalizeId(target || 'ALL');
  const isAll = cleanTarget === 'ALL' || cleanTarget === '';

  const cmdId = `cmd_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
  const baseCmd = {
    id: cmdId,
    timestamp: Date.now(),
    ...command,
    targetRoomId: cleanTarget
  };

  if (isAll) {
    const allKeys = new Set();
    for (const key of connectedBoards.keys()) allKeys.add(key);
    for (const r of db.rooms) allKeys.add(normalizeId(r.id));

    for (const key of allKeys) {
      if (!boardQueues.has(key)) boardQueues.set(key, []);
      boardQueues.get(key).push({ ...baseCmd, targetKey: key });
    }
    return baseCmd;
  }

  const matchedBoardKeys = new Set();
  const cleanTargetNoColon = stripColons(cleanTarget);

  // 1. Exact room ID or board key / MAC match
  const exactRoom = db.rooms.find(
    (r) =>
      normalizeId(r.id) === cleanTarget ||
      stripColons(normalizeId(r.id)) === cleanTargetNoColon
  );
  if (exactRoom) {
    matchedBoardKeys.add(normalizeId(exactRoom.id));
    if (exactRoom.boundBoardKey) matchedBoardKeys.add(normalizeId(exactRoom.boundBoardKey));
  }

  // 2. Connected boards exact ID/MAC/hardware ID match
  for (const [key, b] of connectedBoards.entries()) {
    const bKey = normalizeId(key);
    const bMac = normalizeId(b.mac);
    const bBoardId = normalizeId(b.boardId);
    const bHwId = normalizeId(b.hardwareId);
    const bRoomId = normalizeId(b.roomId);

    if (
      bKey === cleanTarget ||
      bMac === cleanTarget ||
      bBoardId === cleanTarget ||
      bHwId === cleanTarget ||
      bRoomId === cleanTarget ||
      (cleanTargetNoColon.length >= 6 &&
        [bKey, bMac, bBoardId, bRoomId].map(stripColons).includes(cleanTargetNoColon))
    ) {
      matchedBoardKeys.add(bKey);
    }
  }

  // 3. Fallback: only if unique room name matches
  if (matchedBoardKeys.size === 0) {
    const roomsByName = db.rooms.filter((r) => normalizeId(r.name) === cleanTarget);
    if (roomsByName.length === 1) {
      const r = roomsByName[0];
      matchedBoardKeys.add(normalizeId(r.id));
      if (r.boundBoardKey) matchedBoardKeys.add(normalizeId(r.boundBoardKey));
    }
  }

  if (matchedBoardKeys.size === 0) {
    matchedBoardKeys.add(cleanTarget);
  }

  for (const k of matchedBoardKeys) {
    if (!boardQueues.has(k)) boardQueues.set(k, []);
    boardQueues.get(k).push({ ...baseCmd, targetKey: k });
  }

  return baseCmd;
}

function broadcastCommand(command) {
  return enqueueCommandForTarget('ALL', command);
}

function trackActiveLesson(target, chatId, teacherName, roomTitle) {
  const cleanTarget = normalizeId(target || 'ALL');
  const sessionInfo = {
    chatId,
    teacherName,
    roomTitle,
    startedAt: Date.now()
  };
  activeLessons.set(cleanTarget, sessionInfo);
  const room = db.rooms.find((r) => normalizeId(r.id) === cleanTarget);
  if (room) {
    const found = findConnectedBoardForRoom(room);
    if (found) activeLessons.set(normalizeId(found.key), sessionInfo);
  }
}

// ==========================================
// EXPRESS SERVER SOZLAMALARI VA API XAVFSIZLIGI
// ==========================================
const app = express();
const publicCors = cors();
app.use(express.json({ limit: '512kb' }));

function hashApiKey(rawKey) {
  return crypto.createHash('sha256').update(String(rawKey || ''), 'utf8').digest('hex');
}

function timingSafeSecretEqual(a, b) {
  const hashA = crypto.createHash('sha256').update(String(a || ''), 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(String(b || ''), 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function createApiKeyRecord(name, createdBy) {
  const rawKey = `sb_live_${crypto.randomBytes(24).toString('hex')}`;
  const record = {
    id: `key_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    name: String(name || 'Taşqi API Kalit').trim().slice(0, 60),
    prefix: `${rawKey.slice(0, 12)}...`,
    keyHash: hashApiKey(rawKey),
    createdAt: getFormattedTime(),
    createdBy: String(createdBy || 'Admin'),
    lastUsedAt: ''
  };
  if (!Array.isArray(db.apiKeys)) db.apiKeys = [];
  db.apiKeys.unshift(record);
  saveDatabase(db);
  return { rawKey, record };
}

function extractApiKeyFromRequest(req) {
  const xKey = String(req.get('X-API-Key') || '').trim();
  if (xKey) return xKey;
  const auth = String(req.get('Authorization') || '').trim();
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

function requireApiKey(req, res, next) {
  const candidate = extractApiKeyFromRequest(req);
  if (!candidate) {
    return res.status(401).json({ error: 'Yaroqli API kalit (X-API-Key) talab qilinadi' });
  }

  if (ENV_EXTERNAL_API_KEY && timingSafeSecretEqual(candidate, ENV_EXTERNAL_API_KEY)) {
    req.apiActor = { id: 0, name: 'Environment API', role: 'API' };
    return next();
  }

  const candidateHash = hashApiKey(candidate);
  const keys = Array.isArray(db.apiKeys) ? db.apiKeys : [];
  for (const k of keys) {
    if (k && k.keyHash && timingSafeSecretEqual(candidateHash, k.keyHash)) {
      k.lastUsedAt = getFormattedTime();
      saveDatabase(db);
      req.apiActor = { id: 0, name: k.name || 'API Tizimi', role: 'API' };
      return next();
    }
  }

  return res.status(401).json({ error: 'API kalit notōḡri yoki bekor qilingan' });
}

function sanitizeRoomsList() {
  return (db.rooms || []).map((r) => ({
    id: r.id,
    name: r.name,
    addedBy: r.addedBy || '',
    addedAt: r.addedAt || ''
  }));
}

function sanitizeTeachersList() {
  return (db.teachers || []).map((t) => ({
    id: Number(t.id),
    name: t.name || '',
    addedAt: t.addedAt || ''
  }));
}

function sanitizeItAdminsList() {
  return (db.itAdmins || []).map((a) => ({
    id: Number(a.id),
    name: a.name || '',
    addedAt: a.addedAt || ''
  }));
}

function buildConnectedBoardsSnapshot() {
  const now = Date.now();
  const list = [];
  for (const [key, b] of connectedBoards.entries()) {
    list.push({
      key,
      mac: b.mac,
      boardId: b.boardId,
      hardwareId: b.hardwareId,
      roomId: b.roomId,
      roomName: b.roomName,
      isLocked: Boolean(b.isLocked),
      secondsRemaining: Number(b.secondsRemaining) || 0,
      teacherName: b.teacherName || '',
      appVersion: b.appVersion || '1.0',
      lastSeen: b.lastSeen,
      ip: b.ip || '',
      isRegistered: Boolean(b.isRegistered),
      isOnline: isBoardOnline(b, now)
    });
  }
  return list;
}

let bot = null;
let is401Reported = false;
let botUsername = '';

function notifyAdminsNewBoard(boardKey, ipAddress, details = {}, force = false) {
  if (!bot) return;
  if (!force && notifiedNewBoards.has(boardKey)) return;
  notifiedNewBoards.add(boardKey);

  const macDisplay = isMeaningfulMac(details.mac) ? details.mac : boardKey;
  const text =
    `<b>[Yangi Doska] Yangi interaktiv doska aniqlandi</b>\n` +
    `${DIVIDER}\n` +
    `Qurilma ID: <code>${escapeHtml(macDisplay)}</code>\n` +
    (details.boardId && details.boardId !== macDisplay && details.boardId !== 'N/A'
      ? `Doska kodi: <code>${escapeHtml(details.boardId)}</code>\n`
      : '') +
    (ipAddress ? `IP manzil: <code>${escapeHtml(ipAddress)}</code>\n` : '') +
    `Aniqlangan vaqt: <code>${getFormattedTime()}</code>\n\n` +
    `Uşbu doskaga xona nomini biriktiriş uçun quyidagi tugmani bosing:`;

  const replyMarkup = {
    inline_keyboard: [
      [{ text: 'Xona nomini kiritiş', callback_data: `cmd_setup_board:${macDisplay}` }],
      [{ text: 'Doskalar holatini kōriş', callback_data: 'show_board_list' }]
    ]
  };

  const adminIds = new Set([SUPER_ADMIN_ID, ...db.itAdmins.map((a) => Number(a.id))]);
  for (const adminId of adminIds) {
    bot.sendMessage(adminId, text, { parse_mode: 'HTML', reply_markup: replyMarkup }).catch(() => {});
  }
}

app.get('/', publicCors, (req, res) => {
  const now = Date.now();
  let onlineBoardsCount = 0;
  for (const b of connectedBoards.values()) {
    if (isBoardOnline(b, now)) onlineBoardsCount++;
  }
  res.json({
    status: 'online',
    service: 'SmartBoard 86 Locker - Render Central Server',
    time: getFormattedTime(),
    deployEpoch: db.deployEpoch || '',
    botConnected: Boolean(bot && !is401Reported),
    botUsername: botUsername || '',
    activeBoardsCount: connectedBoards.size,
    onlineBoardsCount,
    roomsCount: db.rooms.length,
    apiVersion: 'v1'
  });
});

app.get('/health', publicCors, (req, res) => {
  res.status(200).send('OK');
});

// ==========================================
// TAŞQI REST API v1 (/api/v1/*)
// ==========================================
app.get('/api/v1/status', requireApiKey, (req, res) => {
  const now = Date.now();
  let onlineBoardsCount = 0;
  for (const b of connectedBoards.values()) {
    if (isBoardOnline(b, now)) onlineBoardsCount++;
  }
  res.json({
    status: 'ok',
    service: 'SmartBoard 86 Cloud API',
    version: 'v1',
    serverTime: getFormattedTime(),
    botConnected: Boolean(bot && !is401Reported),
    connectedBoardsCount: connectedBoards.size,
    onlineBoardsCount,
    roomsCount: db.rooms.length,
    teachersCount: db.teachers.length,
    itAdminsCount: db.itAdmins.length
  });
});

app.get('/api/v1/info', requireApiKey, (req, res) => {
  const now = Date.now();
  let onlineBoardsCount = 0;
  for (const b of connectedBoards.values()) {
    if (isBoardOnline(b, now)) onlineBoardsCount++;
  }
  res.json({
    status: 'ok',
    service: 'SmartBoard 86 Cloud API',
    version: 'v1',
    serverTime: getFormattedTime(),
    botConnected: Boolean(bot && !is401Reported),
    connectedBoardsCount: connectedBoards.size,
    onlineBoardsCount,
    roomsCount: db.rooms.length,
    teachersCount: db.teachers.length,
    itAdminsCount: db.itAdmins.length
  });
});

app.get('/api/v1/data', requireApiKey, (req, res) => {
  const limit = Math.min(500, Math.max(1, parseInt(req.query.limit, 10) || 100));
  res.json({
    status: 'ok',
    serverTime: getFormattedTime(),
    rooms: sanitizeRoomsList(),
    boards: buildConnectedBoardsSnapshot(),
    teachers: sanitizeTeachersList(),
    itAdmins: sanitizeItAdminsList(),
    logs: (db.logs || []).slice(0, limit)
  });
});

app.get('/api/v1/boards', requireApiKey, (req, res) => {
  res.json({
    status: 'ok',
    serverTime: getFormattedTime(),
    boards: buildConnectedBoardsSnapshot(),
    rooms: sanitizeRoomsList()
  });
});

app.get('/api/v1/board', requireApiKey, (req, res) => {
  const target = normalizeId(req.query.targetRoomId || '');
  const boards = buildConnectedBoardsSnapshot();
  const matched = target
    ? boards.find(
        (b) =>
          normalizeId(b.key) === target ||
          normalizeId(b.roomId) === target ||
          normalizeId(b.mac) === target ||
          normalizeId(b.boardId) === target ||
          normalizeId(b.roomName) === target
      ) || null
    : boards[0] || null;
  res.json({
    status: 'ok',
    board: matched,
    boardsCount: boards.length
  });
});

app.post('/api/v1/board/unlock', requireApiKey, (req, res) => {
  const { targetRoomId, teacherName, durationMinutes } = req.body || {};
  const target = normalizeId(targetRoomId || 'ALL') || 'ALL';
  const duration = Math.min(240, Math.max(1, parseInt(durationMinutes, 10) || 45));
  const actor = req.apiActor || { id: 0, name: 'API Tizimi', role: 'API' };
  const teacher = String(teacherName || '').trim().slice(0, 80) || actor.name || 'Mas’ul Ōqituvçi';

  enqueueCommandForTarget(target, {
    type: 'UNLOCK',
    teacherName: teacher,
    durationMinutes: duration,
    targetRoomId: target
  });

  logAccess(actor.id, teacher, 'API', `API orqali doska oçildi: ${target} (${duration} daqiqa)`);
  res.json({
    status: 'enqueued',
    action: 'unlock',
    targetRoomId: target,
    teacherName: teacher,
    durationMinutes: duration,
    serverTime: getFormattedTime()
  });
});

app.post('/api/v1/board/lock', requireApiKey, (req, res) => {
  const { targetRoomId, reason } = req.body || {};
  const target = normalizeId(targetRoomId || 'ALL') || 'ALL';
  const cleanReason = String(reason || '').trim().slice(0, 120) || 'API orqali qulflandi';
  const actor = req.apiActor || { id: 0, name: 'API Tizimi', role: 'API' };

  enqueueCommandForTarget(target, {
    type: 'LOCK',
    targetRoomId: target,
    reason: cleanReason
  });

  activeLessons.delete(target);
  logAccess(actor.id, actor.name, 'API', `API orqali doska qulflandi: ${target}`);
  res.json({
    status: 'enqueued',
    action: 'lock',
    targetRoomId: target,
    reason: cleanReason,
    serverTime: getFormattedTime()
  });
});

app.post('/api/v1/board/extend', requireApiKey, (req, res) => {
  const { targetRoomId, minutes } = req.body || {};
  const target = normalizeId(targetRoomId || 'ALL') || 'ALL';
  const addMinutes = Math.min(120, Math.max(1, parseInt(minutes, 10) || 10));
  const actor = req.apiActor || { id: 0, name: 'API Tizimi', role: 'API' };

  enqueueCommandForTarget(target, {
    type: 'EXTEND',
    minutes: addMinutes,
    targetRoomId: target
  });

  logAccess(actor.id, actor.name, 'API', `API orqali +${addMinutes} daqiqa qōşildi: ${target}`);
  res.json({
    status: 'enqueued',
    action: 'extend',
    targetRoomId: target,
    minutes: addMinutes,
    serverTime: getFormattedTime()
  });
});

app.get('/api/v1/rooms', requireApiKey, (req, res) => {
  res.json({ status: 'ok', rooms: sanitizeRoomsList() });
});

app.post('/api/v1/rooms', requireApiKey, (req, res) => {
  const roomId = normalizeId((req.body || {}).id);
  const roomName = String((req.body || {}).name || '').trim().slice(0, 80);
  if (!isValidDeviceIdInput(roomId) || roomName.length < 2) {
    return res.status(400).json({ error: 'Qurilma ID (4-40 belgi) va xona nomi (kamida 2 belgi) talab qilinadi' });
  }
  const actor = req.apiActor || { id: 0, name: 'API Tizimi', role: 'API' };
  upsertRoom(roomId, roomName, actor.name);
  logAccess(actor.id, actor.name, 'API', `API orqali xona saqlandi: ${roomName} (${roomId})`);
  res.json({ status: 'ok', id: roomId, name: roomName });
});

app.delete('/api/v1/rooms/:id', requireApiKey, (req, res) => {
  const targetId = normalizeId(req.params.id);
  if (!targetId) {
    return res.status(400).json({ error: 'Xona ID kōrsatilmagan' });
  }
  const index = db.rooms.findIndex(
    (r) =>
      normalizeId(r.id) === targetId ||
      (stripColons(targetId).length >= 6 && stripColons(r.id) === stripColons(targetId))
  );
  if (index === -1) {
    return res.status(404).json({ error: 'Xona topilmadi' });
  }
  const removed = db.rooms.splice(index, 1)[0];
  saveDatabase(db);
  enqueueCommandForTarget(removed.id, { type: 'UNREGISTER', targetRoomId: removed.id });
  const actor = req.apiActor || { id: 0, name: 'API Tizimi', role: 'API' };
  logAccess(actor.id, actor.name, 'API', `API orqali xona ōçirildi: ${removed.name} (${removed.id})`);
  res.json({ status: 'ok', deletedId: removed.id });
});

app.get('/api/v1/teachers', requireApiKey, (req, res) => {
  res.json({ status: 'ok', teachers: sanitizeTeachersList() });
});

app.post('/api/v1/teachers', requireApiKey, (req, res) => {
  const teacherId = parseInt((req.body || {}).id, 10);
  const teacherName = String((req.body || {}).name || '').trim().slice(0, 80);
  if (!teacherId || teacherId <= 0 || !teacherName) {
    return res.status(400).json({ error: 'Ōqituvçi Telegram ID (musbat son) va ismi kiritilişi kerak' });
  }
  const existing = db.teachers.find((t) => Number(t.id) === teacherId);
  if (existing) {
    existing.name = teacherName;
  } else {
    db.teachers.push({ id: teacherId, name: teacherName, addedAt: getFormattedTime() });
  }
  saveDatabase(db);
  const actor = req.apiActor || { id: 0, name: 'API Tizimi', role: 'API' };
  logAccess(actor.id, actor.name, 'API', `API orqali ōqituvçi qōşildi: ${teacherName} (${teacherId})`);
  res.json({ status: 'ok', id: teacherId, name: teacherName });
});

app.delete('/api/v1/teachers/:id', requireApiKey, (req, res) => {
  const targetId = parseInt(req.params.id, 10);
  if (!targetId || targetId <= 0) {
    return res.status(400).json({ error: 'Notōḡri ōqituvçi ID' });
  }
  const index = db.teachers.findIndex((t) => Number(t.id) === targetId);
  if (index === -1) {
    return res.status(404).json({ error: 'Ōqituvçi topilmadi' });
  }
  const removed = db.teachers.splice(index, 1)[0];
  saveDatabase(db);
  const actor = req.apiActor || { id: 0, name: 'API Tizimi', role: 'API' };
  logAccess(actor.id, actor.name, 'API', `API orqali ōqituvçi ōçirildi: ${removed.name} (${targetId})`);
  res.json({ status: 'ok', deletedId: targetId });
});

app.get('/api/v1/logs', requireApiKey, (req, res) => {
  const limit = Math.min(500, Math.max(1, parseInt(req.query.limit, 10) || 50));
  res.json({ status: 'ok', logs: (db.logs || []).slice(0, limit) });
});

app.post('/api/v1/reset', requireApiKey, (req, res) => {
  const actor = req.apiActor || { id: 0, name: 'API Tizimi', role: 'API' };
  const confirm = (req.body || {}).confirm;
  if (confirm !== true && confirm !== 'true') {
    return res.status(400).json({ error: 'Tasdiqlaş talab qilinadi: {"confirm": true}' });
  }
  resetEntireDatabase(actor.name);
  res.json({
    status: 'ok',
    message: 'Barcha operatsion ma’lumotlar tozalandi; API, Super Admin va IT Admin huquqlari saqlab qolindi',
    deployEpoch: db.deployEpoch || '',
    apiActive: true,
    superAdminId: SUPER_ADMIN_ID,
    itAdminsCount: Array.isArray(db.itAdmins) ? db.itAdmins.length : 0,
    apiKeysCount: Array.isArray(db.apiKeys) ? db.apiKeys.length : 0,
    serverTime: getFormattedTime()
  });
});

app.get('/api/board/list', requireApiKey, (req, res) => {
  res.json({ boards: buildConnectedBoardsSnapshot(), rooms: sanitizeRoomsList() });
});

// APK har 1.5 soniyada polling yuboradi
app.post('/api/board/poll', publicCors, (req, res) => {
  const { mac, boardId, hardwareId, roomName, isLocked, secondsRemaining, teacherName, appVersion } = req.body || {};
  if (!mac && !boardId && !hardwareId) {
    return res.status(400).json({ error: 'Qurilma identifikatori talab qilinadi' });
  }

  const clientMac = normalizeId(mac);
  const clientBoardId = normalizeId(boardId);
  const clientHwId = normalizeId(hardwareId);
  const clientIp = req.ip || req.headers['x-forwarded-for'] || '';

  const boardKey = resolveBoardKey(clientMac, clientBoardId, clientHwId, clientIp);
  const existingRoom = findRoomForDevice({
    mac: clientMac,
    boardId: clientBoardId,
    hardwareId: clientHwId,
    boardKey,
    roomName
  });

  const boardInfo = {
    mac: clientMac || 'N/A',
    boardId: clientBoardId || 'N/A',
    hardwareId: clientHwId || 'N/A',
    roomId: existingRoom ? existingRoom.id : boardKey,
    roomName: existingRoom ? existingRoom.name : (roomName || 'Biriktirilmagan'),
    isLocked: !!isLocked,
    secondsRemaining: Number(secondsRemaining) || 0,
    teacherName: teacherName || '',
    appVersion: appVersion || '1.0',
    lastSeen: Date.now(),
    ip: clientIp,
    isRegistered: !!existingRoom
  };

  connectedBoards.set(boardKey, boardInfo);

  if (!existingRoom) {
    notifyAdminsNewBoard(boardKey, clientIp, {
      mac: clientMac,
      boardId: clientBoardId,
      hardwareId: clientHwId
    });
  }

  const possibleKeys = [boardKey, clientMac, clientBoardId, clientHwId, existingRoom ? normalizeId(existingRoom.id) : '']
    .map(normalizeId)
    .filter(Boolean);

  let targetCmd = null;
  for (const k of possibleKeys) {
    const q = boardQueues.get(k);
    if (q && q.length > 0) {
      targetCmd = q.shift();
      if (q.length === 0) boardQueues.delete(k);
      break;
    }
  }

  res.json({
    status: 'ok',
    serverTime: getFormattedTime(),
    deployEpoch: db.deployEpoch || '',
    isRegistered: !!existingRoom,
    registeredRoomId: existingRoom ? existingRoom.id : null,
    registeredRoomName: existingRoom ? existingRoom.name : null,
    command: targetCmd
  });
});

// Doska ekranidagi "Botga sōrov yuboriş" tugmasi bosilganda
app.post('/api/board/request-registration', publicCors, (req, res) => {
  const { mac, boardId, hardwareId } = req.body || {};
  if (!mac && !boardId && !hardwareId) {
    return res.status(400).json({ error: 'Qurilma identifikatori talab qilinadi' });
  }

  const clientMac = normalizeId(mac);
  const clientBoardId = normalizeId(boardId);
  const clientHwId = normalizeId(hardwareId);
  const clientIp = req.ip || req.headers['x-forwarded-for'] || '';
  const boardKey = resolveBoardKey(clientMac, clientBoardId, clientHwId, clientIp);

  if (!connectedBoards.has(boardKey)) {
    connectedBoards.set(boardKey, {
      mac: clientMac || 'N/A',
      boardId: clientBoardId || 'N/A',
      hardwareId: clientHwId || 'N/A',
      roomId: boardKey,
      roomName: 'Biriktirilmagan',
      isLocked: true,
      secondsRemaining: 0,
      teacherName: '',
      appVersion: '1.0',
      lastSeen: Date.now(),
      ip: clientIp,
      isRegistered: false
    });
  }

  notifyAdminsNewBoard(
    boardKey,
    clientIp,
    { mac: clientMac, boardId: clientBoardId, hardwareId: clientHwId },
    true
  );

  res.json({ status: 'notified', boardKey });
});

// Doska ekranining ōzidan xona nomi kiritilganda serverga saqlaş
app.post('/api/board/register', publicCors, (req, res) => {
  const { mac, boardId, hardwareId, roomName } = req.body || {};
  const cleanRoomName = String(roomName || '').trim();
  if (cleanRoomName.length < 2) {
    return res.status(400).json({ error: 'Xona nomi kamida 2 ta belgidan iborat bōlişi kerak' });
  }

  const clientMac = normalizeId(mac);
  const clientBoardId = normalizeId(boardId);
  const clientHwId = normalizeId(hardwareId);
  const clientIp = req.ip || req.headers['x-forwarded-for'] || '';
  const boardKey = resolveBoardKey(clientMac, clientBoardId, clientHwId, clientIp);
  const targetId = isMeaningfulMac(clientMac) ? clientMac : (clientBoardId || boardKey);

  upsertRoom(targetId, cleanRoomName, 'Doska ekrani', boardKey);
  logAccess(0, 'Doska ekrani', 'SYSTEM', `Doska ekrandan rōyxatdan ōtdi: ${cleanRoomName} (${targetId})`);

  if (bot) {
    const adminIds = new Set([SUPER_ADMIN_ID, ...db.itAdmins.map((a) => Number(a.id))]);
    const msg =
      `<b>[Yangi Xona] Doska ekrandan rōyxatdan ōtkazildi</b>\n` +
      `${DIVIDER}\n` +
      `Xona nomi: <b>${escapeHtml(cleanRoomName)}</b>\n` +
      `Qurilma ID: <code>${escapeHtml(targetId)}</code>\n` +
      `Vaqt: <code>${getFormattedTime()}</code>`;
    for (const adminId of adminIds) {
      bot.sendMessage(adminId, msg, { parse_mode: 'HTML' }).catch(() => {});
    }
  }

  res.json({ status: 'registered', id: targetId, roomName: cleanRoomName, deployEpoch: db.deployEpoch || '' });
});

// 45 daqiqalik dars vaqti tugaganda doska serverga xabar beradi
app.post('/api/board/lesson-expired', publicCors, (req, res) => {
  const { mac, boardId, hardwareId, roomName, teacherName } = req.body || {};
  const clientMac = normalizeId(mac);
  const clientBoardId = normalizeId(boardId);
  const clientHwId = normalizeId(hardwareId);
  const clientIp = req.ip || req.headers['x-forwarded-for'] || '';
  const boardKey = resolveBoardKey(clientMac, clientBoardId, clientHwId, clientIp);
  const existingRoom = findRoomForDevice({
    mac: clientMac,
    boardId: clientBoardId,
    hardwareId: clientHwId,
    boardKey,
    roomName
  });

  const displayRoom = existingRoom ? existingRoom.name : (roomName || boardKey);
  const lookupKeys = [boardKey, existingRoom ? normalizeId(existingRoom.id) : '', clientMac, clientBoardId, 'ALL']
    .filter(Boolean);

  let sessionInfo = null;
  let matchedKey = null;
  for (const k of lookupKeys) {
    if (activeLessons.has(k)) {
      sessionInfo = activeLessons.get(k);
      matchedKey = k;
      break;
    }
  }
  if (matchedKey) activeLessons.delete(matchedKey);

  const teacher = (sessionInfo && sessionInfo.teacherName) || teacherName || 'Ōqituvçi';
  logAccess(0, teacher, 'SYSTEM', `Dars vaqti tugadi (Avtomatik qulflandi): ${displayRoom}`);

  if (bot && sessionInfo && sessionInfo.chatId) {
    const expiredText =
      `<b>[Tugadi] Dars vaqti yakunlandi</b>\n` +
      `${DIVIDER}\n` +
      `Xona: <b>${escapeHtml(displayRoom)}</b>\n` +
      `Ōqituvçi: <b>${escapeHtml(teacher)}</b>\n` +
      `Vaqt: <code>${getFormattedTime()}</code>\n\n` +
      `Doska avtomatik ravişda qulflandi va kutiş rejimiga ōtkazildi.`;
    bot.sendMessage(sessionInfo.chatId, expiredText, { parse_mode: 'HTML' }).catch(() => {});
  }

  res.json({ status: 'ok' });
});

app.post('/api/board/ack', publicCors, (req, res) => {
  const { commandId } = req.body || {};
  res.json({ status: 'acknowledged', commandId });
});

app.post('/api/board/unlock', requireApiKey, (req, res) => {
  const { targetRoomId, teacherName, durationMinutes } = req.body || {};
  const target = normalizeId(targetRoomId || 'ALL') || 'ALL';
  const duration = Math.min(240, Math.max(1, parseInt(durationMinutes, 10) || 45));
  const actor = req.apiActor || { id: 0, name: 'API Tizimi', role: 'API' };
  const teacher = String(teacherName || '').trim().slice(0, 80) || 'Mas’ul Ōqituvçi';

  enqueueCommandForTarget(target, {
    type: 'UNLOCK',
    teacherName: teacher,
    durationMinutes: duration,
    targetRoomId: target
  });

  logAccess(actor.id, teacher, 'API', `Doska oçildi: ${target} (${duration} daqiqa)`);
  res.json({ status: 'enqueued', targetRoomId: target, durationMinutes: duration });
});

app.post('/api/board/lock', requireApiKey, (req, res) => {
  const { targetRoomId, reason } = req.body || {};
  const target = normalizeId(targetRoomId || 'ALL') || 'ALL';
  const cleanReason = String(reason || '').trim().slice(0, 120) || 'Admin tomonidan qulflandi';
  const actor = req.apiActor || { id: 0, name: 'API Tizimi', role: 'API' };

  enqueueCommandForTarget(target, {
    type: 'LOCK',
    targetRoomId: target,
    reason: cleanReason
  });

  logAccess(actor.id, actor.name, 'API', `Doska qulflandi: ${target}`);
  res.json({ status: 'enqueued', targetRoomId: target });
});

// ==========================================
// TELEGRAM BOT SOZLAMALARI VA BOŞ QARORGOH
// ==========================================
if (BOT_TOKEN && BOT_TOKEN.includes(':') && !BOT_TOKEN.startsWith('YOUR_')) {
  try {
    bot = new TelegramBot(BOT_TOKEN, { polling: true });
    console.log('Telegram Bot muvaffaqiyatli işga tuşirildi (Polling).');
    bot
      .getMe()
      .then((me) => {
        botUsername = me && me.username ? me.username : '';
        if (botUsername) console.log(`Bot foydalanuvçi nomi: @${botUsername}`);
      })
      .catch(() => {});

    bot
      .setMyCommands([
        { command: 'start', description: 'Boşqaruv markazini oçiş' },
        { command: 'status', description: 'Doskalar rōyxati va holati' },
        { command: 'unlock', description: 'Darsni boşlaş (Doskani oçiş)' },
        { command: 'lock', description: 'Doskani qulflaş' },
        { command: 'extend', description: 'Dars vaqtiga +10 daqiqa qōşiş' },
        { command: 'rooms', description: 'Xonalar rōyxati (Admin)' },
        { command: 'add_room', description: 'Yangi xona qōşiş (Admin)' },
        { command: 'teachers', description: 'Ōqituvçilar rōyxati (Admin)' },
        { command: 'admins', description: 'IT Adminlar boşqaruvi (Super Admin)' },
        { command: 'logs', description: 'Kiriş jurnali (Admin)' },
        { command: 'api', description: 'API kalitlar va hujjat (Admin)' },
        { command: 'reset_system', description: 'Tizim ma’lumotlarini tozalaş (Super Admin)' },
        { command: 'cancel', description: 'Joriy amalni bekor qiliş' }
      ])
      .catch(() => {});
  } catch (e) {
    console.error('Telegram botni işga tuşirişda xatolik:', e.message);
  }
} else {
  console.log('-------------------------------------------------------------');
  console.log('TELEGRAM_BOT_TOKEN kiritilmagan.');
  console.log('Render.com -> Environment bōlimida Telegram bot tokeningizni kiriting.');
  console.log('-------------------------------------------------------------');
}

if (bot) {
  bot.on('polling_error', (error) => {
    if (
      error.code === 'ETELEGRAM' &&
      (error.message.includes('401') || (error.response && error.response.statusCode === 401))
    ) {
      if (!is401Reported) {
        console.error('-------------------------------------------------------------');
        console.error('XATOLIK: Telegram Bot Token notōḡri yoki bekor qilingan (401 Unauthorized)!');
        console.error('Render.com -> Environment bōlimida TELEGRAM_BOT_TOKEN ga yangi tokenni kiriting.');
        console.error('-------------------------------------------------------------');
        is401Reported = true;
      }
      bot.stopPolling().catch(() => {});
      return;
    }
    console.error('Telegram Polling Error:', error.code, error.message);
  });

  const LEGACY_MENU_BUTTONS = new Set([
    'Darsni boshlash',
    'Darsni boshlash (Ochish)',
    'Doskani qulflash',
    'Doskani qulflash (Bloklash)',
    '+10 daqiqa qo\'shish',
    'Doskalar ro\'yxati va holati',
    'Xonalar ro\'yxati',
    'Yangi xona qo\'shish',
    'O\'qituvchilar',
    'Kirish jurnali'
  ]);

  const MENU_BUTTONS = new Set([
    'Darsni boşlaş',
    'Doskani qulflaş',
    '+10 daqiqa qōşiş',
    'Doskalar holati',
    'Doskalar rōyxati va holati',
    'Xonalar rōyxati',
    'Yangi xona qōşiş',
    'Ōqituvçilar',
    'Kiriş jurnali',
    'IT Adminlar',
    'API Tizimi',
    ...LEGACY_MENU_BUTTONS
  ]);

  function buildMainKeyboard(role) {
    const keyboard = [
      [{ text: 'Darsni boşlaş' }, { text: 'Doskani qulflaş' }],
      [{ text: '+10 daqiqa qōşiş' }, { text: 'Doskalar holati' }]
    ];

    if (role === 'SUPER_ADMIN' || role === 'IT_ADMIN') {
      keyboard.push([{ text: 'Xonalar rōyxati' }, { text: 'Yangi xona qōşiş' }]);
      keyboard.push([{ text: 'Ōqituvçilar' }, { text: 'Kiriş jurnali' }]);
    }

    if (role === 'SUPER_ADMIN') {
      keyboard.push([{ text: 'IT Adminlar' }, { text: 'API Tizimi' }]);
    } else if (role === 'IT_ADMIN') {
      keyboard.push([{ text: 'API Tizimi' }]);
    }

    return {
      keyboard,
      resize_keyboard: true,
      one_time_keyboard: false
    };
  }

  function getBoardStatusTag(board, now = Date.now()) {
    if (!isBoardOnline(board, now)) return '[Oflayn]';
    if (board.isLocked) return '[Onlayn | Qulfda]';
    const mins = Math.max(1, Math.ceil((Number(board.secondsRemaining) || 0) / 60));
    return `[Onlayn | Darsda: ${mins} daq]`;
  }

  async function sendOrEdit(chatId, text, replyMarkup = null, messageId = null) {
    const opts = { parse_mode: 'HTML' };
    if (replyMarkup) opts.reply_markup = replyMarkup;

    if (messageId) {
      try {
        return await bot.editMessageText(text, {
          chat_id: chatId,
          message_id: messageId,
          ...opts
        });
      } catch (_) {}
    }
    return bot.sendMessage(chatId, text, opts);
  }

  async function renderBoardList(chatId, messageId = null, role = 'TEACHER') {
    const now = Date.now();
    const unassigned = getUnassignedBoards();
    let listText = `<b>SmartBoard 86 — Boşqaruv Markazi</b>\n${DIVIDER}\n`;

    if (db.rooms.length === 0 && unassigned.length === 0) {
      listText +=
        `<i>Hozirça tizimda birorta doska rōyxatdan ōtmagan.</i>\n\n` +
        `Yangi doskani işga tuşirganingizda, bot sizga avtomatik tarzda xona nomini kiritiş tugmasini yuboradi.`;
    } else {
      if (db.rooms.length > 0) {
        listText += `<b>Xonalar (${db.rooms.length} ta):</b>\n\n`;
        db.rooms.forEach((r, idx) => {
          const found = findConnectedBoardForRoom(r);
          const statusTag = getBoardStatusTag(found ? found.board : null, now);
          listText += `${idx + 1}. <b>${escapeHtml(r.name)}</b> — ${statusTag}\n`;
        });
      }
      if (unassigned.length > 0) {
        listText += `\n<b>Biriktirilmagan yangi doskalar (${unassigned.length} ta):</b>\n`;
        unassigned.forEach(({ key, board }, idx) => {
          const stateStr = isBoardOnline(board, now) ? '[Onlayn]' : '[Oflayn]';
          listText += `${idx + 1}. <code>${escapeHtml(key)}</code> — ${stateStr}\n`;
        });
      }
      listText += `\nKerakli doskani tanlang:`;
    }

    const inline_keyboard = [];
    if (db.rooms.length > 1 || connectedBoards.size > 1) {
      inline_keyboard.push([{ text: 'Barça doskalar (HAMMASI)', callback_data: 'select_board:ALL' }]);
    }

    for (const room of db.rooms) {
      const found = findConnectedBoardForRoom(room);
      const statusTag = getBoardStatusTag(found ? found.board : null, now);
      inline_keyboard.push([
        {
          text: `${room.name} ${statusTag}`,
          callback_data: `select_board:${room.id}`
        }
      ]);
    }

    if (role === 'SUPER_ADMIN' || role === 'IT_ADMIN') {
      for (const { key } of unassigned) {
        inline_keyboard.push([
          { text: `Yangi doska: ${key} [Nom beriş]`, callback_data: `cmd_setup_board:${key}` }
        ]);
      }
    }

    inline_keyboard.push([{ text: 'Rōyxatni yangilaş', callback_data: 'show_board_list' }]);
    return sendOrEdit(chatId, listText, { inline_keyboard }, messageId);
  }

  async function renderBoardDetails(chatId, targetRoomId, messageId = null) {
    const now = Date.now();
    const isAll = targetRoomId === 'ALL';

    if (isAll) {
      let onlineCount = 0;
      for (const b of connectedBoards.values()) {
        if (isBoardOnline(b, now)) onlineCount++;
      }
      const text =
        `<b>Barça Interaktiv Doskalar Boşqaruvi</b>\n` +
        `${DIVIDER}\n` +
        `Rōyxatdagi xonalar: <b>${db.rooms.length} ta</b>\n` +
        `Onlayn doskalar: <b>${onlineCount} / ${connectedBoards.size} ta</b>\n\n` +
        `Amalni tanlang:`;

      const inline_keyboard = [
        [
          { text: 'Barçasini oçiş (45 min)', callback_data: 'action_unlock:ALL' },
          { text: 'Barçasini qulflaş', callback_data: 'action_lock:ALL' }
        ],
        [{ text: 'Barçasiga +10 daqiqa', callback_data: 'action_extend:ALL' }],
        [{ text: 'Doskalar rōyxatiga qaytiş', callback_data: 'show_board_list' }]
      ];
      return sendOrEdit(chatId, text, { inline_keyboard }, messageId);
    }

    const room = db.rooms.find((r) => normalizeId(r.id) === normalizeId(targetRoomId));
    const found = room
      ? findConnectedBoardForRoom(room)
      : connectedBoards.has(normalizeId(targetRoomId))
        ? { key: normalizeId(targetRoomId), board: connectedBoards.get(normalizeId(targetRoomId)) }
        : null;
    const b = found ? found.board : null;
    const online = isBoardOnline(b, now);

    const roomTitle = room ? room.name : (b && b.roomName !== 'Biriktirilmagan' ? b.roomName : targetRoomId);
    const statusStr = online
      ? b.isLocked
        ? '[Qulfda] Kutiş rejimida'
        : `[Darsda] ${Math.max(1, Math.ceil((Number(b.secondsRemaining) || 0) / 60))} daqiqa qoldi\nŌqituvçi: <b>${escapeHtml(b.teacherName || 'Noma’lum')}</b>`
      : '[Oflayn] Tarmoqqa ulanmagan';

    const text =
      `<b>Doska: ${escapeHtml(roomTitle)}</b>\n` +
      `${DIVIDER}\n` +
      `Qurilma ID: <code>${escapeHtml(targetRoomId)}</code>\n` +
      `Aloqa holati: <b>${online ? 'Onlayn (Faol)' : 'Oflayn'}</b>\n` +
      `Ekran holati: <b>${statusStr}</b>\n` +
      (b && b.ip ? `IP manzil: <code>${escapeHtml(b.ip)}</code>\n` : '') +
      `\nAmalni tanlang:`;

    const inline_keyboard = [
      [
        { text: 'Darsni boşlaş (45 min)', callback_data: `action_unlock:${targetRoomId}` },
        { text: 'Doskani qulflaş', callback_data: `action_lock:${targetRoomId}` }
      ],
      [{ text: '+10 daqiqa qōşiş', callback_data: `action_extend:${targetRoomId}` }],
      [{ text: 'Doskalar rōyxatiga qaytiş', callback_data: 'show_board_list' }]
    ];
    return sendOrEdit(chatId, text, { inline_keyboard }, messageId);
  }

  function buildRoomSelectionKeyboard(actionPrefix, includeAll = false) {
    const inline_keyboard = [];
    const now = Date.now();

    if (includeAll && (db.rooms.length > 1 || connectedBoards.size > 1)) {
      inline_keyboard.push([{ text: 'Barça doskalar (HAMMASI)', callback_data: `${actionPrefix}:ALL` }]);
    }

    const renderedIds = new Set();
    for (const room of db.rooms) {
      const rId = normalizeId(room.id);
      renderedIds.add(rId);
      const found = findConnectedBoardForRoom(room);
      if (found) renderedIds.add(normalizeId(found.key));
      const statusTag = getBoardStatusTag(found ? found.board : null, now);
      inline_keyboard.push([
        { text: `${room.name} ${statusTag}`, callback_data: `${actionPrefix}:${room.id}` }
      ]);
    }

    for (const [key, b] of connectedBoards.entries()) {
      const upperKey = normalizeId(key);
      if (!renderedIds.has(upperKey)) {
        renderedIds.add(upperKey);
        const statusTag = getBoardStatusTag(b, now);
        inline_keyboard.push([
          { text: `${b.roomName !== 'Biriktirilmagan' ? b.roomName : key} ${statusTag}`, callback_data: `${actionPrefix}:${key}` }
        ]);
      }
    }

    inline_keyboard.push([{ text: 'Doskalar rōyxatiga qaytiş', callback_data: 'show_board_list' }]);
    return { inline_keyboard };
  }

  async function renderRoomsManagement(chatId, messageId = null) {
    const now = Date.now();
    let msgText = `<b>Rōyxatdagi xonalar (${db.rooms.length} ta)</b>\n${DIVIDER}\n\n`;
    const inline_keyboard = [];

    if (db.rooms.length === 0) {
      msgText += `<i>Hozirça birorta xona saqlanmagan.</i>\n\n`;
    } else {
      db.rooms.forEach((r, idx) => {
        const found = findConnectedBoardForRoom(r);
        const statusTag = getBoardStatusTag(found ? found.board : null, now);
        msgText +=
          `${idx + 1}. <b>${escapeHtml(r.name)}</b> ${statusTag}\n` +
          `   ID: <code>${escapeHtml(r.id)}</code>\n` +
          `   Qōşgan: ${escapeHtml(r.addedBy || 'Admin')} (${escapeHtml(r.addedAt || '-')})\n\n`;
        inline_keyboard.push([
          { text: `Boşqariş: ${r.name}`, callback_data: `select_board:${r.id}` },
          { text: `Ōçiriş`, callback_data: `del_room:${r.id}` }
        ]);
      });
    }

    msgText += `Qōlda qōşiş formati:\n<code>/add_room &lt;ID&gt; &lt;Xona nomi&gt;</code>`;
    inline_keyboard.push([{ text: '+ Yangi xona qōşiş', callback_data: 'start_manual_room_add' }]);
    inline_keyboard.push([{ text: 'Doskalar rōyxatiga qaytiş', callback_data: 'show_board_list' }]);

    return sendOrEdit(chatId, msgText, { inline_keyboard }, messageId);
  }

  async function renderTeachersManagement(chatId, messageId = null) {
    let msgText = `<b>Ruxsat etilgan ōqituvçilar (${db.teachers.length} ta)</b>\n${DIVIDER}\n\n`;
    const inline_keyboard = [];

    if (db.teachers.length === 0) {
      msgText += `<i>Hozirça ōqituvçilar qōşilmagan.</i>\n\n`;
    } else {
      db.teachers.forEach((t, idx) => {
        msgText +=
          `${idx + 1}. <b>${escapeHtml(t.name)}</b>\n` +
          `   Telegram ID: <code>${t.id}</code>\n\n`;
        inline_keyboard.push([
          { text: `Ōçiriş: ${t.name} (${t.id})`, callback_data: `del_teacher:${t.id}` }
        ]);
      });
    }

    msgText += `Buyruq orqali qōşiş:\n<code>/add_teacher &lt;Telegram_ID&gt; &lt;F.I.Ş&gt;</code>`;
    inline_keyboard.push([{ text: '+ Yangi ōqituvçi qōşiş', callback_data: 'start_add_teacher' }]);
    inline_keyboard.push([{ text: 'Doskalar rōyxatiga qaytiş', callback_data: 'show_board_list' }]);

    return sendOrEdit(chatId, msgText, { inline_keyboard }, messageId);
  }

  async function renderAdminsManagement(chatId, messageId = null) {
    let msgText =
      `<b>Tizim Administratorlari</b>\n${DIVIDER}\n\n` +
      `<b>Boş Super Admin:</b> <code>${SUPER_ADMIN_ID}</code>\n\n` +
      `<b>Tayinlangan IT Adminlar (${db.itAdmins.length} ta):</b>\n\n`;
    const inline_keyboard = [];

    if (db.itAdmins.length === 0) {
      msgText += `<i>Qōşimça IT Adminlar yōq.</i>\n\n`;
    } else {
      db.itAdmins.forEach((a, idx) => {
        msgText +=
          `${idx + 1}. <b>${escapeHtml(a.name)}</b>\n` +
          `   Telegram ID: <code>${a.id}</code>\n` +
          `   Tayinlangan: <code>${escapeHtml(a.addedAt || '-')}</code>\n\n`;
        inline_keyboard.push([
          { text: `Ōçiriş: ${a.name} (${a.id})`, callback_data: `del_admin:${a.id}` }
        ]);
      });
    }

    msgText += `Buyruq orqali qōşiş:\n<code>/add_admin &lt;Telegram_ID&gt; &lt;Ism&gt;</code>`;
    inline_keyboard.push([{ text: '+ Yangi IT Admin qōşiş', callback_data: 'start_add_admin' }]);
    inline_keyboard.push([{ text: 'Tizim ma’lumotlarini tozalaş', callback_data: 'ask_reset_system' }]);
    inline_keyboard.push([{ text: 'Doskalar rōyxatiga qaytiş', callback_data: 'show_board_list' }]);

    return sendOrEdit(chatId, msgText, { inline_keyboard }, messageId);
  }

  async function renderApiManagement(chatId, messageId = null) {
    const keys = Array.isArray(db.apiKeys) ? db.apiKeys : [];
    const envStatus = ENV_EXTERNAL_API_KEY ? 'Sōzlangan (Environment)' : 'Kiritilmagan';
    let msgText =
      `<b>SmartBoard 86 — Taşqi REST API Tizimi</b>\n${DIVIDER}\n` +
      `Environment API kalit: <b>${envStatus}</b>\n` +
      `Saqlangan kalitlar: <b>${keys.length} ta</b>\n\n`;

    const inline_keyboard = [];
    if (keys.length === 0) {
      msgText += `<i>Hozirça birorta API kalit yaratilmagan.</i>\n\n`;
    } else {
      keys.forEach((k, idx) => {
        msgText +=
          `${idx + 1}. <b>${escapeHtml(k.name)}</b>\n` +
          `   Prefiks: <code>${escapeHtml(k.prefix)}</code>\n` +
          `   Yaratildi: <code>${escapeHtml(k.createdAt)}</code>` +
          (k.lastUsedAt ? ` | Oxirgi: <code>${escapeHtml(k.lastUsedAt)}</code>` : '') +
          `\n\n`;
        inline_keyboard.push([
          { text: `Bekor qiliş: ${k.prefix}`, callback_data: `del_api_key:${k.id}` }
        ]);
      });
    }

    msgText +=
      `<b>Asosiy API nuqtalari (X-API-Key):</b>\n` +
      `<code>GET /api/v1/status</code> — Server holati\n` +
      `<code>GET /api/v1/data</code> — Doska, xonalar, ōqituvçilar va jurnal\n` +
      `<code>POST /api/v1/board/unlock</code> — Doskani oçiş\n` +
      `<code>POST /api/v1/board/lock</code> — Doskani qulflaş\n` +
      `<code>POST /api/v1/board/extend</code> — +daqiqa qōşiş\n` +
      `<code>GET/POST/DELETE /api/v1/rooms</code>\n` +
      `<code>GET/POST/DELETE /api/v1/teachers</code>`;

    inline_keyboard.push([{ text: '+ Yangi API kalit yaratiş', callback_data: 'create_api_key' }]);
    inline_keyboard.push([{ text: 'Doskalar rōyxatiga qaytiş', callback_data: 'show_board_list' }]);

    return sendOrEdit(chatId, msgText, { inline_keyboard }, messageId);
  }

  async function saveRoomAndNotify(chatId, userId, displayName, role, targetId, roomName) {
    upsertRoom(targetId, roomName, displayName);
    logAccess(userId, displayName, role, `Yangi xona saqlandi: ${roomName} (${targetId})`);

    await bot.sendMessage(
      chatId,
      `<b>Yangi xona muvaffaqiyatli saqlandi</b>\n` +
        `${DIVIDER}\n` +
        `Xona nomi: <b>${escapeHtml(roomName)}</b>\n` +
        `Qurilma ID: <code>${escapeHtml(targetId)}</code>\n` +
        `Mas’ul: <b>${escapeHtml(displayName)}</b>\n` +
        `Vaqt: <code>${getFormattedTime()}</code>\n\n` +
        `<i>Doska tizimga muvaffaqiyatli biriktirildi.</i>`,
      { parse_mode: 'HTML', reply_markup: buildMainKeyboard(role) }
    );

    return renderBoardList(chatId, null, role);
  }

  function removeRoomById(rawId) {
    const targetId = normalizeId(rawId);
    const targetNoColon = stripColons(targetId);
    const index = db.rooms.findIndex(
      (r) =>
        normalizeId(r.id) === targetId ||
        (targetNoColon.length >= 6 && stripColons(r.id) === targetNoColon)
    );
    if (index === -1) return null;

    const removed = db.rooms.splice(index, 1)[0];
    const removedId = normalizeId(removed.id);
    const removedNoColon = stripColons(removedId);
    const removedBound = normalizeId(removed.boundBoardKey);
    saveDatabase(db);

    enqueueCommandForTarget(removed.id, { type: 'UNREGISTER', targetRoomId: removed.id });

    for (const [key, b] of connectedBoards.entries()) {
      const ids = [key, b.mac, b.boardId, b.hardwareId, b.roomId].map(normalizeId);
      const idsNoColon = ids.map(stripColons);
      if (
        ids.includes(removedId) ||
        (removedBound && ids.includes(removedBound)) ||
        (removedNoColon.length >= 6 && idsNoColon.includes(removedNoColon))
      ) {
        b.isRegistered = false;
        b.roomId = key;
        b.roomName = 'Biriktirilmagan';
        activeLessons.delete(normalizeId(key));
        notifiedNewBoards.delete(key);
      }
    }
    activeLessons.delete(removedId);
    notifiedNewBoards.delete(removedId);
    return removed;
  }

  // ==========================================
  // XABARLAR TINGLOVCHISI
  // ==========================================
  bot.on('message', async (msg) => {
    const chatId = msg.chat.id;
    const userId = msg.from.id;
    const text = stripBotMention((msg.text || '').trim());
    if (!text) return;

    const userName =
      [msg.from.first_name, msg.from.last_name].filter(Boolean).join(' ') ||
      (msg.from.username ? `@${msg.from.username}` : `Foydalanuvçi (${userId})`);

    const { isAuthorized, role, name: customName } = checkUserRole(userId);
    const displayName = customName || userName;

    if (!isAuthorized) {
      return bot.sendMessage(
        chatId,
        `Sizda uşbu tizimdan foydalaniş ruxsati yōq.\n\n` +
          `Sizning Telegram ID: <code>${userId}</code>\n\n` +
          `Ruxsat oliş uçun maktab IT administratoriga murojaat qiling.`,
        { parse_mode: 'HTML' }
      );
    }

    const lowerText = text.toLowerCase();
    const isCancel = text === '/cancel' || lowerText === 'bekor qilish' || lowerText === 'bekor qiliş';
    const isMenuOrSlash = text.startsWith('/') || MENU_BUTTONS.has(text);

    if (isCancel) {
      if (chatStates.has(chatId)) {
        chatStates.delete(chatId);
        return bot.sendMessage(chatId, 'Joriy amal bekor qilindi.', {
          reply_markup: buildMainKeyboard(role)
        });
      }
      return bot.sendMessage(chatId, 'Boşqaruv paneli faol.', {
        reply_markup: buildMainKeyboard(role)
      });
    }

    // Agar foydalanuvçi menyu tugmasini yoki /buyruqni bossa, eski kiritiş holati tozalanadi
    if (isMenuOrSlash && chatStates.has(chatId)) {
      chatStates.delete(chatId);
    }

    if (LEGACY_MENU_BUTTONS.has(text)) {
      await bot.sendMessage(chatId, 'Bot tugmalari yangi alifboga yangilandi.', {
        reply_markup: buildMainKeyboard(role)
      }).catch(() => {});
    }

    // ------------------------------------------
    // KŌP BOSQIÇLI KIRITIŞ HOLATI (STATE MACHINE)
    // ------------------------------------------
    if (chatStates.has(chatId) && !isMenuOrSlash) {
      const state = chatStates.get(chatId);

      // 1-bosqiç: Qurilma ID (MAC) qabul qiliş -> 2-bosqiçga ōtiş
      if (state.step === 'AWAITING_MANUAL_MAC') {
        if (role !== 'SUPER_ADMIN' && role !== 'IT_ADMIN') {
          chatStates.delete(chatId);
          return bot.sendMessage(chatId, 'Bu amal faqat Adminlar uçun.');
        }
        const candidateId = normalizeId(text);
        if (!isValidDeviceIdInput(candidateId)) {
          return bot.sendMessage(
            chatId,
            `Qurilma ID formati notōḡri.\n\n` +
              `Faqat harflar, raqamlar, <code>:</code>, <code>-</code> va <code>_</code> işlatilişi mumkin.\n` +
              `Misol: <code>AA:BB:CC:DD:EE:FF</code> yoki <code>BOARD_123ABC</code>\n\n` +
              `Qaytadan kiriting yoki <code>/cancel</code> yuboring:`,
            { parse_mode: 'HTML' }
          );
        }

        chatStates.set(chatId, {
          step: 'AWAITING_ROOM_NAME',
          payload: { targetId: candidateId },
          updatedAt: Date.now()
        });

        return bot.sendMessage(
          chatId,
          `<b>2-qadam: Xona nomini kiriting</b>\n` +
            `${DIVIDER}\n` +
            `Qurilma ID qabul qilindi: <code>${escapeHtml(candidateId)}</code>\n\n` +
            `Endi uşbu doska ōrnatilgan <b>xona nomini</b> yozib yuboring:\n` +
            `<i>(Masalan: 101-Fizika xonasi)</i>`,
          {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [[{ text: 'Bekor qiliş', callback_data: 'cmd_cancel' }]]
            }
          }
        );
      }

      // 2-bosqiç: Xona nomini qabul qiliş -> Bazaga saqlaş
      if (state.step === 'AWAITING_ROOM_NAME') {
        if (role !== 'SUPER_ADMIN' && role !== 'IT_ADMIN') {
          chatStates.delete(chatId);
          return bot.sendMessage(chatId, 'Bu amal faqat Adminlar uçun.');
        }
        const targetId = state.payload.targetId;
        const roomName = text.trim();

        if (roomName.length < 2) {
          return bot.sendMessage(
            chatId,
            `Xona nomi juda qisqa. Iltimos, tōliqroq yozing (masalan: <code>101-Fizika</code>) yoki <code>/cancel</code> bosing:`,
            { parse_mode: 'HTML' }
          );
        }

        if (looksLikeMacOrDeviceId(roomName)) {
          return bot.sendMessage(
            chatId,
            `Siz xona nomi ōrniga Qurilma ID (<code>${escapeHtml(roomName)}</code>) kiritdingiz.\n\n` +
              `Iltimos, hozir <code>${escapeHtml(targetId)}</code> uçun <b>xona nomini</b> yozib yuboring (masalan: <b>101-Fizika</b>):`,
            { parse_mode: 'HTML' }
          );
        }

        chatStates.delete(chatId);
        return saveRoomAndNotify(chatId, userId, displayName, role, targetId, roomName);
      }

      // Ōqituvçi qōşiş (interaktiv)
      if (state.step === 'AWAITING_TEACHER_INPUT') {
        if (role !== 'SUPER_ADMIN' && role !== 'IT_ADMIN') {
          chatStates.delete(chatId);
          return bot.sendMessage(chatId, 'Bu amal faqat Adminlar uçun.');
        }
        const parts = text.split(/\s+/);
        const targetId = parseInt(parts[0], 10);
        const teacherName = parts.slice(1).join(' ').trim();
        if (!targetId || targetId <= 0 || !teacherName) {
          return bot.sendMessage(
            chatId,
            `Format notōḡri. Quyidagiça yuboring:\n<code>123456789 Ali Valiyev</code>\n\nYoki bekor qiliş: <code>/cancel</code>`,
            { parse_mode: 'HTML' }
          );
        }

        chatStates.delete(chatId);
        const existing = db.teachers.find((t) => Number(t.id) === targetId);
        if (existing) {
          existing.name = teacherName;
        } else {
          db.teachers.push({ id: targetId, name: teacherName, addedAt: getFormattedTime() });
        }
        saveDatabase(db);
        logAccess(userId, displayName, role, `Ōqituvçi qōşildi: ${teacherName} (${targetId})`);

        await bot.sendMessage(
          chatId,
          `<b>Ōqituvçi muvaffaqiyatli saqlandi</b>\n${DIVIDER}\nIsm: <b>${escapeHtml(teacherName)}</b>\nTelegram ID: <code>${targetId}</code>`,
          { parse_mode: 'HTML', reply_markup: buildMainKeyboard(role) }
        );
        return renderTeachersManagement(chatId);
      }

      // IT Admin qōşiş (interaktiv)
      if (state.step === 'AWAITING_ADMIN_INPUT') {
        if (role !== 'SUPER_ADMIN') {
          chatStates.delete(chatId);
          return bot.sendMessage(chatId, 'Bu amal faqat Boş Super Admin uçun.');
        }
        const parts = text.split(/\s+/);
        const targetId = parseInt(parts[0], 10);
        const adminName = parts.slice(1).join(' ').trim();
        if (!targetId || targetId <= 0 || !adminName) {
          return bot.sendMessage(
            chatId,
            `Format notōḡri. Quyidagiça yuboring:\n<code>8223415949 Husniddin</code>\n\nYoki bekor qiliş: <code>/cancel</code>`,
            { parse_mode: 'HTML' }
          );
        }

        chatStates.delete(chatId);
        const existing = db.itAdmins.find((a) => Number(a.id) === targetId);
        if (existing) {
          existing.name = adminName;
        } else {
          db.itAdmins.push({ id: targetId, name: adminName, addedAt: getFormattedTime() });
        }
        saveDatabase(db);
        logAccess(userId, displayName, role, `IT Admin tayinlandi: ${adminName} (${targetId})`);

        await bot.sendMessage(
          chatId,
          `<b>IT Admin muvaffaqiyatli tayinlandi</b>\n${DIVIDER}\nIsm: <b>${escapeHtml(adminName)}</b>\nTelegram ID: <code>${targetId}</code>`,
          { parse_mode: 'HTML', reply_markup: buildMainKeyboard(role) }
        );
        return renderAdminsManagement(chatId);
      }
    }

    // ------------------------------------------
    // ASOSIY BUYRUQLAR VA TUGMALAR
    // ------------------------------------------

    // 1. /start yoki /help
    if (text === '/start' || text === '/help') {
      const now = Date.now();
      let onlineCount = 0;
      for (const b of connectedBoards.values()) {
        if (isBoardOnline(b, now)) onlineCount++;
      }

      const msgText =
        `<b>SmartBoard 86 — Boşqaruv Markazi</b>\n` +
        `${DIVIDER}\n` +
        `Foydalanuvçi: <b>${escapeHtml(displayName)}</b>\n` +
        `Maqomingiz: <b>${getRoleLabel(role)}</b>\n` +
        `Onlayn doskalar: <b>${onlineCount} / ${connectedBoards.size} ta</b>\n` +
        `Rōyxatdagi xonalar: <b>${db.rooms.length} ta</b>\n` +
        `Server holati: <b>Render Server Faol</b>`;

      await bot.sendMessage(chatId, msgText, {
        parse_mode: 'HTML',
        reply_markup: buildMainKeyboard(role)
      });

      return renderBoardList(chatId, null, role);
    }

    // 2. Darsni boşlaş (Oçiş)
    if (
      text === 'Darsni boşlaş' ||
      text === 'Darsni boshlash' ||
      text === 'Darsni boshlash (Ochish)' ||
      lowerText.includes('darsni boşlaş') ||
      lowerText.includes('darsni boshlash') ||
      lowerText.includes('dars boşlaş') ||
      lowerText.includes('dars boshlash') ||
      text.startsWith('/unlock') ||
      lowerText === 'oçiş' ||
      lowerText === 'ochish'
    ) {
      const explicitArg = text.startsWith('/unlock') ? text.replace('/unlock', '').trim() : '';
      if (explicitArg) {
        const matched = db.rooms.find(
          (r) =>
            normalizeId(r.id) === normalizeId(explicitArg) ||
            r.name.toLowerCase().includes(explicitArg.toLowerCase())
        );
        if (matched) {
          enqueueCommandForTarget(matched.id, {
            type: 'UNLOCK',
            teacherName: displayName,
            durationMinutes: 45,
            targetRoomId: matched.id
          });
          trackActiveLesson(matched.id, chatId, displayName, matched.name);
          logAccess(userId, displayName, role, `Dars boşlandi: ${matched.name} (45 daqiqa)`);
          return bot.sendMessage(
            chatId,
            `<b>Interaktiv Doska oçildi</b>\n${DIVIDER}\nXona: <b>${escapeHtml(matched.name)}</b>\nŌqituvçi: <b>${escapeHtml(displayName)}</b>\nDars vaqti: <b>45 daqiqa</b>\nVaqt: <code>${getFormattedTime()}</code>`,
            {
              parse_mode: 'HTML',
              reply_markup: {
                inline_keyboard: [
                  [
                    { text: 'Doskani qulflaş', callback_data: `action_lock:${matched.id}` },
                    { text: '+10 daqiqa', callback_data: `action_extend:${matched.id}` }
                  ],
                  [{ text: 'Doskalar rōyxatiga qaytiş', callback_data: 'show_board_list' }]
                ]
              }
            }
          );
        }
      }

      if (db.rooms.length === 0 && connectedBoards.size === 0) {
        return bot.sendMessage(
          chatId,
          `<b>Hozirça ulangan doska mavjud emas</b>\n${DIVIDER}\n` +
            `Serverga hali birorta SmartBoard ilovasi ulanmagan yoki xona biriktirilmagan.\n` +
            `Doskani yoqib internetga ulang va qayta urinib kōring.`,
          { parse_mode: 'HTML' }
        );
      }

      if (db.rooms.length === 1 && connectedBoards.size <= 1) {
        const singleRoom = db.rooms[0];
        enqueueCommandForTarget(singleRoom.id, {
          type: 'UNLOCK',
          teacherName: displayName,
          durationMinutes: 45,
          targetRoomId: singleRoom.id
        });
        trackActiveLesson(singleRoom.id, chatId, displayName, singleRoom.name);
        logAccess(userId, displayName, role, `Dars boşlandi: ${singleRoom.name} (45 daqiqa)`);
        return bot.sendMessage(
          chatId,
          `<b>Interaktiv Doska oçildi</b>\n${DIVIDER}\n` +
            `Xona: <b>${escapeHtml(singleRoom.name)}</b>\n` +
            `Ōqituvçi: <b>${escapeHtml(displayName)}</b>\n` +
            `Dars vaqti: <b>45 daqiqa</b>\n` +
            `Vaqt: <code>${getFormattedTime()}</code>`,
          {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [
                [
                  { text: 'Doskani qulflaş', callback_data: `action_lock:${singleRoom.id}` },
                  { text: '+10 daqiqa', callback_data: `action_extend:${singleRoom.id}` }
                ],
                [{ text: 'Doskalar rōyxatiga qaytiş', callback_data: 'show_board_list' }]
              ]
            }
          }
        );
      }

      return bot.sendMessage(
        chatId,
        `<b>Qaysi xonadagi doskani oçmoqçisiz?</b>\n\nIltimos, dars ōtadigan xonangizni tanlang:`,
        {
          parse_mode: 'HTML',
          reply_markup: buildRoomSelectionKeyboard('unlock_room', false)
        }
      );
    }

    // 3. Doskani qulflaş
    if (
      text === 'Doskani qulflaş' ||
      text === 'Doskani qulflash' ||
      text === 'Doskani qulflash (Bloklash)' ||
      lowerText.includes('qulflaş') ||
      lowerText.includes('qulflash') ||
      text.startsWith('/lock') ||
      lowerText === 'qulf'
    ) {
      const explicitArg = text.startsWith('/lock') ? text.replace('/lock', '').trim() : '';
      if (explicitArg) {
        const matched = db.rooms.find(
          (r) =>
            normalizeId(r.id) === normalizeId(explicitArg) ||
            r.name.toLowerCase().includes(explicitArg.toLowerCase())
        );
        if (matched) {
          enqueueCommandForTarget(matched.id, { type: 'LOCK', targetRoomId: matched.id });
          activeLessons.delete(normalizeId(matched.id));
          logAccess(userId, displayName, role, `Doska qulflandi: ${matched.name}`);
          return bot.sendMessage(
            chatId,
            `<b>Doska qulflandi</b>\n${DIVIDER}\nXona: <b>${escapeHtml(matched.name)}</b>\nMas’ul: <b>${escapeHtml(displayName)}</b>\nVaqt: <code>${getFormattedTime()}</code>`,
            {
              parse_mode: 'HTML',
              reply_markup: {
                inline_keyboard: [
                  [{ text: 'Darsni boşlaş (45 min)', callback_data: `action_unlock:${matched.id}` }],
                  [{ text: 'Doskalar rōyxatiga qaytiş', callback_data: 'show_board_list' }]
                ]
              }
            }
          );
        }
      }

      if (db.rooms.length === 0 && connectedBoards.size === 0) {
        return bot.sendMessage(chatId, 'Hozirça serverga ulangan doska mavjud emas.');
      }

      if (db.rooms.length === 1 && connectedBoards.size <= 1) {
        const singleRoom = db.rooms[0];
        enqueueCommandForTarget(singleRoom.id, { type: 'LOCK', targetRoomId: singleRoom.id });
        activeLessons.delete(normalizeId(singleRoom.id));
        logAccess(userId, displayName, role, `Doska qulflandi: ${singleRoom.name}`);
        return bot.sendMessage(
          chatId,
          `<b>Doska qulflandi</b>\n${DIVIDER}\nXona: <b>${escapeHtml(singleRoom.name)}</b>\nMas’ul: <b>${escapeHtml(displayName)}</b>\nVaqt: <code>${getFormattedTime()}</code>`,
          {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [
                [{ text: 'Darsni boşlaş (45 min)', callback_data: `action_unlock:${singleRoom.id}` }],
                [{ text: 'Doskalar rōyxatiga qaytiş', callback_data: 'show_board_list' }]
              ]
            }
          }
        );
      }

      return bot.sendMessage(
        chatId,
        `<b>Qaysi xonadagi doskani qulflamoqçisiz?</b>`,
        {
          parse_mode: 'HTML',
          reply_markup: buildRoomSelectionKeyboard('lock_room', true)
        }
      );
    }

    // 4. +10 daqiqa qōşiş
    if (
      text === '+10 daqiqa qōşiş' ||
      text === '+10 daqiqa qo\'shish' ||
      text.startsWith('/extend') ||
      text.includes('10 daqiqa')
    ) {
      const explicitArg = text.startsWith('/extend') ? text.replace('/extend', '').trim() : '';
      if (explicitArg) {
        const matched = db.rooms.find(
          (r) =>
            normalizeId(r.id) === normalizeId(explicitArg) ||
            r.name.toLowerCase().includes(explicitArg.toLowerCase())
        );
        if (matched) {
          enqueueCommandForTarget(matched.id, { type: 'EXTEND', minutes: 10, targetRoomId: matched.id });
          logAccess(userId, displayName, role, `+10 daqiqa qōşildi: ${matched.name}`);
          return bot.sendMessage(
            chatId,
            `<b>Dars vaqti 10 daqiqaga uzaytirildi</b>\n${DIVIDER}\nXona: <b>${escapeHtml(matched.name)}</b>\nVaqt: <code>${getFormattedTime()}</code>`,
            { parse_mode: 'HTML', reply_markup: buildMainKeyboard(role) }
          );
        }
      }

      if (db.rooms.length === 0 && connectedBoards.size === 0) {
        return bot.sendMessage(chatId, 'Hozirça serverga ulangan doska mavjud emas.', {
          reply_markup: buildMainKeyboard(role)
        });
      }

      if (db.rooms.length === 1 && connectedBoards.size <= 1) {
        const singleRoom = db.rooms[0];
        enqueueCommandForTarget(singleRoom.id, { type: 'EXTEND', minutes: 10, targetRoomId: singleRoom.id });
        logAccess(userId, displayName, role, `+10 daqiqa qōşildi: ${singleRoom.name}`);
        return bot.sendMessage(
          chatId,
          `<b>Dars vaqti 10 daqiqaga uzaytirildi</b>\n${DIVIDER}\nXona: <b>${escapeHtml(singleRoom.name)}</b>\nVaqt: <code>${getFormattedTime()}</code>`,
          { parse_mode: 'HTML', reply_markup: buildMainKeyboard(role) }
        );
      }

      return bot.sendMessage(
        chatId,
        `<b>Qaysi xonadagi darsga +10 daqiqa qōşmoqçisiz?</b>`,
        {
          parse_mode: 'HTML',
          reply_markup: buildRoomSelectionKeyboard('action_extend', true)
        }
      );
    }

    // 5. Doskalar holati
    if (
      text === 'Doskalar holati' ||
      text === 'Doskalar rōyxati va holati' ||
      text === 'Doskalar ro\'yxati va holati' ||
      text === '/status'
    ) {
      return renderBoardList(chatId, null, role);
    }

    // 6. Xonalar rōyxati
    if (text === 'Xonalar rōyxati' || text === 'Xonalar ro\'yxati' || text === '/rooms') {
      if (role !== 'SUPER_ADMIN' && role !== 'IT_ADMIN') {
        return bot.sendMessage(chatId, 'Bu amal faqat Super Admin va IT Adminlar uçun.');
      }
      return renderRoomsManagement(chatId);
    }

    // 7. Yangi xona qōşiş tugmasi
    if (text === 'Yangi xona qōşiş' || text === 'Yangi xona qo\'shish') {
      if (role !== 'SUPER_ADMIN' && role !== 'IT_ADMIN') {
        return bot.sendMessage(chatId, 'Bu amal faqat Super Admin va IT Adminlar uçun.');
      }

      const unassigned = getUnassignedBoards();
      const inline_keyboard = unassigned.map(({ key }) => [
        { text: `${key} ga xona nomi beriş`, callback_data: `cmd_setup_board:${key}` }
      ]);
      inline_keyboard.push([{ text: 'Qōlda ID / MAC kiritiş', callback_data: 'start_manual_room_add' }]);
      inline_keyboard.push([{ text: 'Doskalar rōyxatiga qaytiş', callback_data: 'show_board_list' }]);

      const body =
        unassigned.length > 0
          ? `<b>Aniqlangan yangi doskalar (${unassigned.length} ta)</b>\n${DIVIDER}\nQuyidagi doskalar tarmoqqa ulangan, ammo xona biriktirilmagan. Tanlang yoki qōlda kiriting:`
          : `<b>Yangi xona (doska) qōşiş</b>\n${DIVIDER}\n` +
            `1. Yangi doskada SmartBoard ilovasini işga tuşiring — bot avtomatik xabar yuboradi.\n` +
            `2. Yoki quyidagi <b>"Qōlda ID / MAC kiritiş"</b> tugmasini bosib doskani 2 qadamda qōşing.\n\n` +
            `<i>Tezkor buyruq formati:</i>\n<code>/add_room &lt;MAC_MANZIL&gt; &lt;XONA_NOMI&gt;</code>`;

      return bot.sendMessage(chatId, body, {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard }
      });
    }

    // 7.1 Qōlda buyruq orqali xona qōşiş
    if (text.startsWith('/add_room')) {
      if (role !== 'SUPER_ADMIN' && role !== 'IT_ADMIN') {
        return bot.sendMessage(chatId, 'Bu amal faqat Super Admin va IT Adminlar uçun.');
      }
      const rawArgs = text.replace('/add_room', '').trim();
      if (!rawArgs) {
        chatStates.set(chatId, {
          step: 'AWAITING_MANUAL_MAC',
          payload: {},
          updatedAt: Date.now()
        });
        return bot.sendMessage(
          chatId,
          `<b>1-qadam: Qurilma ID (MAC) manzilini kiriting</b>\n${DIVIDER}\n` +
            `Doska ekranidagi Qurilma ID yoki MAC manzilni yozib yuboring:\n` +
            `<i>(Masalan: 00:1A:2B:3C:4D:5E yoki BOARD_A1B2C3)</i>\n\n` +
            `Bekor qiliş: <code>/cancel</code>`,
          { parse_mode: 'HTML' }
        );
      }

      const parts = rawArgs.split(/\s+/);
      const roomId = normalizeId(parts[0]);
      const roomName = parts.slice(1).join(' ').trim();

      if (!roomId || !isValidDeviceIdInput(roomId)) {
        return bot.sendMessage(
          chatId,
          `<b>Xona qōşiş formati:</b>\n\n<code>/add_room &lt;QURILMA_MAC_ID&gt; &lt;XONA_NOMI&gt;</code>\n\nMisol:\n<code>/add_room 00:1A:2B:3C:4D:5E 101-Fizika xonasi</code>`,
          { parse_mode: 'HTML' }
        );
      }

      if (!roomName) {
        chatStates.set(chatId, {
          step: 'AWAITING_ROOM_NAME',
          payload: { targetId: roomId },
          updatedAt: Date.now()
        });
        return bot.sendMessage(
          chatId,
          `<b>2-qadam: Xona nomini kiriting</b>\n${DIVIDER}\nQurilma ID: <code>${escapeHtml(roomId)}</code>\n\nEndi xona nomini yozib yuboring (masalan: <b>101-Fizika</b>):`,
          { parse_mode: 'HTML' }
        );
      }

      return saveRoomAndNotify(chatId, userId, displayName, role, roomId, roomName);
    }

    // 8. Xonani ōçiriş
    if (text.startsWith('/del_room')) {
      if (role !== 'SUPER_ADMIN' && role !== 'IT_ADMIN') {
        return bot.sendMessage(chatId, 'Bu amal faqat Super Admin va IT Adminlar uçun.');
      }
      const targetId = normalizeId(text.replace('/del_room', ''));
      if (!targetId) {
        return bot.sendMessage(chatId, 'Format: <code>/del_room &lt;QURILMA_ID&gt;</code>', { parse_mode: 'HTML' });
      }
      const removed = removeRoomById(targetId);
      if (removed) {
        logAccess(userId, displayName, role, `Xona ōçirildi: ${removed.name} (${removed.id})`);
        return bot.sendMessage(
          chatId,
          `Xona (<b>${escapeHtml(removed.name)}</b> — <code>${escapeHtml(removed.id)}</code>) rōyxatdan ōçirildi.`,
          { parse_mode: 'HTML' }
        );
      }
      return bot.sendMessage(chatId, `Xona topilmadi: <code>${escapeHtml(targetId)}</code>`, { parse_mode: 'HTML' });
    }

    // 9. Ōqituvçilar rōyxati
    if (text === 'Ōqituvçilar' || text === 'O\'qituvchilar' || text === '/teachers') {
      if (role !== 'SUPER_ADMIN' && role !== 'IT_ADMIN') {
        return bot.sendMessage(chatId, 'Bu amal faqat Super Admin va IT Adminlar uçun.');
      }
      return renderTeachersManagement(chatId);
    }

    // 10. Ōqituvçi qōşiş
    if (text.startsWith('/add_teacher')) {
      if (role !== 'SUPER_ADMIN' && role !== 'IT_ADMIN') {
        return bot.sendMessage(chatId, 'Bu amal faqat Super Admin va IT Adminlar uçun.');
      }
      const parts = text.replace('/add_teacher', '').trim().split(/\s+/);
      const targetId = parseInt(parts[0], 10);
      const teacherName = parts.slice(1).join(' ').trim();

      if (!targetId || targetId <= 0 || !teacherName) {
        return bot.sendMessage(
          chatId,
          `Format: <code>/add_teacher &lt;Telegram_ID&gt; &lt;F.I.Ş&gt;</code>\nMisol:\n<code>/add_teacher 12345678 Ali Valiyev</code>`,
          { parse_mode: 'HTML' }
        );
      }

      const existing = db.teachers.find((t) => Number(t.id) === targetId);
      if (existing) {
        existing.name = teacherName;
      } else {
        db.teachers.push({ id: targetId, name: teacherName, addedAt: getFormattedTime() });
      }
      saveDatabase(db);
      logAccess(userId, displayName, role, `Ōqituvçi qōşildi: ${teacherName} (${targetId})`);
      return bot.sendMessage(
        chatId,
        `Ōqituvçi (<b>${escapeHtml(teacherName)}</b> — <code>${targetId}</code>) muvaffaqiyatli saqlandi.`,
        { parse_mode: 'HTML' }
      );
    }

    // 11. Ōqituvçini ōçiriş
    if (text.startsWith('/del_teacher')) {
      if (role !== 'SUPER_ADMIN' && role !== 'IT_ADMIN') {
        return bot.sendMessage(chatId, 'Bu amal faqat Super Admin va IT Adminlar uçun.');
      }
      const targetId = parseInt(text.replace('/del_teacher', '').trim(), 10);
      const index = db.teachers.findIndex((t) => Number(t.id) === targetId);
      if (index !== -1) {
        const removed = db.teachers.splice(index, 1)[0];
        saveDatabase(db);
        logAccess(userId, displayName, role, `Ōqituvçi ōçirildi: ${removed.name} (${targetId})`);
        return bot.sendMessage(chatId, `Ōqituvçi (<b>${escapeHtml(removed.name)}</b>) ōçirildi.`, { parse_mode: 'HTML' });
      }
      return bot.sendMessage(chatId, 'Ōqituvçi topilmadi.');
    }

    // 12. IT Adminlar boşqaruvi (Super Admin uçun)
    if (text === 'IT Adminlar' || text === '/admins') {
      if (role !== 'SUPER_ADMIN') {
        return bot.sendMessage(chatId, `Bu bōlim faqat Boş Super Admin (ID: ${SUPER_ADMIN_ID}) uçun.`);
      }
      return renderAdminsManagement(chatId);
    }

    if (text.startsWith('/add_admin')) {
      if (role !== 'SUPER_ADMIN') {
        return bot.sendMessage(chatId, 'Bu amal faqat Boş Super Admin uçun.');
      }
      const parts = text.replace('/add_admin', '').trim().split(/\s+/);
      const targetId = parseInt(parts[0], 10);
      const adminName = parts.slice(1).join(' ').trim();

      if (!targetId || targetId <= 0 || !adminName) {
        return bot.sendMessage(
          chatId,
          `Format: <code>/add_admin &lt;Telegram_ID&gt; &lt;Ism&gt;</code>\nMisol:\n<code>/add_admin 8223415949 Husniddin</code>`,
          { parse_mode: 'HTML' }
        );
      }

      const existing = db.itAdmins.find((a) => Number(a.id) === targetId);
      if (existing) {
        existing.name = adminName;
      } else {
        db.itAdmins.push({ id: targetId, name: adminName, addedAt: getFormattedTime() });
      }
      saveDatabase(db);
      logAccess(userId, displayName, role, `IT Admin tayinlandi: ${adminName} (${targetId})`);
      return bot.sendMessage(
        chatId,
        `IT Admin (<b>${escapeHtml(adminName)}</b> — <code>${targetId}</code>) muvaffaqiyatli tayinlandi.`,
        { parse_mode: 'HTML' }
      );
    }

    if (text.startsWith('/del_admin')) {
      if (role !== 'SUPER_ADMIN') {
        return bot.sendMessage(chatId, 'Bu amal faqat Boş Super Admin uçun.');
      }
      const targetId = parseInt(text.replace('/del_admin', '').trim(), 10);
      const index = db.itAdmins.findIndex((a) => Number(a.id) === targetId);
      if (index !== -1) {
        const removed = db.itAdmins.splice(index, 1)[0];
        saveDatabase(db);
        logAccess(userId, displayName, role, `IT Admin ōçirildi: ${removed.name} (${targetId})`);
        return bot.sendMessage(chatId, `IT Admin (<b>${escapeHtml(removed.name)}</b>) ōçirildi.`, { parse_mode: 'HTML' });
      }
      return bot.sendMessage(chatId, 'IT Admin topilmadi.');
    }

    // 13. Kiriş jurnali
    if (text === 'Kiriş jurnali' || text === 'Kirish jurnali' || text === '/logs') {
      if (role !== 'SUPER_ADMIN' && role !== 'IT_ADMIN') {
        return bot.sendMessage(chatId, 'Bu amal faqat Super Admin va IT Adminlar uçun.');
      }
      const logs = db.logs.slice(0, 15);
      if (logs.length === 0) {
        return bot.sendMessage(chatId, 'Hozirça kiriş jurnali bōş.', {
          reply_markup: buildMainKeyboard(role)
        });
      }
      let logMsg = `<b>Tizimga kiriş jurnali (Oxirgi 15 ta)</b>\n${DIVIDER}\n\n`;
      logs.forEach((l, idx) => {
        logMsg +=
          `${idx + 1}. [<code>${escapeHtml(l.timestamp)}</code>] <b>${escapeHtml(l.userName)}</b>\n` +
          `   Amal: <i>${escapeHtml(l.action)}</i>\n\n`;
      });
      return bot.sendMessage(chatId, logMsg, {
        parse_mode: 'HTML',
        reply_markup: buildMainKeyboard(role)
      });
    }

    // 14. Taşqi API Tizimi (Adminlar uçun)
    if (text === 'API Tizimi' || text.startsWith('/api')) {
      if (role !== 'SUPER_ADMIN' && role !== 'IT_ADMIN') {
        return bot.sendMessage(chatId, 'Bu bōlim faqat Super Admin va IT Adminlar uçun.');
      }
      return renderApiManagement(chatId);
    }

    // 15. Tizim ma’lumotlarini tōliq tozalaş (Faqat Super Admin)
    if (text === '/reset_system') {
      if (role !== 'SUPER_ADMIN') {
        return bot.sendMessage(chatId, `Bu buyruq faqat Boş Super Admin (ID: ${SUPER_ADMIN_ID}) uçun.`);
      }
      return bot.sendMessage(
        chatId,
        `<b>Tizim ma’lumotlarini tōliq tozalaş</b>\n${DIVIDER}\n` +
          `Diqqat! Tasdiqlasangiz quyidagilar tōliq ōçiriladi:\n` +
          `• Barça xonalar va doska biriktirişlari\n` +
          `• Ōqituvçilar rōyxati\n` +
          `• Kiriş va boşqaruv jurnallari\n\n` +
          `<b>Saqlanib qoladi:</b>\n` +
          `• API tizimi va barça API kalitlar\n` +
          `• Super Admin (<code>${SUPER_ADMIN_ID}</code>) va IT Adminlar (${db.itAdmins.length} ta)\n\n` +
          `Davom etişni tasdiqlaysizmi?`,
        {
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [
              [{ text: 'Ha, tōliq tozalaş', callback_data: 'confirm_reset_system' }],
              [{ text: 'Bekor qiliş', callback_data: 'cmd_cancel' }]
            ]
          }
        }
      );
    }

    // Noma’lum matn bōlsa, asosiy menyuni kōrsatiş
    return bot.sendMessage(
      chatId,
      `Buyruq tuşunilmadi. Quyidagi tugmalardan foydalaning yoki <code>/start</code> bosing:`,
      { parse_mode: 'HTML', reply_markup: buildMainKeyboard(role) }
    );
  });

  // ==========================================
  // INLINE TUGMALAR (CALLBACK QUERY) TINGLOVÇISI
  // ==========================================
  bot.on('callback_query', async (query) => {
    const chatId = query.message && query.message.chat ? query.message.chat.id : query.from.id;
    const messageId = query.message ? query.message.message_id : null;
    const userId = query.from.id;
    const data = query.data || '';

    try {
      await bot.answerCallbackQuery(query.id);
    } catch (_) {}

    const { isAuthorized, role, name: customName } = checkUserRole(userId);
    const userName =
      [query.from.first_name, query.from.last_name].filter(Boolean).join(' ') || `Foydalanuvçi (${userId})`;
    const displayName = customName || userName;

    if (!isAuthorized) {
      return bot.sendMessage(chatId, 'Sizda uşbu tizimdan foydalaniş ruxsati yōq.');
    }

    // 1. Doskalar rōyxatiga qaytiş / Bekor qiliş
    if (data === 'show_board_list' || data === 'cmd_cancel') {
      chatStates.delete(chatId);
      return renderBoardList(chatId, messageId, role);
    }

    // 2. Doskani tanlaş va boşqaruv kartasi
    if (data.startsWith('select_board:')) {
      const targetRoomId = normalizeId(data.replace('select_board:', ''));
      return renderBoardDetails(chatId, targetRoomId, messageId);
    }

    // 3. Doskani oçiş
    if (data.startsWith('action_unlock:') || data.startsWith('unlock_room:')) {
      const targetRoomId = normalizeId(data.replace('action_unlock:', '').replace('unlock_room:', ''));
      const isAll = targetRoomId === 'ALL';
      const room = db.rooms.find((r) => normalizeId(r.id) === targetRoomId);
      const roomTitle = isAll ? 'Barça doskalar' : (room ? room.name : targetRoomId);

      if (isAll) {
        broadcastCommand({
          type: 'UNLOCK',
          teacherName: displayName,
          durationMinutes: 45
        });
      } else {
        enqueueCommandForTarget(targetRoomId, {
          type: 'UNLOCK',
          teacherName: displayName,
          durationMinutes: 45,
          targetRoomId
        });
      }

      trackActiveLesson(targetRoomId, chatId, displayName, roomTitle);
      logAccess(userId, displayName, role, `Dars boşlandi (Oçildi): ${roomTitle} (45 daqiqa)`);

      const confirmText =
        `<b>Interaktiv Doska oçildi</b>\n` +
        `${DIVIDER}\n` +
        `Xona: <b>${escapeHtml(roomTitle)}</b>\n` +
        `Ōqituvçi: <b>${escapeHtml(displayName)}</b>\n` +
        `Dars vaqti: <b>45 daqiqa</b>\n` +
        `Vaqt: <code>${getFormattedTime()}</code>\n\n` +
        `<i>Boşqariş uçun tugmalardan foydalaning:</i>`;

      const inline_keyboard = [
        [
          { text: 'Doskani qulflaş', callback_data: `action_lock:${targetRoomId}` },
          { text: '+10 daqiqa', callback_data: `action_extend:${targetRoomId}` }
        ],
        [{ text: 'Doskalar rōyxatiga qaytiş', callback_data: 'show_board_list' }]
      ];
      return sendOrEdit(chatId, confirmText, { inline_keyboard }, messageId);
    }

    // 4. Doskani qulflaş
    if (data.startsWith('action_lock:') || data.startsWith('lock_room:')) {
      const targetRoomId = normalizeId(data.replace('action_lock:', '').replace('lock_room:', ''));
      const isAll = targetRoomId === 'ALL';
      const room = db.rooms.find((r) => normalizeId(r.id) === targetRoomId);
      const roomTitle = isAll ? 'Barça doskalar' : (room ? room.name : targetRoomId);

      if (isAll) {
        broadcastCommand({ type: 'LOCK' });
      } else {
        enqueueCommandForTarget(targetRoomId, { type: 'LOCK', targetRoomId });
      }

      activeLessons.delete(targetRoomId);
      logAccess(userId, displayName, role, `Doska qulflandi: ${roomTitle}`);

      const confirmText =
        `<b>Doska qulflandi</b>\n` +
        `${DIVIDER}\n` +
        `Xona: <b>${escapeHtml(roomTitle)}</b>\n` +
        `Mas’ul: <b>${escapeHtml(displayName)}</b>\n` +
        `Vaqt: <code>${getFormattedTime()}</code>\n\n` +
        `<i>Qayta oçiş yoki rōyxatga qaytiş:</i>`;

      const inline_keyboard = [
        [{ text: 'Darsni boşlaş (45 min)', callback_data: `action_unlock:${targetRoomId}` }],
        [{ text: 'Doskalar rōyxatiga qaytiş', callback_data: 'show_board_list' }]
      ];
      return sendOrEdit(chatId, confirmText, { inline_keyboard }, messageId);
    }

    // 5. Vaqt uzaytiriş
    if (data.startsWith('action_extend:')) {
      const targetRoomId = normalizeId(data.replace('action_extend:', ''));
      const isAll = targetRoomId === 'ALL';
      const room = db.rooms.find((r) => normalizeId(r.id) === targetRoomId);
      const roomTitle = isAll ? 'Barça doskalar' : (room ? room.name : targetRoomId);

      if (isAll) {
        broadcastCommand({ type: 'EXTEND', minutes: 10 });
      } else {
        enqueueCommandForTarget(targetRoomId, { type: 'EXTEND', minutes: 10, targetRoomId });
      }

      logAccess(userId, displayName, role, `+10 daqiqa qōşildi: ${roomTitle}`);

      const confirmText =
        `<b>Dars vaqti 10 daqiqaga uzaytirildi</b>\n` +
        `${DIVIDER}\n` +
        `Xona: <b>${escapeHtml(roomTitle)}</b>\n` +
        `Mas’ul: <b>${escapeHtml(displayName)}</b>\n` +
        `Vaqt: <code>${getFormattedTime()}</code>`;

      const inline_keyboard = [
        [
          { text: 'Doskani qulflaş', callback_data: `action_lock:${targetRoomId}` },
          { text: 'Doskalar rōyxatiga qaytiş', callback_data: 'show_board_list' }
        ]
      ];
      return sendOrEdit(chatId, confirmText, { inline_keyboard }, messageId);
    }

    // 6. Yangi doskaga xona nomi kiritiş (Avtomatik aniqlangan doskadan)
    if (data.startsWith('cmd_setup_board:')) {
      if (role !== 'SUPER_ADMIN' && role !== 'IT_ADMIN') {
        return bot.sendMessage(chatId, 'Bu amal faqat Super Admin va IT Adminlar uçun.');
      }
      const targetId = normalizeId(data.replace('cmd_setup_board:', ''));
      chatStates.set(chatId, {
        step: 'AWAITING_ROOM_NAME',
        payload: { targetId },
        updatedAt: Date.now()
      });

      return bot.sendMessage(
        chatId,
        `<b>Doskani xonaga biriktiriş</b>\n` +
          `${DIVIDER}\n` +
          `Qurilma ID: <code>${escapeHtml(targetId)}</code>\n\n` +
          `Iltimos, uşbu doska ōrnatilgan <b>xona nomini</b> yozib yuboring:\n` +
          `<i>(Masalan: 101-Fizika yoki 204-Informatika)</i>`,
        {
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [[{ text: 'Bekor qiliş', callback_data: 'cmd_cancel' }]]
          }
        }
      );
    }

    // 7. Qōlda 2 bosqiçli xona qōşiş (1. ID -> 2. Xona nomi)
    if (data === 'start_manual_room_add') {
      if (role !== 'SUPER_ADMIN' && role !== 'IT_ADMIN') {
        return bot.sendMessage(chatId, 'Bu amal faqat Super Admin va IT Adminlar uçun.');
      }
      chatStates.set(chatId, {
        step: 'AWAITING_MANUAL_MAC',
        payload: {},
        updatedAt: Date.now()
      });

      return bot.sendMessage(
        chatId,
        `<b>1-qadam: Qurilma ID (MAC) manzilini kiriting</b>\n` +
          `${DIVIDER}\n` +
          `Yangi xona uçun doskaning MAC manzilini yoki Qurilma ID sini yozib yuboring:\n` +
          `<i>(Masalan: 00:1A:2B:3C:4D:5E yoki BOARD_123ABC)</i>`,
        {
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [[{ text: 'Bekor qiliş', callback_data: 'cmd_cancel' }]]
          }
        }
      );
    }

    // 8. Xonani inline tugma orqali ōçiriş
    if (data.startsWith('del_room:')) {
      if (role !== 'SUPER_ADMIN' && role !== 'IT_ADMIN') {
        return bot.sendMessage(chatId, 'Bu amal faqat Super Admin va IT Adminlar uçun.');
      }
      const targetId = normalizeId(data.replace('del_room:', ''));
      const removed = removeRoomById(targetId);
      if (removed) {
        logAccess(userId, displayName, role, `Xona ōçirildi: ${removed.name} (${removed.id})`);
      }
      return renderRoomsManagement(chatId, messageId);
    }

    // 9. Ōqituvçi qōşiş / ōçiriş inline oqimi
    if (data === 'start_add_teacher') {
      if (role !== 'SUPER_ADMIN' && role !== 'IT_ADMIN') {
        return bot.sendMessage(chatId, 'Bu amal faqat Super Admin va IT Adminlar uçun.');
      }
      chatStates.set(chatId, {
        step: 'AWAITING_TEACHER_INPUT',
        payload: {},
        updatedAt: Date.now()
      });
      return bot.sendMessage(
        chatId,
        `<b>Yangi ōqituvçi qōşiş</b>\n${DIVIDER}\n` +
          `Ōqituvçining Telegram ID raqami va F.I.Ş ni bitta xabarda yuboring:\n` +
          `<i>Misol:</i> <code>123456789 Ali Valiyev</code>`,
        {
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [[{ text: 'Bekor qiliş', callback_data: 'cmd_cancel' }]]
          }
        }
      );
    }

    if (data.startsWith('del_teacher:')) {
      if (role !== 'SUPER_ADMIN' && role !== 'IT_ADMIN') {
        return bot.sendMessage(chatId, 'Bu amal faqat Super Admin va IT Adminlar uçun.');
      }
      const targetId = parseInt(data.replace('del_teacher:', '').trim(), 10);
      const index = db.teachers.findIndex((t) => Number(t.id) === targetId);
      if (index !== -1) {
        const removed = db.teachers.splice(index, 1)[0];
        saveDatabase(db);
        logAccess(userId, displayName, role, `Ōqituvçi ōçirildi: ${removed.name} (${targetId})`);
      }
      return renderTeachersManagement(chatId, messageId);
    }

    // 10. IT Admin qōşiş / ōçiriş inline oqimi (Super Admin)
    if (data === 'start_add_admin') {
      if (role !== 'SUPER_ADMIN') {
        return bot.sendMessage(chatId, 'Bu amal faqat Boş Super Admin uçun.');
      }
      chatStates.set(chatId, {
        step: 'AWAITING_ADMIN_INPUT',
        payload: {},
        updatedAt: Date.now()
      });
      return bot.sendMessage(
        chatId,
        `<b>Yangi IT Admin tayinlaş</b>\n${DIVIDER}\n` +
          `IT Admin Telegram ID raqami va ismini bitta xabarda yuboring:\n` +
          `<i>Misol:</i> <code>8223415949 Husniddin</code>`,
        {
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [[{ text: 'Bekor qiliş', callback_data: 'cmd_cancel' }]]
          }
        }
      );
    }

    if (data.startsWith('del_admin:')) {
      if (role !== 'SUPER_ADMIN') {
        return bot.sendMessage(chatId, 'Bu amal faqat Boş Super Admin uçun.');
      }
      const targetId = parseInt(data.replace('del_admin:', '').trim(), 10);
      const index = db.itAdmins.findIndex((a) => Number(a.id) === targetId);
      if (index !== -1) {
        const removed = db.itAdmins.splice(index, 1)[0];
        saveDatabase(db);
        logAccess(userId, displayName, role, `IT Admin ōçirildi: ${removed.name} (${targetId})`);
      }
      return renderAdminsManagement(chatId, messageId);
    }

    // 11. API kalitlari boşqaruvi (Admin)
    if (data === 'show_api_panel') {
      if (role !== 'SUPER_ADMIN' && role !== 'IT_ADMIN') {
        return bot.sendMessage(chatId, 'Bu bōlim faqat Super Admin va IT Adminlar uçun.');
      }
      return renderApiManagement(chatId, messageId);
    }

    if (data === 'create_api_key') {
      if (role !== 'SUPER_ADMIN' && role !== 'IT_ADMIN') {
        return bot.sendMessage(chatId, 'Bu amal faqat Super Admin va IT Adminlar uçun.');
      }
      const keyNumber = (Array.isArray(db.apiKeys) ? db.apiKeys.length : 0) + 1;
      const { rawKey, record } = createApiKeyRecord(`Kalit #${keyNumber}`, displayName);
      logAccess(userId, displayName, role, `Yangi API kalit yaratildi: ${record.prefix}`);

      await bot.sendMessage(
        chatId,
        `<b>Yangi API Kalit Yaratildi</b>\n${DIVIDER}\n` +
          `Nomi: <b>${escapeHtml(record.name)}</b>\n` +
          `Kalit (nusxalab saqlang, u faqat bir marta kōrsatiladi):\n` +
          `<code>${escapeHtml(rawKey)}</code>\n\n` +
          `<b>Sōrov sarlavhasi:</b> <code>X-API-Key: ${escapeHtml(rawKey)}</code>`,
        {
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [[{ text: 'API rōyxatiga qaytiş', callback_data: 'show_api_panel' }]]
          }
        }
      );
      return;
    }

    if (data.startsWith('del_api_key:')) {
      if (role !== 'SUPER_ADMIN' && role !== 'IT_ADMIN') {
        return bot.sendMessage(chatId, 'Bu amal faqat Super Admin va IT Adminlar uçun.');
      }
      const keyId = data.replace('del_api_key:', '').trim();
      if (Array.isArray(db.apiKeys)) {
        const idx = db.apiKeys.findIndex((k) => k.id === keyId);
        if (idx !== -1) {
          const removed = db.apiKeys.splice(idx, 1)[0];
          saveDatabase(db);
          logAccess(userId, displayName, role, `API kalit bekor qilindi: ${removed.prefix}`);
        }
      }
      return renderApiManagement(chatId, messageId);
    }

    // 12. Tizim ma’lumotlarini tozalaş (Faqat Super Admin)
    if (data === 'ask_reset_system') {
      if (role !== 'SUPER_ADMIN') {
        return bot.sendMessage(chatId, `Bu amal faqat Boş Super Admin (ID: ${SUPER_ADMIN_ID}) uçun.`);
      }
      return sendOrEdit(
        chatId,
        `<b>Tizim ma’lumotlarini tōliq tozalaş</b>\n${DIVIDER}\n` +
          `Diqqat! Tasdiqlasangiz quyidagilar tōliq ōçiriladi:\n` +
          `• Barça xonalar va doska biriktirişlari\n` +
          `• Ōqituvçilar rōyxati\n` +
          `• Kiriş va boşqaruv jurnallari\n\n` +
          `<b>Saqlanib qoladi:</b>\n` +
          `• API tizimi va barça API kalitlar\n` +
          `• Super Admin (<code>${SUPER_ADMIN_ID}</code>) va IT Adminlar (${db.itAdmins.length} ta)\n\n` +
          `Davom etişni tasdiqlaysizmi?`,
        {
          inline_keyboard: [
            [{ text: 'Ha, tōliq tozalaş', callback_data: 'confirm_reset_system' }],
            [{ text: 'Bekor qiliş', callback_data: 'cmd_cancel' }]
          ]
        },
        messageId
      );
    }

    if (data === 'confirm_reset_system') {
      if (role !== 'SUPER_ADMIN') {
        return bot.sendMessage(chatId, `Bu amal faqat Boş Super Admin (ID: ${SUPER_ADMIN_ID}) uçun.`);
      }
      resetEntireDatabase(displayName);
      return sendOrEdit(
        chatId,
        `<b>Tizim ma’lumotlari tōliq tozalandi</b>\n${DIVIDER}\n` +
          `• Xonalar: <b>0 ta</b>\n` +
          `• Ōqituvçilar: <b>0 ta</b>\n` +
          `• Jurnallar: <b>0 ta</b>\n\n` +
          `<b>Saqlab qolindi:</b>\n` +
          `• Super Admin: <code>${SUPER_ADMIN_ID}</code>\n` +
          `• IT Adminlar: <b>${db.itAdmins.length} ta</b>\n` +
          `• API tizimi faol (saqlangan kalitlar: <b>${Array.isArray(db.apiKeys) ? db.apiKeys.length : 0} ta</b>)\n` +
          `• Yangi davr: <code>${escapeHtml(db.deployEpoch || '')}</code>`,
        {
          inline_keyboard: [[{ text: 'Doskalar rōyxatiga qaytiş', callback_data: 'show_board_list' }]]
        },
        messageId
      );
    }
  });
}

// ==========================================
// SERVERNI IŞGA TUŞIRIŞ
// ==========================================
app.listen(PORT, '0.0.0.0', () => {
  console.log('=========================================');
  console.log('SmartBoard Render Server işga tuşdi!');
  console.log(`Port: ${PORT}`);
  console.log(`Super Admin ID: ${SUPER_ADMIN_ID}`);
  console.log(`Baza fayli: ${DB_FILE}`);
  console.log('=========================================');
});
