#!/usr/bin/env node
// =============================================================================
// Freebuff Desktop — скрипт локализации (EN -> RU)
// -----------------------------------------------------------------------------
// Переводит интерфейс приложения Freebuff (Electron) на русский язык.
// Правки:
//   1) Web-UI: <install>\resources\orchestrator\ui\**  (assets/*.js, *.css, html)
//   2) app.asar: распаковывается, патчатся текстовые файлы (electron/, src/),
//      и упаковывается обратно.
// Скрипт безопасен для повторного запуска (идемпотентен): перевод меняет
// английские строки на русские, поэтому второй проход не находит, что менять.
// После обновления приложения просто запустите скрипт снова.
//
// Использование:
//   node localize.mjs                     — автоопределение установки, перевод
//   node localize.mjs --path "<папка установки>"  — указать папку установки
//   node localize.mjs --dry-run           — только показать, что изменится
//   node localize.mjs --scan              — вывести непереведённые строки
//   node localize.mjs --restore           — восстановить оригиналы
//   node localize.mjs --no-asar           — не трогать app.asar
// =============================================================================

import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);

// fileURLToPath (а не URL.pathname) — иначе пробелы и кириллица в пути
// остаются percent-кодированными и скрипт не находит свои файлы.
const PROJECT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ORIGINALS_DIR = path.join(PROJECT_DIR, '.originals');
const REPORT_PATH = path.join(PROJECT_DIR, 'last-report.json');
const SCAN_OUT = path.join(PROJECT_DIR, 'untranslated.txt');

const UI_REL = ['resources', 'orchestrator', 'ui'];
const ASAR_REL = ['resources', 'app.asar'];
const TARGET_EXT = new Set(['.js', '.mjs', '.cjs', '.html', '.css']);

// Файлы, которые скрипт сам добавляет в app.asar: их нельзя прогонять через
// замену фраз (иначе пострадают ключи словаря).
const INJECTED_FILES = new Set(['ui-i18n.cjs', 'ui-i18n-dict.json']);
const PAYLOAD_MODULE = path.join(PROJECT_DIR, 'payload', 'ui-i18n.cjs');
const I18N_MARK = '[ru-i18n]';

// Фразы, которые переводим только в DOM. В коде они входят в состав английских
// предложений, и подстановка делает текст неграмотным:
// «Reopen Freebuff для компьютера and sign in again», «Freebuff для компьютера's
// runtime…». В интерфейсе же это отдельная подпись.
const DOM_ONLY = new Set([
  'Freebuff Desktop',
  'Buffy by Freebuff',
  // Эти фразы встречаются и в локальных подсказках/комментариях компаньона,
  // где замена по подстроке даёт смесь языков: «You just unlocked …! Попробовать в деле».
  'Your companion',
  'Try him out',
  'Let’s rock',
  // Подписи инструментов хуков есть и в локальном окне согласия, где они
  // склеиваются в английские предложения («Tool: …»).
  'Any tool',
  'Terminal commands',
  'File changes',
  'File edits',
  'File writes',
  'File reads',
  // Эти фразы входят в локальный список допустимых сообщений хуков —
  // их нельзя менять в файлах, иначе проверка сообщений перестанет совпадать.
  'A hook needs a command',
  'Enter a tool name',
  // Тур «Freebuff Wrapped» живёт только на freebuff.com; подписи карточек
  // не должны подставляться в локальные файлы (в коде они входят в
  // английские предложения и комментарии).
  'Look back at',
  'Your year in Freebuff',
  'Only you can see this',
  'This year you were',
  'The night owl',
  'You work best at night',
  'The early bird',
  'You start before everyone else',
  'The explorer',
  'You love trying new tools',
  'The weekend warrior',
  'You build on weekends',
  'The marathoner',
  'You show up day after day',
  'The sprinter',
  'You go all in on big days',
  'of all builders',
  'Saved on AI',
  'Tokens used',
  'Saved a month',
  'Project made',
  'Projects made',
  'Project you made',
  'Projects you made',
  'Messages sent',
  'Lines changed',
  'Biggest day',
  'Of all users',
  'Busiest month',
  'Most people',
  'Used less',
  'Used more',
  'Nights up past midnight',
  'Earliest start',
  'Your favorite project',
  'hour on one project',
  'hours on one project',
  'days of building',
  'Freebuff saved you',
  'dollar this year',
  'dollars this year',
  'You used Freebuff on',
  'days this year',
  'You build the most at',
  'in the morning',
  'in the afternoon',
  'in the evening',
  'at night',
  'You used Freebuff more than',
  'percent of people',
  'You built with',
  'tools this year',
  'You spent',
  'Drawing your picture…',
  'The picture could not be drawn.',
  'Copy picture',
  'Picture copied.',
  'Copy is not available here.',
]);

