const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const DEPLOY_ID_FILE = path.join(ROOT_DIR, '.deploy-build-id');
const LAST_DEPLOY_FILE = path.join(DATA_DIR, '.last-deploy-id');

function removeDirContents(dirPath) {
  if (!fs.existsSync(dirPath)) return;
  for (const entry of fs.readdirSync(dirPath)) {
    const fullPath = path.join(dirPath, entry);
    try {
      fs.rmSync(fullPath, { recursive: true, force: true });
    } catch (err) {
      console.error(`[DEPLOY RESET] Faylni ōçirişda xatolik (${fullPath}):`, err.message);
    }
  }
}

function wipeAllData() {
  try {
    // 1. data/ papkasidagi barcha ma’lumotlar (smartboard_db.json, jurnallar va h.k.) ni tōliq ōçiriş
    if (fs.existsSync(DATA_DIR)) {
      removeDirContents(DATA_DIR);
    } else {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }

    // 2. Ildiz papkada qolib ketgan vaqtinçalik DB yoki log fayllarni ham tozalaş
    if (fs.existsSync(ROOT_DIR)) {
      const rootEntries = fs.readdirSync(ROOT_DIR);
      for (const name of rootEntries) {
        if (
          /^smartboard_db.*\.json$/i.test(name) ||
          /\.(sqlite|sqlite3|log)$/i.test(name)
        ) {
          try {
            fs.rmSync(path.join(ROOT_DIR, name), { recursive: true, force: true });
          } catch (_) {}
        }
      }
    }

    console.log('[DEPLOY RESET] Barcha eski ma’lumotlar tegi bilan tōliq ōçirildi.');
    return true;
  } catch (err) {
    console.error('[DEPLOY RESET] Ma’lumotlarni tozalaşda xatolik:', err);
    return false;
  }
}

function getDeployIdentifier() {
  const parts = [];

  // 1. Render deploy ID yoki commit xeşi (Render Environment dan olinadi)
  if (process.env.RENDER_GIT_COMMIT) parts.push(`commit:${process.env.RENDER_GIT_COMMIT.trim()}`);
  if (process.env.RENDER_DEPLOY_ID) parts.push(`deploy:${process.env.RENDER_DEPLOY_ID.trim()}`);
  if (process.env.RENDER_INSTANCE_ID) parts.push(`inst:${process.env.RENDER_INSTANCE_ID.trim()}`);
  if (process.env.GIT_COMMIT) parts.push(`git:${process.env.GIT_COMMIT.trim()}`);

  // 2. Build vaqtida yozilgan maxsus deploy belgisi (.deploy-build-id)
  if (fs.existsSync(DEPLOY_ID_FILE)) {
    try {
      const fileId = fs.readFileSync(DEPLOY_ID_FILE, 'utf8').trim();
      if (fileId) parts.push(`file:${fileId}`);
    } catch (_) {}
  }

  // 3. Kod fayllari (server.js, package.json, reset-data.js) ning kriptografik SHA-256 xeşi
  // Har qanday kod ōzgarişi yuz berganda xeş ōzgaradi va yangi deploy deb hisoblanadi
  try {
    const hash = crypto.createHash('sha256');
    const filesToHash = [
      path.join(ROOT_DIR, 'server.js'),
      path.join(ROOT_DIR, 'package.json'),
      path.join(__dirname, 'reset-data.js'),
      path.join(ROOT_DIR, 'render.yaml'),
      path.join(ROOT_DIR, '.env.example'),
      path.join(ROOT_DIR, 'public', 'index.html')
    ];
    for (const f of filesToHash) {
      if (fs.existsSync(f)) {
        hash.update(fs.readFileSync(f));
      }
    }
    parts.push(`code:${hash.digest('hex').slice(0, 16)}`);
  } catch (_) {}

  return parts.join('_') || `build_${Date.now()}`;
}

function writeBuildDeployId() {
  try {
    const commit = (process.env.RENDER_GIT_COMMIT || process.env.GIT_COMMIT || 'build').slice(0, 12);
    const deployId = `${commit}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    fs.writeFileSync(DEPLOY_ID_FILE, deployId, 'utf8');
    return deployId;
  } catch (err) {
    console.error('[DEPLOY RESET] Deploy ID yozışda xatolik:', err);
    return null;
  }
}

function ensureDeployReset() {
  if (process.env.RESET_ON_DEPLOY === 'false') {
    return false;
  }

  // FORCE_RESET_DATA o'rnatilgan bo'lsa har safar tozalash
  if (process.env.FORCE_RESET_DATA === 'true') {
    console.log('[DEPLOY RESET] FORCE_RESET_DATA aniqlandi. Ma’lumotlar tozalanmoqda...');
    wipeAllData();
    const forcedId = `force_${Date.now()}`;
    try {
      fs.writeFileSync(LAST_DEPLOY_FILE, forcedId, 'utf8');
    } catch (_) {}
    return true;
  }

  try {
    const currentDeployId = getDeployIdentifier();
    const lastDeployId = fs.existsSync(LAST_DEPLOY_FILE)
      ? fs.readFileSync(LAST_DEPLOY_FILE, 'utf8').trim()
      : '';

    // Agar avvalgi deploy belgisi bōlmasa yoki yangi deploy ID ga teng bōlmasa
    if (!lastDeployId || currentDeployId !== lastDeployId) {
      console.log(`[DEPLOY RESET] Yangi deploy / ōzgarışlar aniqlandi (${currentDeployId}). Eski ma’lumotlar tozalanmoqda...`);
      wipeAllData();
      try {
        fs.writeFileSync(LAST_DEPLOY_FILE, currentDeployId, 'utf8');
      } catch (err) {
        console.error('[DEPLOY RESET] Last deploy ID saqlaşda xatolik:', err);
      }
      return true;
    }

    return false;
  } catch (err) {
    console.error('[DEPLOY RESET] Deploy holatini tekşirişda xatolik:', err);
    return false;
  }
}

if (require.main === module) {
  const isBuildHook = process.argv.includes('--build');
  wipeAllData();
  if (isBuildHook) {
    const deployId = writeBuildDeployId();
    if (deployId) {
      console.log(`[DEPLOY RESET] Build deploy belgisi saqlandi: ${deployId}`);
    }
  }
}

module.exports = {
  wipeAllData,
  writeBuildDeployId,
  ensureDeployReset,
  getDeployIdentifier,
  DATA_DIR,
  LAST_DEPLOY_FILE
};
