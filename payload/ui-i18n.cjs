'use strict'

// Перевод интерфейса на уровне DOM.
//
// Основной интерфейс Freebuff — это веб-приложение, которое приложение
// загружает по сети, поэтому правка локальных файлов его не затрагивает.
// Этот модуль внедряет в каждый рендерер скрипт-переводчик: он заменяет
// текстовые узлы и атрибуты (placeholder, title, aria-label, alt) по словарю
// и следит за изменениями через MutationObserver.
//
// Устанавливается из `main.cjs` до создания окон.
//
// Отладка: если задана переменная окружения FREEBUFF_RU_DUMP (путь к файлу),
// переводчик дополнительно собирает все английские тексты без перевода и
// пишет их в этот файл. Так словарь пополняется по реальному интерфейсу:
//
//   $env:FREEBUFF_RU_DUMP = "$PWD\.work\unknown.txt"   # из корня репозитория
//   Start-Process ...\Freebuff.exe
//   # пройтись по экранам приложения, затем закрыть его
//
// Собранные строки — кандидаты для translations.json (одиночные слова тоже,
// они попадают только в DOM-словарь).
const fs = require('node:fs')
const path = require('node:path')

const DICT_FILE = path.join(__dirname, 'ui-i18n-dict.json')

function loadDictionary() {
  try {
    const raw = JSON.parse(fs.readFileSync(DICT_FILE, 'utf8'))
    const dict = raw && raw.translations ? raw.translations : raw
    return dict && typeof dict === 'object' ? dict : {}
  } catch {
    return {}
  }
}