// ---------------------------------------------------------------------------
// Аргументы командной строки
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const opts = { path: null, dryRun: false, scan: false, restore: false, asar: true, dict: null, force: false, requireClosed: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--path' || a === '--dir') opts.path = argv[++i];
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--scan') opts.scan = true;
    else if (a === '--restore') opts.restore = true;
    else if (a === '--no-asar') opts.asar = false;
    else if (a === '--force') opts.force = true;
    else if (a === '--require-closed') opts.requireClosed = true;
    else if (a === '--dict') opts.dict = argv[++i];
    else if (a.startsWith('-')) { console.error('Неизвестная опция: ' + a); process.exit(2); }
  }
  return opts;
}

// ---------------------------------------------------------------------------
// Автоопределение установки
// ---------------------------------------------------------------------------
function detectInstall() {
  const candidates = [];
  if (process.env.LOCALAPPDATA) {
    candidates.push(path.join(process.env.LOCALAPPDATA, 'Programs', '@codebufffreebuff-desktop'));
  }
  if (process.env.USERPROFILE) {
    candidates.push(path.join(process.env.USERPROFILE, 'AppData', 'Local', 'Programs', '@codebufffreebuff-desktop'));
  }
  candidates.push(path.join(os.homedir(), 'AppData', 'Local', 'Programs', '@codebufffreebuff-desktop'));
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, ...UI_REL)) && fs.existsSync(path.join(c, ...ASAR_REL))) return c;
  }
  return null;
}

function resolveInstall(opts) {
  if (opts.path) {
    const p = path.resolve(opts.path);
    if (!fs.existsSync(path.join(p, 'resources'))) {
      console.error('Ошибка: папка не похожа на установку Freebuff: ' + p);
      process.exit(2);
    }
    return p;
  }
  const d = detectInstall();
  if (!d) {
    console.error('Ошибка: не удалось найти установку Freebuff автоматически.');
    console.error('Укажите путь через --path (например: node localize.mjs --path "C:\\Users\\<User>\\AppData\\Local\\Programs\\@codebufffreebuff-desktop")');
    process.exit(2);
  }
  return d;
}

