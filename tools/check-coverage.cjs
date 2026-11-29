// Проверка покрытия словаря по строкам, собранным из живого окна.
//
// Запуск:
//   $env:FREEBUFF_RU_DUMP = "$PWD\.work\dump.txt"   # из корня репозитория
//   Start-Process ...\Freebuff.exe        # пройтись по экранам, закрыть
//   node tools/check-coverage.cjs [файл-дампа ...]
//
// Скрипт берёт ту же функцию translate(), что и внедрённый переводчик
// (payload/ui-i18n.cjs), и печатает строки, которые остались бы английскими.
// Результат также пишется в .work/missing.txt.
//
// Важно: дамп содержит только НЕпереведённые строки, поэтому почти всё в нём —
// кандидаты. Часть из них — законный английский: имена моделей и тарифов,
// пресеты тем, названия проектов, email, пути.

const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const PAYLOAD = path.join(ROOT, 'payload', 'ui-i18n.cjs')
const DICT_FILE = path.join(ROOT, 'translations.json')
const OUT = path.join(ROOT, '.work', 'missing.txt')

// --- Достаём translate() из переводчика, чтобы не дублировать правила ------
function sliceFunction(src, header) {
  const start = src.indexOf(header)
  if (start < 0) throw new Error('не найдено: ' + header)
  let depth = 0
  let end = -1
  for (let p = src.indexOf('{', start); p < src.length; p++) {
    if (src[p] === '{') depth++
    else if (src[p] === '}') {
      depth--
      if (depth === 0) { end = p + 1; break }
    }
  }
  if (end < 0) throw new Error('не закрыта фигурная скобка: ' + header)
  return src.slice(start, end)
}

function loadTranslator() {
  const src = fs.readFileSync(PAYLOAD, 'utf8')
  const fn = sliceFunction(src, 'function translate(text) {')
  const months = /const MONTHS = \{[\s\S]*?\n {2}\}/.exec(src)
  if (!months) throw new Error('в payload/ui-i18n.cjs нет const MONTHS')

  const raw = JSON.parse(fs.readFileSync(DICT_FILE, 'utf8'))
  const dict = raw.translations || raw
  const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k)
  function plural(n, one, few, many) {
    const n10 = n % 10
    const n100 = n % 100
    if (n10 === 1 && n100 !== 11) return one
    if (n10 >= 2 && n10 <= 4 && (n100 < 10 || n100 >= 20)) return few
    return many
  }
  const translate = new Function(
    'DICT', 'hasOwn', 'plural',
    months[0] + '\n' + fn + '\nreturn translate',
  )(dict, hasOwn, plural)
  return { translate, dict }
}

// Код, пути, CSS, JSON — это не текст интерфейса.
const NOISE = new RegExp(
  [
    '[{}<>=|`\\\\]',
    ';\\s*$',
    '\\b(function|return|const|import|require)\\b',
    '^https?:',
    '\\.(js|mjs|cjs|css|json|png|svg|ts|tsx|md|zip)\\b',
    '/api/',
    '\\bpx\\b',
    '::',
    'data-[a-z]+',
    'aria-',
    '^[@#$%^&*]',
    '^[a-z0-9-]+/[a-z0-9-]+$',
  ].join('|'),
)

function main() {
  const files = process.argv.slice(2)
  const dumpFiles = files.length
    ? files.map((f) => path.resolve(f))
    : [path.join(ROOT, '.work', 'dump.txt')]

  const { translate, dict } = loadTranslator()

  let total = 0
  const missing = new Map()
  for (const file of dumpFiles) {
    if (!fs.existsSync(file)) {
      console.log('пропуск (нет файла): ' + file)
      continue
    }
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/)
    total += lines.length
    for (const line of lines) {
      const t = line.replace(/\s+/g, ' ').trim()
      if (!t || t.length < 2 || t.length > 200) continue
      if (translate(t) !== null) continue
      if (NOISE.test(t)) continue
      missing.set(t, (missing.get(t) || 0) + 1)
    }
  }

  const list = [...missing.keys()].sort((a, b) => a.length - b.length || a.localeCompare(b))
  fs.mkdirSync(path.dirname(OUT), { recursive: true })
  fs.writeFileSync(OUT, list.join('\n') + '\n', 'utf8')

  console.log('словарь: ' + Object.keys(dict).length + ' фраз')
  console.log('строк в дампе: ' + total)
  console.log('без перевода: ' + list.length + ' → ' + OUT)
  for (const line of list) console.log('  ' + JSON.stringify(line))
}

main()
