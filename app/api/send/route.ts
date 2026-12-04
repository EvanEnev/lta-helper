import db from '@/lib/database'
import google from '@/lib/google'
import getChanges from '@/src/utils/send/getChanges'
import getRandomPhrase from '@/src/utils/send/getRandomPhrase'
import {Day} from '@/src/utils/types'
import {GoogleSpreadsheetRow} from 'google-spreadsheet'
import {NextRequest, NextResponse} from 'next/server'
import {DateTime} from 'luxon'
import {auth} from '@/lib/auth'
import {headers} from 'next/headers'
import {isDemo} from '@/lib/demo'

const escapeHtml = (value: string) =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

export async function POST(req: NextRequest) {
  const body = await req.json()
  let selectedDays: Day[] = body?.selectedDays?.filter(Boolean) || []
  const {user: worker} = (await auth.api.getSession({
    headers: await headers(),
  })) || {user: null}

  if (!worker) {
    return NextResponse.json({message: 'Ошибка валидации'}, {status: 500})
  }

  if (!selectedDays.length) {
    return NextResponse.json({message: 'Ошибка при выборе дней'}, {status: 400})
  }

  selectedDays = selectedDays.map(day => ({
    ...day,
    date: DateTime.fromISO(`${day.date}`, {
      setZone: true,
      zone: 'Europe/Moscow',
    }),
  }))

  selectedDays = selectedDays.filter(
    day =>
      day.date?.isValid &&
      (day.value == null ||
        (typeof day.value === 'string' && day.value.length <= 50)) &&
      (day.comment == null ||
        (typeof day.comment === 'string' && day.comment.length <= 1000)),
  )

  if (!selectedDays.length) {
    return NextResponse.json({message: 'Ошибка при выборе дней'}, {status: 400})
  }

  const telegramId: number = worker.telegramId

  if (!worker.name) {
    return NextResponse.json({}, {status: 404})
  }

  if (isDemo) {
    for (const day of selectedDays) {
      await db.query(
        `insert into schedule.list (worker_id, date, value, comment)
         values ($1, $2::date, $3, $4)
         on conflict (worker_id, date)
         do update set value = excluded.value, comment = excluded.comment`,
        [
          worker.id,
          day.date?.toFormat('yyyy-MM-dd'),
          day.value,
          day.comment || '',
        ],
      )
    }

    return NextResponse.json({warning: ''}, {status: 200})
  }

  await google.schedule.loadInfo()
  const sheet = google.schedule.sheetsByIndex[0]
  await sheet.loadHeaderRow(1)
  const rows = await sheet.getRows()
  const row = rows.find(
    (r: GoogleSpreadsheetRow) =>
      r.get('Позывной')?.split('-')[0]?.trim()?.toLowerCase() ===
      worker.name.toLowerCase(),
  )

  if (!row) {
    return NextResponse.json(
      {message: 'Сотрудник не найден в таблице'},
      {status: 404},
    )
  }

  const {changes, queries} = await getChanges({
    sheet,
    row,
    selectedDays,
    workerName: worker.name,
  })
  const locationsChangesTexts: string[] = []
  const changesTexts: string[] = []

  if (!changes.length) {
    return NextResponse.json({}, {status: 200})
  }

  await sheet.saveUpdatedCells().catch(() => {})

  const randomPhrase = getRandomPhrase()
  const randomMessage = worker.number
    ? ` (${randomPhrase} №${worker.number})`
    : ''

  const workerName = worker.name.charAt(0).toUpperCase() + worker.name.slice(1)

  changes.forEach(change => {
    const date = change.date
    const formattedDate = date.toFormat('dd.MM')
    const weekday = date.toFormat('EEEE', {locale: 'ru-RU'})

    changesTexts.push(
      `${formattedDate} ${change.newValue}${
        change.comment ? `, ${change.comment}` : ''
      }`,
    )

    if (change.location) {
      const possibilityText =
        change.newValue === '+/-' ? 'может с ограничем' : 'не может'
      locationsChangesTexts.push(
        escapeHtml(`⚠️ ${change.location}, ${workerName} `) +
          `<b>${possibilityText}</b>` +
          escapeHtml(
            ` ${formattedDate} (${weekday})${
              change.comment ? `, ${change.comment}` : ''
            }`,
          ),
      )
    }
  })

  const text = `<a href="tg://user?id=${telegramId}">${escapeHtml(
    workerName,
  )}</a>${escapeHtml(randomMessage)}\n\n${escapeHtml(changesTexts.join('\n'))}`
  const locationsTexts = locationsChangesTexts.join('\n')

  const botToken = process.env.BOT_TOKEN
  const rank = row.get('Ранг')

  const normalizedRank = rank?.toLowerCase().replaceAll('ё', 'е')
  const isActor = normalizedRank === 'актер'
  const isIntern = normalizedRank === 'стажер'

  const chat_id = isActor
    ? process.env.ACTORS_CHAT_ID
    : isIntern
      ? process.env.TRAINEES_CHAT_ID
      : process.env.WORKERS_CHAT_ID

  const message_thread_id = isActor
    ? process.env.ACTORS_THREAD_ID
    : isIntern
      ? process.env.TRAINEES_THREAD_ID
      : process.env.WORKERS_THREAD_ID

  if (queries.length) {
    const client = await db.connect()

    try {
      await client.query('begin')
      for (const query of queries) {
        await client.query(query.text, query.values)
      }
      await client.query('commit')
    } catch (e) {
      await client.query('rollback').catch(() => {})
      throw e
    } finally {
      client.release()
    }
  }

  const errors: string[] = []

  const sendTelegram = (body: Record<string, unknown>, errorText: string) =>
    fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    })
      .then(async res => {
        if (!res.ok) {
          console.error('Telegram sendMessage', res.status, await res.text())
          errors.push(errorText)
        }
      })
      .catch(e => {
        console.error('Telegram sendMessage', e)
        errors.push(errorText)
      })

  const telegramPromises = [
    sendTelegram(
      {
        chat_id: telegramId,
        text: `Успешно ✅\n\n${changesTexts.join('\n')}`,
      },
      'отправка личного сообщения',
    ),
    sendTelegram(
      {
        chat_id,
        message_thread_id,
        text,
        parse_mode: 'HTML',
        disable_notification: true,
      },
      'отправка сообщения в группу',
    ),
  ]

  if (locationsTexts) {
    telegramPromises.push(
      sendTelegram(
        {
          chat_id: process.env.ADMINS_CHAT_ID,
          message_thread_id: process.env.ADMINS_THREAD_ID,
          parse_mode: 'HTML',
          text: locationsTexts,
        },
        'отправка сообщения админам',
      ),
    )
  }

  await Promise.all(telegramPromises)

  return NextResponse.json(
    {
      warning: errors.length
        ? `Смены проставились, но есть ошибки: ${errors.join(', ')}`
        : '',
    },
    {status: 200},
  )
}