// ---------------------------------------------------------------------------
// Проверка, запущено ли приложение
// ---------------------------------------------------------------------------
function isRunning() {
  try {
    const r = spawnSync('tasklist', ['/FI', 'IMAGENAME eq Freebuff.exe', '/NH'], { encoding: 'utf8', windowsHide: true });
    return r.stdout && /Freebuff\.exe/i.test(r.stdout);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Словарь
// ---------------------------------------------------------------------------
function loadTranslations(opts) {
  return loadDictionary(opts).entries;
}

function loadDictionary(opts) {
  const dictFile = path.resolve(opts.dict || path.join(PROJECT_DIR, 'translations.json'));
  if (!fs.existsSync(dictFile)) {
    console.error('Ошибка: словарь не найден: ' + dictFile);
    process.exit(2);
  }
  const raw = JSON.parse(fs.readFileSync(dictFile, 'utf8'));
  const map = raw.translations || raw;
  const entries = Object.entries(map).map(([from, to]) => ({ from, to }));
  // Сначала длинные фразы, чтобы «Sign in to Freebuff» не разбивалось на «Sign in».
  return { entries: entries.sort((a, b) => b.from.length - a.from.length), map };
}

// ---------------------------------------------------------------------------
// Замена фраз в тексте.
// Нормализуем апострофы (’ -> ') для поиска (1:1 по символам), поэтому
// индексы совпадают с исходным текстом. Требуем границы слова: фраза не
// должна быть частью длинного идентификатора.
// ---------------------------------------------------------------------------
const normApos = (s) => s.replace(/[\u2018\u2019]/g, "'");
const isWordChar = (ch) => ch !== undefined && /[A-Za-z0-9_]/.test(ch);

function applyEntries(text, entries) {
  // Однопроходный матчер. Лёгкая англ. фраза заменяется на перевод по точному
  // совпадению (апострофы ’/') считаются эквивалентными) и с проверкой границ
  // слова, чтобы не задевать идентификаторы кода.
  const escChar = (ch) => (ch === "'" || ch === '\u2019' ? "['’]" : ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(entries.map((e) => e.from.split('').map(escChar).join('')).join('|'), 'g');
  const counts = new Map();
  let replacements = 0;
  const out = text.replace(re, (m, ...args) => {
    const offset = args[args.length - 2];
    const src = args[args.length - 1];
    if (isWordChar(src[offset - 1]) || isWordChar(src[offset + m.length])) return m;
    const nf = normApos(m);
    const entry = entries.find((e) => normApos(e.from) === nf);
    if (!entry) return m;
    replacements++;
    counts.set(entry.from, (counts.get(entry.from) || 0) + 1);
    return entry.to;
  });
  const byEntry = [...counts.entries()].map(([from, count]) => ({ from, count })).sort((a, b) => b.count - a.count);
  return { text: out, report: { replacements, byEntry } };
}

// ---------------------------------------------------------------------------
// Резервное копирование и восстановление
// ---------------------------------------------------------------------------
function backupOriginal(relPath, sourcePath) {
  const dest = path.join(ORIGINALS_DIR, relPath);
  if (!fs.existsSync(dest)) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(sourcePath, dest);
  }
}

function readAsarVersion(asar, file) {
  try {
    const pkg = JSON.parse(asar.extractFile(file, 'package.json').toString('utf8'));
    return pkg.version || null;
  } catch {
    return null;
  }
}

// Ссылки на собранные ассеты с хэшем (`/assets/index-XXXX.js`). Если бэкап
// HTML ссылается на файлы, которых в текущей установке уже нет, восстановление
// сломает загрузку интерфейса — такой бэкап от другой версии приложения.
function missingHtmlAssets(html, install, relHtml) {
  const root = path.dirname(path.join(install, relHtml));
  const refs = [...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map((m) => m[1]);
  return refs.filter((ref) => {
    if (/^(?:[a-z]+:|\/\/)/i.test(ref)) return false; // внешние URL
    return !fs.existsSync(path.join(root, ref.replace(/^[\\/]+/, '')));
  });
}

function restoreOriginals(install, { force = false } = {}) {
  if (!fs.existsSync(ORIGINALS_DIR)) {
    console.log('Резервных копий нет — восстанавливать нечего.');
    return;
  }
  let skipped = 0;
  // app.asar хранится отдельным плоским бэкапом. Бэкап создаётся один раз,
  // поэтому после обновления приложения он остаётся от старой версии.
  const asarBkp = path.join(ORIGINALS_DIR, 'app.asar.original');
  if (fs.existsSync(asarBkp)) {
    const dst = path.join(install, ...ASAR_REL);
    let bkpVersion = null;
    let curVersion = null;
    const asar = loadAsarIfPresent();
    if (asar) {
      bkpVersion = readAsarVersion(asar, asarBkp);
      if (fs.existsSync(dst)) curVersion = readAsarVersion(asar, dst);
    } else {
      console.warn('Не удалось проверить версию app.asar (@electron/asar не установлен).');
    }
    if (!asar && !force) {
      console.warn('Пропускаю app.asar: нельзя убедиться, что бэкап от текущей версии. Принудительно: --restore --force');
      skipped++;
    } else if (bkpVersion && curVersion && bkpVersion !== curVersion && !force) {
      console.warn('Пропускаю app.asar: бэкап от версии ' + bkpVersion + ', установлена ' + curVersion + '.');
      console.warn('Восстановление откатило бы приложение. Принудительно: --restore --force');
      skipped++;
    } else {
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(asarBkp, dst);
      console.log('Восстановлен app.asar' + (bkpVersion ? ' (версия ' + bkpVersion + ')' : ''));
    }
  }
  // Остальные файлы восстановить по относительным путям.
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.name === 'app.asar.original') continue;
      if (e.isDirectory()) {
        walk(full);
        continue;
      }
      const rel = path.relative(ORIGINALS_DIR, full);
      if (!force && !fs.existsSync(path.join(install, rel))) {
        console.warn('Пропускаю устаревший бэкап (нет в установке): ' + rel);
        skipped++;
        continue;
      }
      if (!force && path.extname(full).toLowerCase() === '.html') {
        const missing = missingHtmlAssets(fs.readFileSync(full, 'utf8'), install, rel);
        if (missing.length) {
          console.warn('Пропускаю ' + rel + ': ссылается на отсутствующие файлы (' + missing.join(', ') + ').');
          skipped++;
          continue;
        }
      }
      fs.copyFileSync(full, path.join(install, rel));
    }
  };
  walk(ORIGINALS_DIR);
  console.log('Восстановлены оригинальные файлы из .originals.' + (skipped ? ' Пропущено устаревших: ' + skipped + '.' : ''));
}

