// Собирает английские строки из веб-интерфейса Freebuff (https://freebuff.com).
//
// Зачем: основной интерфейс приложения — это сайт, который грузится по сети.
// Его строк нет в локальных файлах установки, поэтому словарь приходится
// пополнять отсюда.
//
// Запуск:  node tools/fetch-site-strings.cjs [выходной файл]
// Результат: строки вида `<частота>\t<фраза>`, отсортированные по длине.
// Дальше берите из них только похожие на текст интерфейса (кнопки, метки,
// подсказки) — в списке много технического шума.

const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');

// Разные экраны грузят разные чанки, поэтому обходим несколько маршрутов.
const ROUTES = ['/', '/settings', '/pricing', '/account'];
const ORIGIN = 'https://freebuff.com';
const OUT = path.resolve(process.argv[2] || path.join(__dirname, '..', '.work', 'site-strings.txt'));

function get(url) {
  return new Promise((resolve, reject) => {
    https
      .get(url, { headers: { 'user-agent': 'Mozilla/5.0' } }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          return get(new URL(res.headers.location, url).toString()).then(resolve, reject);
        }
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => resolve(data));
      })
      .on('error', reject);
  });
}

const CODE = /[={};<>]|&&|\|\||=>|\$\{|\.\.\.|\bfunction\b|\breturn\b|\bconst\b|\blet\b|\bvar\b|\btypeof\b|\bnew\b|\bvoid 0\b|\bnull\b|\brequire\(/;

function looksLikeUiText(text) {
  if (text.length < 3 || text.length > 120) return false;
  if (!/[A-Za-z]{2}/.test(text) || !/\s/.test(text)) return false;
  if (/[\u0000-\u001f]/.test(text)) return false;
  if (CODE.test(text)) return false;
  if (!/[A-Z]/.test(text) && /^[a-z0-9_\-./:@+%&=(),;'’ ]+$/.test(text)) return false;
  if (/\.(js|css|html|ts|tsx|json|png|svg|woff2?|wasm|exe|avif|webp|jpg)\b/.test(text)) return false;
  if (/^(https?:|\/|\.\/|data:)/.test(text)) return false;
  if (/^[a-z]+(-[a-z]+)+$/.test(text)) return false;
  if (/[(){}\[\]]/.test(text)) return false;
  return true;
}

(async () => {
  const refs = new Set();
  for (const route of ROUTES) {
    const url = new URL(route, ORIGIN).toString();
    try {
      console.log('Читаю ' + url);
      const html = await get(url);
      for (const m of html.matchAll(/(?:src|href)="([^"]+\.(?:js|mjs))"/g)) {
        refs.add(new URL(m[1], ORIGIN).toString());
      }
    } catch (error) {
      console.log('  пропуск ' + route + ': ' + error.message);
    }
  }
  console.log('скриптов: ' + refs.size);

  let all = '';
  for (const url of refs) {
    try {
      all += '\n' + (await get(url));
    } catch (error) {
      console.log('  пропуск ' + url + ': ' + error.message);
    }
  }

  const re = /(?:"((?:[^"\\\n]|\\.){2,160})"|'((?:[^'\\\n]|\\.){2,160})'|`((?:[^`\\$]){2,160})`)/g;
  const counts = new Map();
  let m;
  while ((m = re.exec(all))) {
    const text = (m[1] ?? m[2] ?? m[3] ?? '').replace(/\\n/g, ' ').replace(/\s+/g, ' ').trim();
    if (!looksLikeUiText(text)) continue;
    counts.set(text, (counts.get(text) || 0) + 1);
  }

  const rows = [...counts.entries()].sort((a, b) => a[0].length - b[0].length);
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, rows.map(([text, count]) => count + '\t' + text).join('\n'), 'utf8');
  console.log('строк: ' + rows.length + ' → ' + OUT);
})();
