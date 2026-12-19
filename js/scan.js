// AI label reading with Claude's vision model, called straight from the browser.
// The API key is the user's own, stored only on this device (IndexedDB kv 'apiKey'),
// and never included in backups.

import { compressImage } from './db.js';

const API = 'https://api.anthropic.com/v1/messages';
export const SCAN_MODEL = 'claude-opus-5-5';

const FIELDS = ['producer', 'name', 'vintage', 'region', 'country', 'grapes', 'abv'];

const SCHEMA = {
  type: 'object',
  properties: {
    producer: { type: 'string', description: 'Winery, domaine, château or producer name' },
    name: { type: 'string', description: 'Wine or cuvée name, including classification such as 1er Cru, Riserva, Spätlese' },
    vintage: { type: 'string', description: 'Four-digit vintage year, or NV for non-vintage, or empty' },
    region: { type: 'string', description: 'Appellation or region, most specific first, e.g. "Puligny-Montrachet, Burgundy"' },
    country: { type: 'string' },
    grapes: { type: 'string', description: 'Grape varieties, comma separated. Only if printed on the label or certain from the appellation rules' },
    abv: { type: 'string', description: 'Alcohol percentage as a number, e.g. "13.5", or empty' },
    colour: { type: 'string', enum: ['white', 'rose', 'red', ''] },
    type: { type: 'string', enum: ['still', 'sparkling', 'fortified', ''] },
    sweet: { type: 'boolean', description: 'True only for clearly sweet styles (Sauternes, Tokaji Aszú, Auslese and sweeter, ice wine)' },
    drink_from: { type: 'integer', description: 'Estimated first year of the drinking window, 0 if unknown' },
    drink_to: { type: 'integer', description: 'Estimated last year of the drinking window, 0 if unknown' },
    uncertain: { type: 'array', items: { type: 'string' }, description: 'Names of the fields above you are not sure about' },
  },
  required: ['producer', 'name', 'vintage', 'region', 'country', 'grapes', 'abv', 'colour', 'type', 'sweet', 'drink_from', 'drink_to', 'uncertain'],
  additionalProperties: false,
};

const PROMPT = `This is a photo of a wine label. Read it and fill in the fields.
Use only what the label shows, plus what follows with certainty from the appellation (for example Chablis is Chardonnay, Barolo is Nebbiolo).
Leave a field as an empty string when you cannot read or infer it. Do not guess producers or vintages.
Estimate the drinking window from the style, appellation and vintage; use 0 when there is no sensible estimate.
List in "uncertain" every field you filled but are not sure about.`;

function headers(key, beta) {
  const h = {
    'content-type': 'application/json',
    'x-api-key': key,
    'anthropic-version': '2023-06-01',
    'anthropic-dangerous-direct-browser-access': 'true',
  };
  if (beta) h['anthropic-beta'] = 'server-side-fallback-2026-07-01';
  return h;
}

async function blobToBase64(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return btoa(s);
}

async function errorText(res) {
  try { const j = await res.json(); return (j.error && j.error.message) || res.statusText; } catch (e) { return res.statusText; }
}

// Returns { fields: {producer, name, ...}, colour, type, sweet, drinkFrom, drinkTo, uncertain: [] }
export async function scanLabel(blob, key) {
  if (!key) throw new Error('Add your Anthropic API key in Settings first.');
  const img = await compressImage(blob, 1200, 0.85);
  const data = await blobToBase64(img);
  const body = {
    model: SCAN_MODEL,
    max_tokens: 4000,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
    messages: [{
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: img.type || 'image/jpeg', data } },
        { type: 'text', text: PROMPT },
      ],
    }],
  };
  const out = await callClaude(body, key, 'Label scan');
  const fields = {};
  for (const k of FIELDS) if (typeof out[k] === 'string' && out[k].trim()) fields[k] = out[k].trim();
  return {
    fields,
    colour: out.colour || '',
    type: out.type || '',
    sweet: !!out.sweet,
    drinkFrom: out.drink_from > 1900 ? out.drink_from : null,
    drinkTo: out.drink_to > 1900 ? out.drink_to : null,
    uncertain: Array.isArray(out.uncertain) ? out.uncertain : [],
  };
}