// ---------------------------------------------------------------------------
// Обход файлов
// ---------------------------------------------------------------------------
function walkFiles(root, acc = []) {
  for (const e of fs.readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, e.name);
    if (e.isDirectory()) walkFiles(full, acc);
    else if (TARGET_EXT.has(path.extname(e.name).toLowerCase())) acc.push(full);
  }
  return acc;
}

// ---------------------------------------------------------------------------
// Патч одного файла
// ---------------------------------------------------------------------------
function patchFile(file, entries, { dryRun, install, scanOnly, backup = true }) {
  const rel = path.relative(install, file);
  const original = fs.readFileSync(file, 'utf8');
  const { text, report } = applyEntries(original, entries);
  const changed = text !== original;
  if (scanOnly) return { file: rel, changed, report };
  if (changed) {
    if (!dryRun) {
      if (backup) backupOriginal(rel, file);
      fs.writeFileSync(file, text, 'utf8');
    }
  }
  return { file: rel, changed, report };
}

// ---------------------------------------------------------------------------
// Работа с app.asar через @electron/asar (программный API).
// При первом запуске инструмент устанавливается в .toolchain/.
// ---------------------------------------------------------------------------
function runInShell(cmdline, opts = {}) {
  const comspec = process.env.ComSpec || (process.platform === 'win32' ? 'C:\\Windows\\System32\\cmd.exe' : '/bin/sh');
  const args = process.platform === 'win32' ? ['/d', '/s', '/c', cmdline] : ['-c', cmdline];
  return spawnSync(comspec, args, { ...opts, encoding: 'utf8', windowsHide: true });
}

// Загружает @electron/asar, если он уже установлен, без обращения к сети.
function loadAsarIfPresent() {
  const tc = path.join(PROJECT_DIR, '.toolchain');
  if (!fs.existsSync(path.join(tc, 'node_modules', '@electron', 'asar', 'package.json'))) return null;
  try {
    return createRequire(path.join(tc, 'package.json'))('@electron/asar');
  } catch {
    return null;
  }
}

function getAsar() {
  const tc = path.join(PROJECT_DIR, '.toolchain');
  fs.mkdirSync(tc, { recursive: true });
  const asarPkg = path.join(tc, 'node_modules', '@electron', 'asar', 'package.json');
  if (!fs.existsSync(asarPkg)) {
    const pkg = path.join(tc, 'package.json');
    if (!fs.existsSync(pkg)) {
      fs.writeFileSync(pkg, JSON.stringify({ name: 'fb-toolchain', private: true }, null, 2));
    }
    console.log('  Устанавливаю @electron/asar (первый запуск) …');
    const r = runInShell('npm install --no-save --no-audit --no-fund @electron/asar', { cwd: tc, timeout: 300000 });
    if (r.status !== 0) {
      console.error('  Не удалось установить @electron/asar:', r.stderr || r.stdout);
      process.exit(2);
    }
  }
  const cRequire = createRequire(path.join(tc, 'package.json'));
  return cRequire('@electron/asar');
}

