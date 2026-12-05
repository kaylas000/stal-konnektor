'use strict';

/*
 * Пример приёмника заявок для сайта СТАЛЬКОННЕКТОР.
 * Без зависимостей, Node.js 18+.
 *
 *   TG_TOKEN=123:AA... TG_CHAT=123456789 PORT=8788 ALLOW_ORIGIN=https://example.ru node lead-server-example.js
 *
 * POST /lead  {ts,name,phone,comment,spec,variant,page}
 * Ответ:      {ok:true}
 *
 * Заявки дописываются в leads.jsonl рядом с файлом.
 * Для продакшена: HTTPS, reverse-proxy, ограничение ALLOW_ORIGIN, rate-limit.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT || 8788);
const ALLOW_ORIGIN = process.env.ALLOW_ORIGIN || '*';
const TG_TOKEN = process.env.TG_TOKEN || '';
const TG_CHAT = process.env.TG_CHAT || '';
const LEADS_FILE = process.env.LEADS_FILE || path.join(__dirname, 'leads.jsonl');

function send(res, code, data) {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': ALLOW_ORIGIN,
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  });
  res.end(JSON.stringify(data));
}

async function forwardTelegram(lead) {
  if (!TG_TOKEN || !TG_CHAT) return false;
  const text =
    'НОВАЯ ЗАЯВКА С САЙТА\n\n' +
    'Имя: ' + lead.name + '\n' +
    'Телефон: ' + lead.phone + '\n' +
    'Комментарий: ' + (lead.comment || '—') + '\n' +
    'Вариант: ' + (lead.variant || '—') + '\n\n' +
    (lead.spec || '');
  const res = await fetch('https://api.telegram.org/bot' + TG_TOKEN + '/sendMessage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: TG_CHAT, text: text.slice(0, 3900) }),
  });
  return res.ok;
}

const server = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': ALLOW_ORIGIN,
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
    });
    res.end();
    return;
  }
  if (req.method !== 'POST' || req.url !== '/lead') {
    send(res, 404, { ok: false, error: 'not found' });
    return;
  }

  let body = '';
  let tooBig = false;
  req.on('data', (chunk) => {
    body += chunk;
    if (body.length > 200 * 1024) {
      tooBig = true;
      req.destroy();
    }
  });
  req.on('end', async () => {
    if (tooBig) return;
    let lead;
    try {
      lead = JSON.parse(body);
    } catch (e) {
      send(res, 400, { ok: false, error: 'invalid json' });
      return;
    }
    if (!lead || !lead.name || !lead.phone) {
      send(res, 422, { ok: false, error: 'name and phone are required' });
      return;
    }

    const record = {
      receivedAt: new Date().toISOString(),
      ip: req.socket.remoteAddress,
      name: String(lead.name).slice(0, 200),
      phone: String(lead.phone).slice(0, 60),
      comment: String(lead.comment || '').slice(0, 2000),
      spec: String(lead.spec || '').slice(0, 20000),
      variant: String(lead.variant || '').slice(0, 200),
      page: String(lead.page || '').slice(0, 2000),
      consent: lead.consent ? String(lead.consent).slice(0, 40) : null,
    };

    try {
      fs.appendFileSync(LEADS_FILE, JSON.stringify(record) + '\n', 'utf8');
    } catch (e) {
      console.error('cannot write leads file:', e.message);
    }

    let telegram = false;
    try {
      telegram = await forwardTelegram(record);
    } catch (e) {
      console.error('telegram error:', e.message);
    }

    console.log('lead:', record.name, record.phone, telegram ? '(telegram ok)' : '');
    send(res, 200, { ok: true, telegram });
  });
});

server.listen(PORT, () => {
  console.log('lead server on http://0.0.0.0:' + PORT + ' (POST /lead)');
  console.log('leads file:', LEADS_FILE);
  console.log('telegram:', TG_TOKEN && TG_CHAT ? 'enabled' : 'disabled');
});