// Sends one request (with server-side fallback when available) and returns the parsed JSON answer.
async function callClaude(body, key, what) {
  let res = await fetch(API, { method: 'POST', headers: headers(key, true), body: JSON.stringify({ ...body, fallbacks: 'default' }) });
  if (res.status === 400) {
    const msg = await errorText(res.clone());
    if (/fallback|beta/i.test(msg)) res = await fetch(API, { method: 'POST', headers: headers(key, false), body: JSON.stringify(body) });
  }
  if (res.status === 401) throw new Error('Anthropic rejected the API key. In Settings, check it is an active key from console.anthropic.com.');
  if (res.status === 429) throw new Error('Too many requests right now. Try again in a minute.');
  if (!res.ok) throw new Error(`${what} failed: ${await errorText(res)}`);
  const msg = await res.json();
  if (msg.stop_reason === 'refusal') throw new Error(`${what}: the AI could not read this. Please type the details.`);
  const text = (msg.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  try { return JSON.parse(text); } catch (e) { throw new Error(`${what} returned an unreadable answer. Try again.`); }
}

// ---------------------------------------------------------------- wine list
const LIST_SCHEMA = {
  type: 'object',
  properties: {
    wines: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          producer: { type: 'string', description: 'Winery, domaine, château or producer, or empty' },
          name: { type: 'string', description: 'Wine or cuvée name incl. appellation/classification; if only one name is given put it here' },
          vintage: { type: 'string', description: 'Four-digit year, NV, or empty' },
          region: { type: 'string' },
          country: { type: 'string' },
          grapes: { type: 'string', description: 'Only if written or certain from the appellation' },
          colour: { type: 'string', enum: ['white', 'rose', 'red', ''] },
          type: { type: 'string', enum: ['still', 'sparkling', 'fortified', ''] },
          sweet: { type: 'boolean' },
          line: { type: 'string', description: 'The original text of this wine, as written' },
        },
        required: ['producer', 'name', 'vintage', 'region', 'country', 'grapes', 'colour', 'type', 'sweet', 'line'],
        additionalProperties: false,
      },
    },
  },
  required: ['wines'],
  additionalProperties: false,
};

const LIST_PROMPT = `Below is a wine list for a tasting, probably sent as a message, document or photo. It may contain unrelated text: greetings, times, addresses, prices, food, names of people.
Find every wine that will be tasted and return them in the order they appear. One entry per wine; skip duplicates of the same wine and anything that is not a wine.
Split each into producer and wine name where you can; keep the spelling as written (including Turkish and other accented letters). Do not invent producers, vintages or regions that are not written, except country, region, grapes and colour that follow with certainty (e.g. Barolo is a red Nebbiolo from Piedmont, Italy).`;

// source: { text } or { file: Blob, kind: 'pdf' | 'image' }. Returns rows like winelist.parseLocal.
export async function readWineList(source, key) {
  if (!key) throw new Error('Add your Anthropic API key in Settings first.');
  const content = [];
  if (source.file && source.kind === 'pdf') {
    content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: await blobToBase64(source.file) } });
  } else if (source.file && source.kind === 'image') {
    const img = await compressImage(source.file, 1800, 0.85);
    content.push({ type: 'image', source: { type: 'base64', media_type: img.type || 'image/jpeg', data: await blobToBase64(img) } });
  }
  content.push({ type: 'text', text: LIST_PROMPT + (source.text ? `\n\n<list>\n${source.text}\n</list>` : '') });
  const body = {
    model: SCAN_MODEL,
    max_tokens: 16000,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: LIST_SCHEMA } },
    messages: [{ role: 'user', content }],
  };
  const out = await callClaude(body, key, 'Reading the list');
  const t = (v) => (typeof v === 'string' ? v.trim() : '');
  return (out.wines || []).map((w) => ({
    producer: t(w.producer), name: t(w.name), vintage: t(w.vintage), region: t(w.region), country: t(w.country), grapes: t(w.grapes),
    colour: w.colour || '', type: w.type || 'still', sweet: !!w.sweet, line: t(w.line), wine: true,
  })).filter((w) => w.producer || w.name);
}

// Cheap check that a key works: list one model (no tokens used).
export async function testKey(key) {
  const res = await fetch('https://api.anthropic.com/v1/models?limit=1', { headers: headers(key, false) });
  if (res.status === 401) throw new Error('Anthropic rejected this key. It may be mistyped, deleted, or from another service. Make a new one at console.anthropic.com.');
  if (!res.ok) throw new Error(await errorText(res));
  return true;
}