// ---------------------------------------------------------------------------
// Встраивание переводчика DOM в app.asar.
// Основной интерфейс Freebuff — веб-приложение, загружаемое по сети, поэтому
// локальная замена строк его не затрагивает. Модуль ui-i18n.cjs внедряет в
// каждый рендерер скрипт, переводящий текст и атрибуты по словарю.
// ---------------------------------------------------------------------------
function installTranslator(root, map, { dryRun }) {
  const result = { changed: false, note: '' };
  if (!fs.existsSync(PAYLOAD_MODULE)) {
    result.note = 'модуль не найден: ' + PAYLOAD_MODULE;
    return result;
  }
  if (!map || Object.keys(map).length === 0) {
    result.note = 'пустой словарь';
    return result;
  }

  const electronDir = path.join(root, 'electron');
  if (!fs.existsSync(electronDir)) {
    result.note = 'нет каталога electron в app.asar';
    return result;
  }

  const modulePath = path.join(electronDir, 'ui-i18n.cjs');
  const dictPath = path.join(electronDir, 'ui-i18n-dict.json');
  const mainPath = path.join(electronDir, 'main.cjs');

  let main = fs.readFileSync(mainPath, 'utf8');
  const alreadyHooked = main.includes(I18N_MARK);

  if (!dryRun) {
    fs.copyFileSync(PAYLOAD_MODULE, modulePath);
    fs.writeFileSync(dictPath, JSON.stringify({ translations: map }, null, 2), 'utf8');
    if (!alreadyHooked) {
      const anchor = "const { loadAppURL } = require('./app-load.cjs')";
      if (main.includes(anchor)) {
        const insertion =
          anchor +
          "\n// " + I18N_MARK + " Переводчик интерфейса (встраивается скриптом локализации).\n" +
          "try { require('./ui-i18n.cjs').install(app) } catch (error) { console.warn('[ru-i18n] disabled:', error && error.message) }";
        main = main.replace(anchor, insertion);
        fs.writeFileSync(mainPath, main, 'utf8');
        result.changed = true;
        result.note = 'добавлен в main.cjs, фраз: ' + Object.keys(map).length;
      } else {
        result.note = 'не найден якорь в main.cjs — модуль добавлен без подключения';
      }
    } else {
      result.changed = true; // словарь обновлён
      result.note = 'словарь обновлён, фраз: ' + Object.keys(map).length;
    }
  } else {
    result.changed = true;
    result.note = alreadyHooked ? 'словарь будет обновлён' : 'будет добавлен в main.cjs';
  }

  return result;
}