// Исполняется внутри страницы. Должна быть самодостаточной.
function injectTranslator(DICT, OPTS) {
  if (window.__freebuffRuI18n) return
  window.__freebuffRuI18n = true

  const DUMP = !!(OPTS && OPTS.dump)

  const SKIP_TAGS = {
    SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEXTAREA: 1, CODE: 1, PRE: 1,
    KBD: 1, SAMP: 1, VAR: 1, IFRAME: 1, CANVAS: 1,
  }
  const ATTRS = ['placeholder', 'title', 'aria-label', 'alt', 'data-placeholder', 'label']

  const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k)

  function plural(n, one, few, many) {
    const n10 = n % 10
    const n100 = n % 100
    if (n10 === 1 && n100 !== 11) return one
    if (n10 >= 2 && n10 <= 4 && (n100 < 10 || n100 >= 20)) return few
    return many
  }

  // Английские сокращения месяцев: даты рисует Intl с локалью приложения,
  // поэтому подписи календаря приходят как «Nov 16, 2026: …».
  const MONTHS = {
    Jan: 'янв', Feb: 'фев', Mar: 'мар', Apr: 'апр', May: 'мая', Jun: 'июн',
    Jul: 'июл', Aug: 'авг', Sep: 'сен', Oct: 'окт', Nov: 'ноя', Dec: 'дек',
  }

  function translate(text) {
    if (!text) return null
    const t = text.replace(/\s+/g, ' ').trim()
    if (!t || t.length < 2 || t.length > 600) return null
    if (hasOwn(DICT, t)) return DICT[t]
    // В приложении встречаются типографские апострофы: «Don’t show again».
    const ta = t.replace(/[’‘]/g, "'")
    if (ta !== t && hasOwn(DICT, ta)) return DICT[ta]
    let m
    // Подсказка к часам: «5:00 left of today's 5:00. Daily hours refill …»
    if ((m = /^(\d+:\d+) left of today['’]s (\d+:\d+)\. Daily hours refill each day and don['’]t carry over\. Balances now read in hours instead of Freebucks: 1 hour = 5 Freebucks, an hour on (.+)\. Nothing was taken from your balance, and a (\d+)x model uses (\d+) hours? per session hour\.$/.exec(t))) {
      return 'Осталось ' + m[1] + ' из ' + m[2] + ' на сегодня. Часы обновляются каждый день и не переносятся. ' +
        'Баланс теперь в часах вместо Freebucks: 1 час = 5 Freebucks, час на ' + m[3] + '. ' +
        'С баланса ничего не списано, а модель с множителем ' + m[4] + '× тратит ' + m[5] + ' ' +
        plural(+m[5], 'час', 'часа', 'часов') + ' за час сессии.'
    }
    if ((m = /^(\d+)[-‑–]day streak$/.exec(t))) {
      return m[1] + ' ' + plural(+m[1], 'день', 'дня', 'дней') + ' подряд'
    }
    // Карточка награды: «30 Day streak» (заглавная «Day», число — отдельный узел).
    if ((m = /^(\d+) [Dd]ay streak$/.exec(t))) {
      return m[1] + ' ' + plural(+m[1], 'день', 'дня', 'дней') + ' подряд'
    }
    // Alt картинки-обложки шаринга серии: «14 days in a row on Freebuff».
    if ((m = /^(\d+) days? in a row on Freebuff$/.exec(t))) {
      return m[1] + ' ' + plural(+m[1], 'день', 'дня', 'дней') + ' подряд в Freebuff'
    }
    // Задание серии: «30 days in a row» (число приходит отдельным узлом).
    if ((m = /^(\d+) days in a row$/.exec(t))) {
      return m[1] + ' ' + plural(+m[1], 'день', 'дня', 'дней') + ' подряд'
    }
    // Прогресс до награды: «963 XP to go».
    if ((m = /^([\d,.]+) XP to go$/.exec(t))) {
      return 'осталось ' + m[1] + ' XP'
    }
    // Кнопка получения награды: «Earn 100 XP».
    if ((m = /^Earn ([\d,.]+) XP$/.exec(t))) {
      return 'Получить ' + m[1] + ' XP'
    }
    // Мокап карточки Product Hunt: «▲ Upvote (24)».
    if ((m = /^▲ Upvote \(([\d,.]+)\)$/.exec(t))) {
      return '▲ Голосов: ' + m[1]
    }
    // Детали компаньона: «Old Buff unlocks at 125 XP».
    if ((m = /^(.+) unlocks at ([\d,.]+) XP$/.exec(t))) {
      return m[1] + ' открывается на ' + m[2] + ' XP'
    }
    // Закрытый компаньон: «Old Buff, locked, 125 XP».
    if ((m = /^(.+), locked, ([\d,.]+) XP$/.exec(t))) {
      return m[1] + ', заблокирован, ' + m[2] + ' XP'
    }
    // «Progress to Old Buff»
    if ((m = /^Progress to (.+)$/.exec(t))) {
      return 'Прогресс: ' + (hasOwn(DICT, m[1]) ? DICT[m[1]] : m[1])
    }
    // «0 of 125 XP. Grumpy grandpa, soft inside.»
    if ((m = /^([\d,.]+) of ([\d,.]+) XP\. (.+)\.$/.exec(t))) {
      const trait = hasOwn(DICT, m[3]) ? DICT[m[3]] : m[3]
      return m[1] + ' из ' + m[2] + ' XP. ' + trait + '.'
    }
    if ((m = /^You just unlocked (.+)!$/.exec(t))) {
      return 'Вы только что открыли ' + (hasOwn(DICT, m[1]) ? DICT[m[1]] : m[1]) + '!'
    }
    if ((m = /^You reached ([\d,.]+) XP\.$/.exec(t))) {
      return 'Вы достигли ' + m[1] + ' XP.'
    }
    if ((m = /^You reached ([\d,.]+) XP\. (.+) is yours to keep\.$/.exec(t))) {
      return 'Вы достигли ' + m[1] + ' XP. ' + m[2] + ' теперь ваш.'
    }
    // Карты в кошельке: «Visa ending 1234», «Expires 05/28».
    if ((m = /^(.+) ending (\d{4})$/.exec(t))) {
      return m[1] + ' •••• ' + m[2]
    }
    if ((m = /^Expires (\d{2}\/\d{2})$/.exec(t))) {
      return 'Действует до ' + m[1]
    }
    // Строка хука в списке: «Before terminal commands».
    if ((m = /^(Before|After) (any tool|terminal commands|file changes|file edits|file writes|file reads)$/.exec(t))) {
      const tool = {
        'any tool': 'любого инструмента',
        'terminal commands': 'команд терминала',
        'file changes': 'изменений файлов',
        'file edits': 'правок файлов',
        'file writes': 'записи файлов',
        'file reads': 'чтения файлов',
      }[m[2]]
      return (m[1] === 'Before' ? 'До ' : 'После ') + tool
    }
    // Бейдж хука: «30 s timeout».
    if ((m = /^(\d+) s timeout$/.exec(t))) {
      return 'Таймаут: ' + m[1] + ' с'
    }
    // Переключатель и кнопка удаления в списке хуков.
    if ((m = /^Run hook: (.+)$/.exec(t))) return 'Запускать хук: ' + (translate(m[1]) || m[1])
    if ((m = /^(Remove|Confirm remove) hook: (.+)$/.exec(t))) {
      return (m[1] === 'Confirm remove' ? 'Подтвердить удаление хука: ' : 'Удалить хук: ') +
        (translate(m[2]) || m[2])
    }
    // Предупреждение о лимите: «… turn on Legacy mode in Settings → General …».
    if ((m = /^To keep going, turn on Legacy mode in Settings → General and pick (.+)\.$/.exec(t))) {
      const pick = m[1] === 'another model' ? 'другую модель' :
        m[1] === 'a model with a lower multiplier' ? 'модель с меньшим множителем' : m[1]
      return 'Чтобы продолжить, включите классический режим в «Настройки → Общие» и выберите ' + pick + '.'
    }
    if ((m = /^Pick (.+) to keep going\.$/.exec(t))) {
      const pick = m[1] === 'another model' ? 'другую модель' :
        m[1] === 'a model with a lower multiplier' ? 'модель с меньшим множителем' : m[1]
      return 'Выберите ' + pick + ', чтобы продолжить.'
    }
    // Прогресс до награды в днях: «16 days to go».
    if ((m = /^(\d+) days? to go$/.exec(t))) {
      return m[1] + ' ' + plural(+m[1], 'день', 'дня', 'дней') + ' до цели'
    }
    if ((m = /^(\d+) per day$/.exec(t))) return m[1] + ' в день'
    if ((m = /^(\d+) days? left$/i.exec(t))) {
      return 'осталось ' + m[1] + ' ' + plural(+m[1], 'день', 'дня', 'дней')
    }
    if ((m = /^(\d+) days?$/.exec(t))) return m[1] + ' ' + plural(+m[1], 'день', 'дня', 'дней')
    // --- Freebuff Wrapped (итоги года) -----------------------------------
    // Год и число в туре вынесены в отдельные узлы, поэтому подписи пишем
    // правилами: React отдаёт «Your », «2026», « Wrapped» отдельными текстами,
    // а при склейке (mergeSiblings) приходит «Your 2026 Wrapped».
    if ((m = /^Your (\d{4}) Wrapped unlocks at$/.exec(t))) {
      return 'Итоги ' + m[1] + ' откроются через'
    }
    if ((m = /^Your (\d{4}) Wrapped$/.exec(t))) return 'Ваши итоги ' + m[1]
    if ((m = /^Your (\d{4}) in Freebuff$/.exec(t))) return 'Ваш ' + m[1] + ' в Freebuff'
    if ((m = /^Share your (\d{4})$/.exec(t))) return 'Поделиться итогами ' + m[1]
    // Обратный отсчёт до разблокировки: «You have 2 so far».
    if ((m = /^You have ([\d,.]+) so far$/.exec(t))) return 'Пока что у вас ' + m[1]
    // Подпись под картой активности: «20 active days».
    if ((m = /^(\d+) active days?$/.exec(t))) {
      return m[1] + ' ' + plural(+m[1], 'активный день', 'активных дня', 'активных дней')
    }
    // Сравнение объёма: «That is about 200 novels of text».
    if ((m = /^That is about ([\d,.]+) novels? of text$/.exec(t))) {
      const n = parseInt(m[1].replace(/[^\d]/g, ''), 10)
      return 'Это примерно ' + m[1].replace(/,/g, ' ') + ' ' +
        plural(n, 'роман', 'романа', 'романов') + ' текста'
    }
    // Доля работы по времени суток: «Of work in the morning».
    if ((m = /^Of work (at night|in the morning|in the afternoon|in the evening)$/.exec(t))) {
      const when = {
        'at night': 'ночью',
        'in the morning': 'утром',
        'in the afternoon': 'днём',
        'in the evening': 'вечером',
      }[m[1]]
      return 'Доля работы ' + when
    }
    // Место в топе: «Top 38%».
    if ((m = /^Top (\d+)%$/.exec(t))) return 'Топ ' + m[1] + '%'
    // Время в 12-часовом формате: «6 AM», «11 PM», «12 AM».
    if ((m = /^(\d{1,2}) (AM|PM)$/.exec(t))) {
      const hour = ((+m[1]) % 12) + (m[2] === 'PM' ? 12 : 0)
      return String(hour).padStart(2, '0') + ':00'
    }
    // «Daily hours: 5:00 of 5:00 remaining»
    if ((m = /^Daily hours: (\d+:\d+) of (\d+:\d+) remaining$/.exec(t))) {
      return 'Часы на сегодня: осталось ' + m[1] + ' из ' + m[2]
    }
    if ((m = /^(\d+:\d+) of (\d+:\d+) remaining$/.exec(t))) {
      return 'осталось ' + m[1] + ' из ' + m[2]
    }
    if ((m = /^(\d+:\d+) left of (\d+:\d+)$/.exec(t))) {
      return 'осталось ' + m[1] + ' из ' + m[2]
    }
    if ((m = /^(\d+) hours a day$/.exec(t))) {
      return m[1] + ' ' + plural(+m[1], 'час', 'часа', 'часов') + ' в день'
    }
    // Тарифная сетка: «5 hours refilled daily», «20 hours monthly bonus».
    if ((m = /^(\d+) hours refilled daily$/.exec(t))) {
      return m[1] + ' ' + plural(+m[1], 'час', 'часа', 'часов') + ' в день'
    }
    if ((m = /^(\d+) hours monthly bonus$/.exec(t))) {
      return m[1] + ' ' + plural(+m[1], 'час', 'часа', 'часов') + ' бонусом в месяц'
    }
    // Звёзды на GitHub: «14 411 stars on GitHub».
    if ((m = /^([\d\s,.]+) stars on GitHub$/.exec(t))) {
      const n = parseInt(m[1].replace(/[^\d]/g, ''), 10)
      return m[1].trim() + ' ' + plural(n, 'звезда', 'звезды', 'звёзд') + ' на GitHub'
    }
    // Discord: «23,000+ people and the team» — число приходит из шаблона.
    if ((m = /^([\d][\d,.\s]*\+?) people and the team$/.exec(t))) {
      return m[1].replace(/,/g, ' ') + ' участников и команда'
    }
    // Подпись модели на странице тарифов: «Claude Haiku 5.5 · 100k context».
    if ((m = /^(.+) · (\d+)k context$/.exec(t))) {
      return m[1] + ' · контекст ' + m[2] + 'k'
    }
    // «20 hours wallet bonus each month, not rolled over»
    if ((m = /^(\d+) hours wallet bonus each month, not rolled over$/.exec(t))) {
      return 'Бонус ' + m[1] + ' ' + plural(+m[1], 'час', 'часа', 'часов') +
        ' в кошелёк каждый месяц, без переноса'
    }
    if ((m = /^(\d+) hrs?$/.exec(t))) return m[1] + ' ч'
    // Таймер выполнения: «for 12s», «for 2m», «for 1m 5s», «for 1h 2m 3s».
    if ((m = /^for ((?:\d+h ?)?(?:\d+m ?)?(?:\d+s)?)$/.exec(t)) && /\d/.test(m[1])) {
      const parts = []
      const hh = /(\d+)h/.exec(m[1])
      const mm = /(\d+)m/.exec(m[1])
      const ss = /(\d+)s/.exec(m[1])
      if (hh) parts.push(hh[1] + ' ч')
      if (mm) parts.push(mm[1] + ' мин')
      if (ss) parts.push(ss[1] + ' с')
      return parts.join(' ')
    }
    // Относительное время: «16h ago», «35m ago», «3d ago».
    if ((m = /^(\d+)([hmd]) ago$/.exec(t))) {
      return m[1] + ' ' + (m[2] === 'h' ? 'ч' : m[2] === 'm' ? 'мин' : 'дн') + ' назад'
    }
    // Метки дня в списке чатов: «Today 8:33», «Yesterday 21:05».
    if ((m = /^(Today|Yesterday) (\d{1,2}:\d{2})$/.exec(t))) {
      return (m[1] === 'Today' ? 'Сегодня ' : 'Вчера ') + m[2]
    }
    // Счётчик изменённых файлов: «5 files», «View changes to 5 files».
    if ((m = /^(\d+) files?$/.exec(t))) {
      return m[1] + ' ' + plural(+m[1], 'файл', 'файла', 'файлов')
    }
    if ((m = /^View changes to (\d+) files?$/.exec(t))) {
      return 'Посмотреть изменения в ' + m[1] + ' ' +
        plural(+m[1], 'файле', 'файлах', 'файлах')
    }
    // Колокольчик: «Notifications, 1 unread».
    if ((m = /^Notifications, (\d+) unread$/.exec(t))) {
      return 'Уведомления, ' + m[1] + ' ' +
        plural(+m[1], 'непрочитанное', 'непрочитанных', 'непрочитанных')
    }
    // Подпись модели: «Model: DeepSeek V4.1 Flash».
    if ((m = /^Model: (.+)$/.exec(t))) {
      return 'Модель: ' + (hasOwn(DICT, m[1]) ? DICT[m[1]] : m[1])
    }
    // Автоархивация облачных чатов: значение приходит отдельным узлом,
    // поэтому подпись переводим правилом, а не точным ключом.
    if ((m = /^Auto-archive cloud chats after: (.+)$/.exec(t))) {
      const inner = hasOwn(DICT, m[1]) ? DICT[m[1]] : (translate(m[1]) || m[1])
      return 'Автоархивация облачных чатов: ' + inner
    }
    // Строка уведомлений: «Buffy reminders Buffy could not run» — метка
    // и статус склеены в один текстовый узел.
    if ((m = /^Buffy reminders (.+)$/.exec(t))) {
      const inner = hasOwn(DICT, m[1]) ? DICT[m[1]] : (translate(m[1]) || m[1])
      return 'Напоминания от Buffy: ' + inner
    }
    // Где выполняется чат: «Run location: Cloud».
    if ((m = /^Run location: (.+)$/.exec(t))) {
      return 'Запуск: ' + (hasOwn(DICT, m[1]) ? DICT[m[1]] : (translate(m[1]) || m[1]))
    }
    // Уровень рассуждений: «Reasoning for Powerful».
    if ((m = /^Reasoning for (.+)$/.exec(t))) {
      return 'Рассуждения для ' + (hasOwn(DICT, m[1]) ? DICT[m[1]] : (translate(m[1]) || m[1]))
    }
    // Описание тарифа: «Performs like Opus & Fable 5», «Powerful: Performs like ...».
    if ((m = /^(.+?): Performs like (.+)$/.exec(t))) {
      return m[1] + ': работает как ' + m[2].replace(/\s*&\s*/g, ' и ')
    }
    if ((m = /^Performs like (.+)$/.exec(t))) {
      return 'Работает как ' + m[1].replace(/\s*&\s*/g, ' и ')
    }
    // Кнопки покупки часов: «Buy 25 $», «25 $ for 500 hours».
    if ((m = /^Buy ([\d.,]+) \$$/.exec(t))) return 'Купить ' + m[1] + ' $'
    if ((m = /^([\d.,]+) \$ for ([\d.,]+) hours?$/.exec(t))) {
      const hours = parseInt(m[2].replace(/[^\d]/g, ''), 10)
      return m[1] + ' $ за ' + m[2] + ' ' + plural(hours, 'час', 'часа', 'часов')
    }
    // Автопополнение: «Charges your card 25 $ for 550 hours automatically ...».
    if ((m = /^Charges your card ([\d.,]+) \$ for ([\d.,]+) hours automatically when your hours run low \(under ([\d.,]+) hours\), with (\d+)% extra\. Separate from your plan\.$/.exec(t))) {
      const hours = parseInt(m[2].replace(/[^\d]/g, ''), 10)
      const low = parseInt(m[3].replace(/[^\d]/g, ''), 10)
      return 'Автоматически списывает с карты ' + m[1] + ' $ за ' + m[2] + ' ' +
        plural(hours, 'час', 'часа', 'часов') + ', когда остаётся меньше ' + m[3] + ' ' +
        plural(low, 'часа', 'часов', 'часов') + ', с бонусом ' + m[4] + '%. Отдельно от тарифа.'
    }
    // Серия: «Day 2: today», «Day 1: done», «Day 3».
    if ((m = /^Day (\d+): today$/.exec(t))) return 'День ' + m[1] + ': сегодня'
    if ((m = /^Day (\d+): done$/.exec(t))) return 'День ' + m[1] + ': готово'
    if ((m = /^Day (\d+)$/.exec(t))) return 'День ' + m[1]
    // Подсказки календаря активности: «Nov 16, 2026: Active».
    if ((m = /^(.+): No activity$/.exec(t))) return m[1] + ': нет активности'
    if ((m = /^(.+): Active$/.exec(t))) return m[1] + ': активность'
    // aria-label вида «About Hours» — «Подробнее: Часы».
    if ((m = /^About (.+)$/.exec(t))) {
      const inner = hasOwn(DICT, m[1]) ? DICT[m[1]] : translate(m[1])
      if (inner) return 'Подробнее: ' + inner
    }
    // Сочетания клавиш: «Clear new chat shortcut», «Change … shortcut».
    if ((m = /^(Clear|Reset|Change) (.+) shortcut$/.exec(t))) {
      const prefix =
        m[1] === 'Clear' ? 'Сбросить сочетание: ' :
        m[1] === 'Reset' ? 'Вернуть сочетание: ' : 'Изменить сочетание: '
      return prefix + (hasOwn(DICT, m[2]) ? DICT[m[2]] : m[2])
    }
    // «Open in File Explorer» может прийти разделённым на два текстовых узла,
    // тогда второй уже переведён и строка выглядит как «Open in Проводник».
    if ((m = /^Open in (.+)$/.exec(t))) {
      return 'Открыть: ' + (hasOwn(DICT, m[1]) ? DICT[m[1]] : m[1])
    }
    // Проекты на главном экране.
    if ((m = /^Expand (.+)$/.exec(t))) {
      return 'Развернуть ' + (hasOwn(DICT, m[1]) ? DICT[m[1]] : (translate(m[1]) || m[1]))
    }
    if ((m = /^Branch: (.+)$/.exec(t))) return 'Ветка: ' + m[1]
    // Счётчик в карточке проекта: «1 chat, 1 archived».
    if ((m = /^, (\d+) archived$/.exec(t))) return ', ' + m[1] + ' в архиве'
    // Архив: «Archived 17 нояб. · 2 chats», «1 archived chat».
    if ((m = /^Archived (.+?) · (\d+) chats?$/.exec(t))) {
      return 'В архиве ' + m[1] + ' · ' + m[2] + ' ' +
        plural(+m[2], 'чат', 'чата', 'чатов')
    }
    if ((m = /^(\d+) archived chats?$/.exec(t))) {
      return m[1] + ' ' + plural(+m[1], 'чат', 'чата', 'чатов') + ' в архиве'
    }
    if ((m = /^Archived (.+)$/.exec(t))) return 'В архиве ' + m[1]
    // Диалог архивации проекта: заголовок и текст приходят несколькими узлами.
    if ((m = /^Archive (.+)\?$/.exec(t))) {
      const words = m[1].split(' ')
      const isName = /[А-Яа-яЁё]/.test(m[1]) ||
        words.every((w) => w && (hasOwn(DICT, w) || /^[A-ZА-ЯЁ0-9]/.test(w)))
      if (isName) return 'Архивировать ' + m[1] + '?'
    }
    if ((m = /^Its chats are archived with it, on all your devices\.$/.exec(t))) {
      return 'Его чаты архивируются вместе с ним на всех ваших устройствах.'
    }
    if ((m = /^Files on this computer aren['’]t touched\.$/.exec(t))) {
      return 'Файлы на этом компьютере не затрагиваются.'
    }
    if ((m = /^anytime from Settings → Archived\.$/.exec(t))) {
      return 'можно в любое время в разделе «Настройки → Архив».'
    }
    // Фрагмент той же фразы: «Restore it anytime …».
    if (t === 'it') return 'его'
    if ((m = /^Its chats are archived with it, on all your devices\. Files on this computer aren['’]t touched\.(?: (?:Restore|Восстановить))? it anytime from Settings → Archived\.$/.exec(t))) {
      return 'Его чаты архивируются вместе с ним на всех ваших устройствах. ' +
        'Файлы на этом компьютере не затрагиваются. Восстановить его можно в любое время ' +
        'в разделе «Настройки → Архив».'
    }
    if ((m = /^Its chats are archived with it, on all your devices\. Files on this computer aren['’]t touched\.$/.exec(t))) {
      return 'Его чаты архивируются вместе с ним на всех ваших устройствах. ' +
        'Файлы на этом компьютере не затрагиваются.'
    }
    if ((m = /^Restore it anytime from Settings → Archived\.$/.exec(t))) {
      return 'Восстановить его можно в любое время в разделе «Настройки → Архив».'
    }
    if ((m = /^it anytime from Settings → Archived\.$/.exec(t))) {
      return 'его можно в любое время в разделе «Настройки → Архив».'
    }
    // Диалог удаления проекта: «Its 2 chats and their saved workspaces
    // are deleted with it. This can’t be undone. ...» — число приходит отдельно.
    if ((m = /^Its (\d+) chats and their saved workspaces are deleted with it\. This can['’]t be undone\. Files on your computer aren['’]t touched\.$/.exec(t))) {
      const n = +m[1]
      const chats = m[1] + ' ' + plural(n, 'чат', 'чата', 'чатов')
      return (n === 1
        ? 'Вместе с ним удалится его ' + chats + ' и сохранённая рабочая область. '
        : 'Вместе с ним удалятся его ' + chats + ' и сохранённые рабочие области. ') +
        'Это нельзя отменить. Файлы на вашем компьютере не затрагиваются.'
    }
    // После частичного перевода React склеивает строку: «В архиве 17 нояб. · 2 chats».
    if ((m = /^В архиве (.+?) · (\d+) chats?$/.exec(t))) {
      return 'В архиве ' + m[1] + ' · ' + m[2] + ' ' +
        plural(+m[2], 'чат', 'чата', 'чатов')
    }
    if ((m = /^(\d+) chats?$/.exec(t))) {
      return m[1] + ' ' + plural(+m[1], 'чат', 'чата', 'чатов')
    }
    // Точка перед счётчиком — отдельный узел: «· 2 chats».
    if ((m = /^· (\d+) chats?$/.exec(t))) {
      return '· ' + m[1] + ' ' + plural(+m[1], 'чат', 'чата', 'чатов')
    }
    // Подпись проекта в архиве: «Clubbing chats».
    if ((m = /^(.+) chats$/.exec(t))) return 'Чаты проекта ' + m[1]
    // Офферы: «0 of 12 offers today».
    if ((m = /^(\d+) of (\d+) offers today$/.exec(t))) {
      return m[1] + ' из ' + m[2] + ' ' +
        plural(+m[2], 'предложение', 'предложения', 'предложений') + ' сегодня'
    }
    // Провайдеры: «Anthropic API key».
    if ((m = /^(.+) API key$/.exec(t))) return 'API-ключ ' + m[1]
    if ((m = /^Cloud project: (.+)$/.exec(t))) return 'Облачный проект: ' + m[1]
    if ((m = /^Cloud project settings$/.exec(t))) return 'Настройки облачного проекта'
    if ((m = /^Show answers \((\d+)\)$/.exec(t))) return 'Показать ответы (' + m[1] + ')'
    // Подписи календаря активности: «Nov 16, 2026: нет активности».
    if ((m = /^([A-Z][a-z]{2}) (\d{1,2}), (\d{4}): (.+)$/.exec(t))) {
      const month = MONTHS[m[1]]
      if (month) {
        const inner = translate(m[4])
        return m[2] + ' ' + month + ' ' + m[3] + ': ' + (inner || m[4])
      }
    }
    // Простая дата: «Nov 17, 2026» → «17 ноя 2026».
    if ((m = /^([A-Z][a-z]{2}) (\d{1,2}), (\d{4})$/.exec(t))) {
      const month = MONTHS[m[1]]
      if (month) return m[2] + ' ' + month + ' ' + m[3]
    }
    // «Peak day, Nov 17, 2026»
    if ((m = /^Peak day, (.+)$/.exec(t))) {
      return 'Пиковый день, ' + (translate(m[1]) || m[1])
    }
    // Счётчик токенов: «20,624,777 tokens».
    if ((m = /^([\d][\d,.\s]*)\s*tokens?$/.exec(t))) {
      const n = parseInt(m[1].replace(/[^\d]/g, ''), 10)
      if (Number.isFinite(n)) {
        return m[1] + ' ' + plural(n, 'токен', 'токена', 'токенов')
      }
    }
    // Меню создания артефакта: «New Docs: start a chat».
    if ((m = /^New (.+): start a chat$/.exec(t))) {
      const kind = hasOwn(DICT, m[1]) ? DICT[m[1]] : m[1]
      return 'Новый артефакт: ' + kind + ' — начать чат'
    }
    // Награды за серию и темы: «You earned Streak Fire. Reach a 14-day streak …»
    if ((m = /^You earned (.+?)\. Reach a (\d+)-day streak to unlock (.+?)\.$/.exec(t))) {
      return 'Вы получили ' + m[1] + '. Достигните серии ' + m[2] + ' ' +
        plural(+m[2], 'дня', 'дней', 'дней') + ', чтобы открыть ' + m[3] + '.'
    }
    if ((m = /^Reach a (\d+)-day streak to unlock$/.exec(t))) {
      return 'Достигните серии ' + m[1] + ' ' + plural(+m[1], 'дня', 'дней', 'дней') +
        ', чтобы открыть'
    }
    if ((m = /^Refer (\d+) friends? or earn (\d+) XP to unlock themes$/.exec(t))) {
      return 'Пригласите ' + m[1] + ' ' + plural(+m[1], 'друга', 'друзей', 'друзей') +
        ' или заработайте ' + m[2] + ' XP, чтобы открыть темы'
    }
    // Названия тем оформления: «Nebula preset».
    if ((m = /^(.+?) preset$/.exec(t))) {
      const name = hasOwn(DICT, m[1]) ? DICT[m[1]] : m[1]
      return name + ' (тема)'
    }
    // Автопополнение: «Charges your card 25 $ for 550 hours automatically …»
    if ((m = /^Charges your card (.+?) for (\d+) hours automatically when your hours run low \(under (\d+) hours\), with (\d+)% extra\. Separate from your plan\.$/.exec(t))) {
      return 'Автоматически списывает с карты ' + m[1] + ' за ' + m[2] + ' ' +
        plural(+m[2], 'час', 'часа', 'часов') + ', когда часы заканчиваются (меньше ' +
        m[3] + ' ' + plural(+m[3], 'часа', 'часов', 'часов') + '), с бонусом ' + m[4] +
        '%. Отдельно от тарифа.'
    }
    // Месяц в родительном падеже: «16 ноя 2026».
    if ((m = /^([A-Z][a-z]{2}) (\d{1,2}), (\d{4})$/.exec(t))) {
      const month = MONTHS[m[1]]
      if (month) return m[2] + ' ' + month + ' ' + m[3]
    }
    if ((m = /^(.+: )?Loading(\.\.\.|…)$/.exec(t))) return (m[1] || '') + 'Загрузка…'
    // «Loading workspace…», «Loading your answers…» и т.п.
    if ((m = /^Loading (.+?)(\.\.\.|…)$/.exec(t))) {
      return 'Загрузка: ' + (hasOwn(DICT, m[1]) ? DICT[m[1]] : m[1])
    }
    // Баннер переподключения: «Reconnecting to “X” on this computer. …»
    if ((m = /^Reconnecting to ["“](.+?)["”] on this computer\. Freebuff can['’]t use its files or terminal until it['’]s back\.$/.exec(t))) {
      return 'Переподключение к «' + m[1] + '» на этом компьютере. Freebuff не сможет ' +
        'использовать файлы проекта и терминал, пока соединение не восстановится.'
    }
    // Ошибка связи с облаком: «Can’t connect “X” on this computer. ... Trying again now.»
    if ((m = /^Can['’]t connect ["“](.+?)["”] on this computer\. This computer couldn['’]t reach Freebuff Cloud\. Trying again (now|in about 1 minute|in under a minute)\.$/.exec(t))) {
      const tail = m[2] === 'now' ? 'Пробуем снова.' :
        m[2] === 'in about 1 minute' ? 'Повторим примерно через минуту.' :
        'Повторим меньше чем через минуту.'
      return 'Не удаётся подключиться к «' + m[1] + '» на этом компьютере. ' +
        'Компьютер не смог связаться с Freebuff Cloud. ' + tail
    }
    // Каталог интеграций: «Connect Gmail», «All Developer tools apps».
    if ((m = /^Connect ([^.!?,]{1,24})$/.exec(t))) return 'Подключить ' + m[1]
    if ((m = /^All (.+) apps$/.exec(t))) {
      const cat = hasOwn(DICT, m[1]) ? DICT[m[1]] : (translate(m[1]) || m[1])
      return 'Все приложения раздела «' + cat + '»'
    }
    // Заголовки категорий каталога: «AI & research apps», «Files & design apps».
    if ((m = /^(.+) apps$/.exec(t))) {
      if (hasOwn(DICT, m[1])) return DICT[m[1]]
      const cat = translate(m[1])
      if (cat) return cat
    }
    // Подсказка серии дней: «11 day streak, 4 of 7 days this week, …».
    if ((m = /^(\d+) day streak, (\d+) of (\d+) days this week(, today not counted yet)?$/.exec(t))) {
      return m[1] + ' ' + plural(+m[1], 'день', 'дня', 'дней') + ' подряд, ' +
        m[2] + ' из ' + m[3] + ' ' + plural(+m[3], 'дня', 'дней', 'дней') +
        ' на этой неделе' + (m[4] ? ', сегодня пока не засчитано' : '')
    }
    // Та же подсказка, когда серии ещё нет: «Start a streak, 0 of 7 days ...».
    if ((m = /^Start a streak, (\d+) of (\d+) days this week(, today not counted yet)?$/.exec(t))) {
      return 'Начните серию: ' + m[1] + ' из ' + m[2] + ' ' +
        plural(+m[2], 'дня', 'дней', 'дней') +
        ' на этой неделе' + (m[3] ? ', сегодня пока не засчитано' : '')
    }
    // «Downloading Freebuff 0.0.206»
    if ((m = /^Downloading (.+)$/.exec(t))) return 'Загрузка ' + m[1]
    if (t === "Don't see your app?" || t === 'Don’t see your app?') {
      return 'Не нашли нужное приложение?'
    }
    if ((m = /^Search (\d[\d,. ]*\+?) more$/.exec(t))) return 'Найти ещё ' + m[1]
    // Импорт настроек: «Review 1 item», «Import 1 item?», «1 imported».
    if ((m = /^Review (\d+) items?$/.exec(t))) {
      return 'Проверить ' + m[1] + ' ' + plural(+m[1], 'элемент', 'элемента', 'элементов')
    }
    if ((m = /^Import (\d+) items?\?$/.exec(t))) {
      return 'Импортировать ' + m[1] + ' ' + plural(+m[1], 'элемент', 'элемента', 'элементов') + '?'
    }
    if ((m = /^(\d+) imported$/.exec(t))) {
      return 'Импортировано: ' + m[1]
    }
    // Метки проектов и чатов — имя проекта остаётся как есть.
    if ((m = /^Collapse (.+)$/.exec(t))) {
      return 'Свернуть ' + (hasOwn(DICT, m[1]) ? DICT[m[1]] : (translate(m[1]) || m[1]))
    }
    if ((m = /^New chat in (.+)$/.exec(t))) return 'Новый чат в проекте ' + m[1]
    if ((m = /^Project: (.+)$/.exec(t))) return 'Проект: ' + m[1]
    if ((m = /^Project actions for (.+)$/.exec(t))) return 'Действия проекта: ' + m[1]
    // Пункты меню с именем проекта или чата: «Delete Clubbing», «Restore New chat».
    // Имена не переводим, но английские предложения («Delete all files») не трогаем.
    if ((m = /^(Delete|Restore) (.+)$/.exec(t))) {
      const words = m[2].split(' ')
      const isName = /[А-Яа-яЁё]/.test(m[2]) ||
        words.every((w) => w && (hasOwn(DICT, w) || /^[A-ZА-ЯЁ0-9]/.test(w)))
      if (isName) return (m[1] === 'Delete' ? 'Удалить ' : 'Восстановить ') + m[2]
    }
    // Меню чата/файла: «Archive chat», «Archive <чат>», «Remove sshot-36.png».
    if ((m = /^Archive (.+)$/.exec(t))) {
      const rest = m[1]
      const words = rest.split(' ')
      const isName = /[А-Яа-яЁё]/.test(rest) ||
        words.every((w) => w && (hasOwn(DICT, w) || /^[A-ZА-ЯЁ0-9]/.test(w)))
      if (isName) return 'Архивировать ' + rest
    }
    if ((m = /^(Remove|Preview) (.+)$/.exec(t))) {
      const rest = m[2]
      const looksFile = /\.[a-z0-9]{1,6}$/i.test(rest) || /^[A-ZА-ЯЁ0-9]/.test(rest)
      if (looksFile) return (m[1] === 'Remove' ? 'Удалить ' : 'Просмотр ') + rest
    }
    if ((m = /^Workspace for (.+)$/.exec(t))) return 'Рабочая область: ' + m[1]
    if ((m = /^(\d+) of (\d+) friends joined$/.exec(t))) {
      return m[1] + ' из ' + m[2] + ' друзей присоединились'
    }
    // «1 of 7 days, days 1 to 7»
    if ((m = /^(\d+) of (\d+) days, days (\d+) to (\d+)$/.exec(t))) {
      return m[1] + ' из ' + m[2] + ' дней, дни с ' + m[3] + ' по ' + m[4]
    }
    if ((m = /^Top-up amount: ([\d.,]+) \$ for (\d+) hours?$/.exec(t))) {
      return 'Сумма пополнения: ' + m[1] + ' $ за ' + m[2] + ' ' +
        plural(+m[2], 'час', 'часа', 'часов')
    }
    if ((m = /^(\d+) hours? available$/.exec(t))) {
      return 'доступно ' + m[1] + ' ' + plural(+m[1], 'час', 'часа', 'часов')
    }
    // Уведомление об обновлении: «Freebuff 0.0.204 installs when idle».
    if ((m = /^Freebuff ([\d.]+) installs when idle$/.exec(t))) {
      return 'Freebuff ' + m[1] + ' установится в простое'
    }
    if ((m = /^Connect and join the Freebuff Discord to earn (\d+) (hours?|XP) as a new member\.$/.exec(t))) {
      return 'Подключитесь к Discord Freebuff и получите ' + m[1] + ' ' +
        (m[2] === 'XP' ? 'XP' : plural(+m[1], 'час', 'часа', 'часов')) +
        ' как новый участник.'
    }
    // Регион аккаунта: «… Your daily allowance is 5 hours. …» — число меняется.
    if ((m = /^This account['’]s region is set to limited access, so verifying a country can['’]t change it\. Your daily allowance is (\d+) hours?\. If you think this is wrong, you can request a review below\.$/.exec(t))) {
      return 'Регион аккаунта ограничен, поэтому проверка страны его не изменит. Дневной лимит — ' +
        m[1] + ' ' + plural(+m[1], 'час', 'часа', 'часов') +
        '. Если это ошибка, запросите проверку ниже.'
    }
    // «Daily activity over 365 days, in Asia/Yekaterinburg time»
    if ((m = /^Daily activity over (\d+) days?, in (.+) time$/.exec(t))) {
      return 'Активность за ' + m[1] + ' ' + plural(+m[1], 'день', 'дня', 'дней') +
        ', часовой пояс ' + m[2]
    }
    // Подпись поля: «Ask your agent: Ask your agent».
    if ((m = /^Ask your agent: (.+)$/.exec(t))) {
      return 'Спросите агента: ' +
        (hasOwn(DICT, m[1]) ? DICT[m[1]] : (translate(m[1]) || m[1]))
    }
    // Пункты меню с многоточием: «Open local folder...», «Open local folder…».
    if ((m = /^(.+?)(?:\.\.\.|…)$/.exec(t))) {
      const base = m[1].trim()
      if (hasOwn(DICT, base)) return DICT[base] + '...'
      const inner = translate(base)
      if (inner) return inner + '...'
    }
    return null
  }

  // --- Сбор непереведённых строк (только в режиме отладки) -----------------
  const seen = window.__freebuffRuSeen || (window.__freebuffRuSeen = new Set())
  let pending = []

  function collect(text) {
    if (!DUMP || !text) return
    const t = text.replace(/\s+/g, ' ').trim()
    if (t.length < 2 || t.length > 120) return
    if (!/[A-Za-z]{2}/.test(t)) return
    if (seen.has(t) || seen.size > 20000) return
    seen.add(t)
    pending.push(t)
  }

  // Вызывается из main: забирает накопленное и очищает буфер.
  window.__freebuffRuDump = function () {
    const out = pending
    pending = []
    return out
  }

  function isSkipped(node) {
    const parent = node.parentNode
    if (!parent) return true
    if (parent.nodeType === 1) {
      if (SKIP_TAGS[parent.nodeName]) return true
      if (parent.isContentEditable) return true
    }
    return false
  }

  // React делит интерполированные фразы на несколько текстовых узлов:
  // «Charges your card » + «25 $» + « for » + «550» + « hours…».
  // Склеиваем соседние узлы одного родителя, пока собранный текст не совпадёт
  // с правилом словаря. Заменяем первый узел переводом, остальные очищаем.
  function mergeSiblings(nodes, start, budget) {
    const first = nodes[start]
    const parent = first.parentNode
    if (!parent || budget.left <= 0) return null
    let text = first.nodeValue
    let last = start
    for (let j = start + 1; j < nodes.length && j <= start + 12; j++) {
      const next = nodes[j]
      if (next.parentNode !== parent) break
      if (typeof next.nodeValue !== 'string') break
      text += next.nodeValue
      last = j
      if (text.length > 300) break
      if (!/\S/.test(text)) continue
      budget.left--
      const translated = translate(text)
      if (translated !== null) {
        first.nodeValue = translated
        for (let k = start + 1; k <= last; k++) nodes[k].nodeValue = ''
        return { last }
      }
      if (budget.left <= 0) break
    }
    return null
  }

  function walkText(root) {
    if (!root) return
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null)
    const nodes = []
    let node
    while ((node = walker.nextNode())) nodes.push(node)
    const budget = { left: 200 }
    for (let i = 0; i < nodes.length; i++) {
      const textNode = nodes[i]
      if (isSkipped(textNode)) continue
      const raw = textNode.nodeValue
      if (!raw || !/\S/.test(raw)) continue
      // Заголовок серии: число вынесено в отдельный sr-only span, поэтому
      // видимый узел — только «Day Streak!». Форму (день/дня/дней) берём
      // из числа в родителе: «14 Дней подряд!».
      if (raw.trim() === 'Day Streak!') {
        const parentText = (textNode.parentNode && textNode.parentNode.textContent) || ''
        const count = parseInt(parentText, 10)
        if (count > 0) {
          textNode.nodeValue = plural(count, 'День подряд!', 'Дня подряд!', 'Дней подряд!')
          continue
        }
      }
      // Бейдж нового компаньона: общий ключ «New» переводится как «Создать»,
      // а здесь нужен бейдж «Новое».
      if (raw.trim() === 'New' && textNode.parentNode &&
          textNode.parentNode.classList &&
          textNode.parentNode.classList.contains('companions-new')) {
        const lead = /^\s*/.exec(raw)[0]
        const trail = /\s*$/.exec(raw)[0]
        textNode.nodeValue = lead + 'Новое' + trail
        continue
      }
      // Кнопка «Open» в задании Product Hunt. Общий ключ «Open» не вводим,
      // чтобы не переводить им статусы вроде Open → «Открыть».
      if (raw.trim() === 'Open' && textNode.parentNode &&
          typeof textNode.parentNode.closest === 'function' &&
          textNode.parentNode.closest('ul.xp-earn')) {
        const lead = /^\s*/.exec(raw)[0]
        const trail = /\s*$/.exec(raw)[0]
        textNode.nodeValue = lead + 'Открыть' + trail
        continue
      }
      // Статус хука в списке: «New» / «Changed».
      if ((raw.trim() === 'New' || raw.trim() === 'Changed') && textNode.parentNode &&
          textNode.parentNode.classList &&
          textNode.parentNode.classList.contains('fb-art-badge') &&
          textNode.parentNode.parentNode &&
          textNode.parentNode.parentNode.classList &&
          textNode.parentNode.parentNode.classList.contains('hooks-settings-badges')) {
        const lead = /^\s*/.exec(raw)[0]
        const trail = /\s*$/.exec(raw)[0]
        textNode.nodeValue = lead + (raw.trim() === 'New' ? 'Новое' : 'Изменено') + trail
        continue
      }
      const translated = translate(raw)
      if (translated === null) {
        const merged = mergeSiblings(nodes, i, budget)
        if (merged) {
          i = merged.last
          continue
        }
        collect(raw)
        continue
      }
      // Сохраняем пробелы по краям узла, но не полагаемся на посимвольную
      // замену: внутри текста бывают неразрывные пробелы (&nbsp;), которые
      // нормализация превращает в обычные, и raw.replace() тогда не находит
      // совпадения — перевод молча терялся бы.
      const lead = /^\s*/.exec(raw)[0]
      const trail = /\s*$/.exec(raw)[0]
      textNode.nodeValue = lead + translated + trail
    }
  }

  function walkAttrs(root) {
    if (!root || !root.querySelectorAll) return
    const els = root.querySelectorAll('[placeholder],[title],[aria-label],[alt],[data-placeholder]')
    for (let i = 0; i < els.length; i++) {
      const el = els[i]
      for (let a = 0; a < ATTRS.length; a++) {
        const name = ATTRS[a]
        const current = el.getAttribute(name)
        if (!current) continue
        const translated = translate(current)
        if (translated === null) {
          collect(current)
          continue
        }
        el.setAttribute(name, translated)
      }
    }
  }

  function translateTitle() {
    const t = document.title
    if (!t) return
    const translated = translate(t)
    if (translated === null) {
      collect(t)
      return
    }
    document.title = translated
  }

  let observer = null

  function run() {
    try {
      walkText(document.body)
      walkAttrs(document.body)
      translateTitle()
    } catch (error) {
      /* никогда не ломаем страницу из-за перевода */
    }
  }

  function observe() {
    if (observer || !document.body) return
    observer = new MutationObserver(() => {
      observer.disconnect()
      run()
      observer.observe(document.body, { childList: true, subtree: true, characterData: true })
    })
    observer.observe(document.body, { childList: true, subtree: true, characterData: true })
  }

  function start() {
    run()
    observe()
    // Первые секунды после загрузки React перерисовывает дерево.
    let ticks = 0
    const timer = setInterval(() => {
      run()
      if (++ticks >= 40) clearInterval(timer)
    }, 500)
    if (DUMP) setInterval(run, 2000)
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true })
  } else {
    start()
  }
}

// Нативные диалоги Electron рисует не страница, поэтому DOM-переводчик до них
// не достаёт: строки подставляем в параметры dialog.showMessageBox.
function translateDialogs(dict) {
  const electron = require('electron')
  const dialog = electron && electron.dialog
  if (!dialog || dialog.__freebuffRuPatched) return
  dialog.__freebuffRuPatched = true

  const tr = (value) => {
    if (typeof value !== 'string') return value
    const key = value.replace(/\s+/g, ' ').trim()
    return Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : value
  }
  const fixOptions = (options) => {
    if (typeof options === 'string') return tr(options)
    if (!options || typeof options !== 'object') return options
    const next = { ...options }
    if (next.title) next.title = tr(next.title)
    if (next.message) next.message = tr(next.message)
    if (next.detail) next.detail = tr(next.detail)
    if (Array.isArray(next.buttons)) next.buttons = next.buttons.map(tr)
    return next
  }

  for (const name of ['showMessageBox', 'showMessageBoxSync']) {
    const original = dialog[name]
    if (typeof original !== 'function') continue
    dialog[name] = function (...args) {
      // (options) или (window, options)
      if (args.length >= 2) args[1] = fixOptions(args[1])
      else args[0] = fixOptions(args[0])
      return original.apply(this, args)
    }
  }

  if (typeof dialog.showErrorBox === 'function') {
    const original = dialog.showErrorBox
    dialog.showErrorBox = function (title, content) {
      return original.call(this, tr(title), tr(content))
    }
  }
}

function install(app) {
  const dict = loadDictionary()
  if (Object.keys(dict).length === 0) return

  try {
    translateDialogs(dict)
  } catch (error) {
    console.warn('[ru-i18n] не удалось перевести диалоги:', error && error.message)
  }

  const dumpFile = process.env.FREEBUFF_RU_DUMP || ''
  const dump = !!dumpFile
  const script = `(${injectTranslator.toString()})(${JSON.stringify(dict)}, ${JSON.stringify({ dump })})`

  if (dump) {
    const written = new Set()
    try {
      fs.mkdirSync(path.dirname(dumpFile), { recursive: true })
      fs.writeFileSync(dumpFile, '', 'utf8')
    } catch (error) {
      console.warn('[ru-i18n] не удалось открыть файл дампа:', error && error.message)
    }
    const siphon = () => {
      let target = null
      try {
        target = require('electron').webContents.getAllWebContents()
      } catch (error) {
        target = []
      }
      for (const contents of target) {
        if (!contents || contents.isDestroyed()) continue
        contents
          .executeJavaScript('window.__freebuffRuDump ? window.__freebuffRuDump() : null', true)
          .then((list) => {
            if (!Array.isArray(list) || list.length === 0) return
            let out = ''
            for (const line of list) {
              if (typeof line !== 'string' || written.has(line)) continue
              written.add(line)
              out += line + '\n'
            }
            if (out) fs.appendFileSync(dumpFile, out, 'utf8')
          })
          .catch(() => {})
      }
    }
    setInterval(siphon, 2000)
    app.on('will-quit', () => {
      try {
        siphon()
      } catch (error) {
        /* ignore */
      }
    })
    console.log('[ru-i18n] сбор непереведённых строк: ' + dumpFile)
  }

  app.on('web-contents-created', (_event, contents) => {
    const apply = () => {
      if (contents.isDestroyed()) return
      contents.executeJavaScript(script, true).catch(() => {})
    }
    contents.on('dom-ready', apply)
    contents.on('did-finish-load', apply)
    contents.on('did-navigate-in-page', apply)
  })
}

module.exports = { install }