async function patchAsar(install, entries, opts) {
  const { dryRun, force } = opts;
  const asarPath = path.join(install, ...ASAR_REL);
  if (!fs.existsSync(asarPath)) {
    console.log('  app.asar не найден — пропускаю.');
    return;
  }
  const asar = getAsar();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-l10n-'));
  try {
    console.log('  распаковываю app.asar …');
    asar.extractAll(asarPath, tmp);

    const targets = walkFiles(tmp).filter((f) => {
      const rel = path.relative(tmp, f).split(path.sep)[0];
      if (INJECTED_FILES.has(path.basename(f))) return false;
      return rel === 'electron' || rel === 'src' || path.dirname(rel) === '.' ||
        rel === 'orchestrator' || rel === 'ui';
    });

    let total = 0;
    const fileReport = [];
    for (const f of targets) {
      const rel = path.relative(tmp, f);
      const r = patchFile(f, entries, { dryRun, install: tmp, scanOnly: false, backup: false });
      if (r.changed) {
        fileReport.push({ file: rel, count: r.report.replacements });
        total += r.report.replacements;
      }
    }
    console.log('  в app.asar изменено файлов: ' + fileReport.length + ', замен: ' + total);

    // Встраиваем переводчик DOM: он переводит и удалённый интерфейс.
    const injected = installTranslator(tmp, opts.map, { dryRun });
    if (injected.changed) console.log('  переводчик интерфейса (DOM): ' + injected.note);

    if (!dryRun && (fileReport.length || injected.changed)) {
      if (!force) {
        const bkp = path.join(ORIGINALS_DIR, 'app.asar.original');
        if (!fs.existsSync(bkp)) {
          fs.mkdirSync(path.dirname(bkp), { recursive: true });
          fs.copyFileSync(asarPath, bkp);
        }
      }
      console.log('  упаковываю app.asar …');
      await asar.createPackage(tmp, asarPath);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// Режим сканирования: ищем непереведённые строки
// ---------------------------------------------------------------------------
function scan(install, entries) {
  const known = new Set(entries.map((e) => normApos(e.from)));
  const uiDir = path.join(install, ...UI_REL);
  const files = uiDir && fs.existsSync(uiDir) ? walkFiles(uiDir) : [];
  const collect = new Map(); // строка -> массив файлов
  for (const f of files) {
    const s = normApos(fs.readFileSync(f, 'utf8'));
    const re = /"([^"]{3,220})"/g;
    let m;
    while ((m = re.exec(s))) {
      const t = m[1];
      const n = normApos(t);
      if (!/[A-Za-z]{2}/.test(n)) continue;
      if (/[а-яА-ЯЁё]/.test(n)) continue; // уже переведено
      if (!/\s/.test(n)) continue;
      if (/[\u0000-\u001f\\]/.test(n)) continue;
      if (known.has(n)) continue;
      // UI-фразы короткие; длинные «строки» — это обычно фрагменты кода.
      if (n.length > 160) continue;
      if (/^[a-z0-9_\-./: @+%+=()\[\]{}|,;'’]+$/.test(n)) continue;
      // Отсев внутренних сообщений библиотек (React/Zod) и имён моделей.
      if (/zod|React|minified|frame|element|schema|prop|return|assert|Expected|receive|reconciler|suspense|event|listener|callback|invariant/.test(n)) continue;
      if (!collect.has(n)) collect.set(n, []);
      const arr = collect.get(n);
      if (arr.length < 3) arr.push(path.relative(install, f));
    }
  }
  const lines = [...collect.entries()].sort((a, b) => b[0].length - a[0].length);
  let out = '# Непереведённые строки (добавьте их в translations.json).\n';
  out += '# Формат:  "EN": "RU",\n\n';
  for (const [str, filesArr] of lines) {
    out += JSON.stringify(str) + ': "",   // ' + filesArr.join(', ') + '\n';
  }
  fs.writeFileSync(SCAN_OUT, out, 'utf8');
  console.log('Найдено непереведённых строк: ' + lines.length);
  console.log('Список сохранён: ' + SCAN_OUT);
  console.log('Скопируйте нужные строки в translations.json и заполните переводы.');
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (opts.restore) {
    const install = resolveInstall(opts);
    restoreOriginals(install, { force: opts.force });
    return;
  }

  if (opts.scan) {
    const install = resolveInstall(opts);
    const entries = loadTranslations(opts);
    scan(install, entries);
    return;
  }

  const install = resolveInstall(opts);
  const { entries, map } = loadDictionary(opts);
  // В файлы подставляем только многословные фразы: одиночные слова («Code»,
  // «Chat», «Local») встречаются в коде как идентификаторы и ломают его.
  // Одиночные слова остаются в словаре для переводчика DOM.
  const fileEntries = entries.filter((e) => /\s/.test(e.from) && !DOM_ONLY.has(e.from));

  console.log('Freebuff локализация');
  console.log('Установка: ' + install);
  console.log('Словарь: ' + entries.length + ' фраз (в файлы: ' + fileEntries.length + ')');
  console.log('Режим: ' + (opts.dryRun ? 'DRY-RUN (без записи)' : 'запись'));

  if (!opts.dryRun && isRunning() && !opts.force) {
    console.warn('Внимание: процесс Freebuff.exe запущен. Файлы могут быть заняты.');
    console.warn('Закройте приложение, затем запустите снова (или используйте --force).');
    if (opts.requireClosed) process.exit(3);
  }

  // 1) Web-UI
  const uiDir = path.join(install, ...UI_REL);
  const uiFiles = fs.existsSync(uiDir) ? walkFiles(uiDir) : [];
  console.log('\n[1] Web-UI: ' + uiFiles.length + ' текстовых файлов');

  const summary = { ui: [], asar: [] };
  let uiChanged = 0;
  let uiRepl = 0;
  for (const f of uiFiles) {
    const r = patchFile(f, fileEntries, { dryRun: opts.dryRun, install, scanOnly: false });
    if (r.changed) {
      summary.ui.push({ file: path.relative(install, f), count: r.report.replacements });
      uiChanged++;
      uiRepl += r.report.replacements;
    }
  }
  console.log('  изменено: ' + uiChanged + ', замен: ' + uiRepl);

  // 2) app.asar
  if (opts.asar) {
    console.log('\n[2] app.asar');
    await patchAsar(install, fileEntries, { dryRun: opts.dryRun, force: opts.force, map });
  } else {
    console.log('\n[2] app.asar пропущен (--no-asar)');
  }

  if (!opts.dryRun) {
    fs.writeFileSync(REPORT_PATH, JSON.stringify({ ts: new Date().toISOString(), install, summary, dictEntries: entries.length }, null, 2));
    console.log('\nОтчёт: ' + REPORT_PATH);
    if (opts.asar) {
      console.log('Готово. После обновления приложения запустите скрипт снова.');
    }
  } else {
    console.log('\nDRY-RUN: изменения не записаны.');
  }
}

main().catch((e) => {
  console.error('Ошибка:', e);
  process.exit(1);
});
