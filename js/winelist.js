// "Add wine list": read a pasted message or an attached file and pick out the wines.
// Two readers: the AI one (scan.js readWineList, uses the user's own key) and this
// offline one, which works line by line with simple rules. Both return the same shape:
// [{ producer, name, vintage, region, country, grapes, colour, type, sweet, line, wine }]
// where `wine` is false for lines that are probably not wines (shown unticked).

// ---------------------------------------------------------------- files to text

const TEXT_EXT = /\.(txt|text|md|csv|tsv|rtf|html?|docx|odt)$/i;
export const fileKind = (f) => {
  const n = (f.name || '').toLowerCase();
  if (f.type === 'application/pdf' || n.endsWith('.pdf')) return 'pdf';
  if ((f.type || '').startsWith('image/') || /\.(jpe?g|png|heic|heif|webp|gif)$/.test(n)) return 'image';
  if (TEXT_EXT.test(n) || (f.type || '').startsWith('text/')) return 'text';
  if (n.endsWith('.doc') || n.endsWith('.pages')) return 'old';
  return 'unknown';
};

// Text out of a .txt/.md/.csv/.rtf/.html/.docx/.odt file. Returns null when it can't.
export async function fileToText(file) {
  const n = (file.name || '').toLowerCase();
  if (n.endsWith('.docx')) return docxText(await zipEntry(file, 'word/document.xml'), 'w');
  if (n.endsWith('.odt')) return docxText(await zipEntry(file, 'content.xml'), 'text');
  const raw = await file.text();
  if (n.endsWith('.rtf') || raw.startsWith('{\\rtf')) return rtfText(raw);
  if (/\.html?$/.test(n) || /^\s*<(!doctype|html)/i.test(raw)) {
    const doc = new DOMParser().parseFromString(raw.replace(/<(br|\/p|\/div|\/li|\/tr|\/h\d)\b[^>]*>/gi, '\n$&'), 'text/html');
    return doc.body ? doc.body.textContent : raw;
  }
  return raw;
}

// Minimal zip reader: find one entry through the central directory and inflate it.
async function zipEntry(file, wanted) {
  const buf = new Uint8Array(await file.arrayBuffer());
  const dv = new DataView(buf.buffer);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('This file could not be opened.');
  let p = dv.getUint32(eocd + 16, true);
  const count = dv.getUint16(eocd + 10, true);
  const dec = new TextDecoder();
  for (let k = 0; k < count; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true), size = dv.getUint32(p + 20, true);
    const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nl));
    p += 46 + nl + xl + cl;
    if (name !== wanted) continue;
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    const data = buf.subarray(start, start + size);
    if (method === 0) return dec.decode(data);
    if (method !== 8 || typeof DecompressionStream === 'undefined') throw new Error('This file could not be opened on this device. Copy the text and paste it instead.');
    const out = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return await new Response(out).text();
  }
  throw new Error('No text found in this file.');
}

function docxText(xml, ns) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const paras = ns === 'w' ? doc.getElementsByTagName('w:p') : [...doc.getElementsByTagName('text:p'), ...doc.getElementsByTagName('text:h')];
  const lines = [];
  for (const para of paras) {
    let s = '';
    const walk = (node) => {
      for (const c of node.childNodes) {
        if (c.nodeType === 3) { if (ns !== 'w' || (c.parentNode && c.parentNode.nodeName === 'w:t')) s += c.nodeValue; }
        else if (c.nodeName === 'w:tab' || c.nodeName === 'text:tab') s += '\t';
        else if (c.nodeName === 'w:br' || c.nodeName === 'text:line-break') s += '\n';
        else if (c.nodeName === 'text:s') s += ' ';
        else if (c.nodeName !== 'w:p') walk(c);
      }
    };
    walk(para);
    lines.push(s);
  }
  return lines.join('\n');
}

function rtfText(rtf) {
  return rtf
    .replace(/\\'([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\u(-?\d+)\??/g, (_, n) => String.fromCharCode(n < 0 ? +n + 65536 : +n))
    .replace(/\\(par|line)\b ?/g, '\n').replace(/\\tab\b ?/g, '\t')
    .replace(/\{\\\*[^{}]*\}/g, '').replace(/\{\\(fonttbl|colortbl|stylesheet|info)[\s\S]*?\}\}?/g, '')
    .replace(/\\[a-z]+-?\d* ?/gi, '').replace(/[{}]/g, '');
}

// ---------------------------------------------------------------- offline reader

const RED = 'cabernet|merlot|pinot noir|pinot nero|spätburgunder|syrah|shiraz|grenache|garnacha|tempranillo|sangiovese|nebbiolo|barbera|dolcetto|malbec|zinfandel|primitivo|gamay|carmen[eè]re|mourv[eè]dre|monastrell|cinsault|carignan|cari[ñn]ena|touriga|aglianico|nero d.?avola|montepulciano|corvina|blaufr[äa]nkisch|zweigelt|xinomavro|agiorgitiko|tannat|petit verdot|cabernet franc|pinotage|mencía|mencia|saperavi|kadarka|plavac|öküzgözü|okuzgozu|boğazkere|bogazkere|kalecik karas[ıi]|papaskarası|papaskarasi|karasakız|karalahna|barolo|barbaresco|brunello|chianti|amarone|valpolicella|rioja|ribera del duero|priorat|bordeaux|médoc|medoc|pauillac|margaux|saint-julien|st-julien|saint-émilion|st-emilion|pomerol|pessac|graves rouge|châteauneuf|chateauneuf|côte-rôtie|cote-rotie|hermitage|crozes|cornas|gigondas|vacqueyras|bandol|beaujolais|morgon|fleurie|moulin-à-vent|gevrey|vosne|nuits|chambolle|pommard|volnay|morey|corton|douro|dão|dao|bairrada|taurasi|etna rosso|bolgheri|rosso|tinto|rouge|\\bred\\b|kırmızı|kirmizi';
const WHITE = 'chardonnay|sauvignon blanc|sauvignon|riesling|chenin|sémillon|semillon|viognier|marsanne|roussanne|pinot gris|pinot grigio|grauburgunder|weissburgunder|pinot blanc|gewürztraminer|gewurztraminer|albariño|albarino|alvarinho|grüner|gruner|verdejo|godello|vermentino|fiano|greco|falanghina|garganega|soave|trebbiano|verdicchio|arneis|cortese|gavi|furmint|assyrtiko|malagousia|muscadet|melon de bourgogne|torront[ée]s|aligoté|aligote|silvaner|sylvaner|scheurebe|müller|muller|grillo|catarratto|carricante|encruzado|loureiro|vinho verde|chablis|meursault|puligny|chassagne|montrachet|pouilly|sancerre|vouvray|savennières|condrieu|narince|emir|sultaniye|bornova misketi|vasilaki|kolorko|bianco|blanco|blanc|branco|\\bwhite\\b|beyaz|weiss';
const ROSE = 'rosé|rose\\b|rosado|rosato|pink|\\bblush\\b|provence|tavel|cerasuolo|roze|pembe';
const SPARK = 'champagne|krug|bollinger|taittinger|ruinart|moët|moet|veuve clicquot|pol roger|billecart|dom p[ée]rignon|roederer|cristal|jacquesson|laurent-perrier|crémant|cremant|cava|prosecco|franciacorta|trentodoc|spumante|sekt|\\bbrut\\b|extra brut|brut nature|blanc de blancs|blanc de noirs|pét-nat|pet-nat|pétillant|petillant|mousseux|espumante|sparkling|köpüklü|kopuklu|metodo classico|méthode';
const FORT = '\\bport\\b|porto|tawny|\\blbv\\b|sherry|jerez|fino|manzanilla|amontillado|oloroso|palo cortado|pedro xim[ée]nez|\\bpx\\b|madeira|marsala|banyuls|maury|rutherglen|vin doux naturel';
const SWEET = 'sauternes|yquem|climens|rieussec|suduiraut|barsac|tokaji|tokaj|aszú|aszu|eiswein|icewine|ice wine|beerenauslese|trockenbeerenauslese|\\bba\\b|\\btba\\b|auslese|vin santo|passito|recioto|late harvest|vendange tardive|sélection de grains nobles|sgn|moscato d.asti|muscat de|coteaux du layon|quarts de chaume|bonnezeaux|jurançon moelleux|moelleux|liquoreux|dessert wine|tatlı';
const WORDS = 'château|chateau|domaine|dom\\.|clos|mas |bodega|bodegas|cantina|tenuta|fattoria|azienda|castello|podere|weingut|schloss|quinta|herdade|estate|vineyard|vineyards|winery|cellars|wines\\b|cru\\b|grand cru|premier cru|1er cru|riserva|reserva|gran reserva|crianza|réserve|reserve|cuvée|cuvee|igt|doc\\b|docg|aoc|aop|\\bdo\\b|\\bvdp\\b|gg\\b|grosses gewächs|kabinett|spätlese|smaragd|federspiel|magnum|vintage|şarap|sarap|bağları|baglari|bağcılık|kavaklıdere|kavaklidere|doluca|sevilen|kayra|pamukkale|suvla|chamlija|büyülübağ|buyulubag|urla|vinkara|likya|arcadia|paşaeli|pasaeli|corvus|barbare|gali|kastro tireli|yazgan|selendi|kocabağ|turasan';

const re = (s) => new RegExp(s, 'i');
const R_RED = re(RED), R_WHITE = re(WHITE), R_ROSE = re(ROSE), R_SPARK = re(SPARK), R_FORT = re(FORT), R_SWEET = re(SWEET), R_WORDS = re(WORDS);
const R_YEAR = /(?:^|[\s,(/'’-])((?:19[4-9]\d|20[0-4]\d))(?=$|[\s,).;/-])|\b(N\.?V\.?)\b/;

const CHAT_PREFIX = /^\s*\[?\d{1,2}[./-]\d{1,2}[./-]\d{2,4},?\s+\d{1,2}[:.]\d{2}(?::\d{2})?\s*(?:[AP]M)?\]?\s*(?:-\s*)?(?:[^:]{1,40}:\s*)?/i;
const BULLET = /^\s*(?:[-–—•*·▪►▶✓✔︎➤→◦○●🍷🥂🍾]+|\(?\d{1,2}\s*[.)\]:]|\d{1,2}\s+[-–—]|[a-z][.)]\s)\s*/iu;
const PRICE = /\s*[(\[]?\s*(?:[€$£₺]\s?\d[\d.,]*|\d[\d.,]*\s?(?:€|\$|£|₺|TL|EUR|USD|GBP|tl|lira)\b)\s*(?:\/\s*\w+)?\s*[)\]]?/gi;
const SIZE = /\s*[(\[]?\b(?:\d{2,4}\s?(?:ml|cl)|[01][.,]\d{1,2}\s?(?:l|lt)|1[.,]5\s?l)\b[)\]]?/gi;
const NOT_WINE = /^(hi|hello|hey|dear|merhaba|selam|günaydın|iyi|thanks|thank you|teşekkür|cheers|see you|görüşmek|regards|best|sevgiler|saygılar|tasting|wine list|şarap listesi|menu|menü|program|address|adres|date|tarih|time|saat|price|fiyat|total|toplam|location|konum|dress|please|lütfen|note|not:|ps\b)/i;

const clean = (s) => s.replace(/\s+/g, ' ').replace(/^[\s,;:.\-–—|]+|[\s,;:\-–—|]+$/g, '').trim();

function styleOf(s) {
  s = s.replace(/cabernet[\s-]+sauvignon/gi, 'cabernet');
  if (R_FORT.test(s)) return { colour: R_WHITE.test(s) && !R_RED.test(s) ? 'white' : 'red', type: 'fortified', sweet: false };
  if (R_SPARK.test(s)) return { colour: R_ROSE.test(s) ? 'rose' : 'white', type: 'sparkling', sweet: false };
  if (R_SWEET.test(s)) return { colour: R_RED.test(s) && !R_WHITE.test(s) ? 'red' : 'white', type: 'still', sweet: true };
  if (R_ROSE.test(s)) return { colour: 'rose', type: 'still', sweet: false };
  const red = R_RED.test(s), white = R_WHITE.test(s);
  if (red && !white) return { colour: 'red', type: 'still', sweet: false };
  if (white && !red) return { colour: 'white', type: 'still', sweet: false };
  return { colour: '', type: 'still', sweet: false };
}

// Split one long line that holds several wines ("A; B; C" or "A • B • C").
function splitLines(text) {
  const out = [];
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const parts = raw.split(/\s*(?:;|\s•\s|\s\|\s\|\s|\t{2,})\s*/).filter((x) => x.trim());
    if (parts.length > 2 && parts.every((x) => x.length < 90)) out.push(...parts); else out.push(raw);
  }
  return out;
}

export function parseLocal(text) {
  const rows = [];
  for (let line of splitLines(text || '')) {
    line = line.replace(CHAT_PREFIX, '');
    line = line.replace(/https?:\/\/\S+|\S+@\S+\.\S+/g, ' ');
    let s = line.replace(/[*_~`]+/g, ' ');
    s = s.replace(BULLET, '').replace(BULLET, '');
    s = s.replace(PRICE, ' ').replace(SIZE, ' ');
    s = clean(s);
    if (s.length < 3 || !/\p{L}{2}/u.test(s)) continue;
    if (/^\d{1,2}[:.]\d{2}\b/.test(s) || /^\(?\d{1,2}[./]\d{1,2}([./]\d{2,4})?\)?$/.test(s)) continue;
    const words = s.split(' ').length;
    const ym = s.match(R_YEAR);
    const signal = !!ym || R_WORDS.test(s) || R_RED.test(s) || R_WHITE.test(s) || R_ROSE.test(s) || R_SPARK.test(s) || R_FORT.test(s) || R_SWEET.test(s);
    const chatty = NOT_WINE.test(s) || /[?!]\s*$/.test(s) || words > 16 || s.length > 140 || /:\s*$/.test(s);
    let vintage = '';
    let rest = s;
    if (ym) {
      vintage = ym[1] || 'NV';
      rest = clean(s.replace(ym[0], (m) => m.replace(ym[1] || ym[2], ' ')).replace(/\(\s*\)/g, ' '));
    }
    let producer = '', name = rest;
    const dash = rest.split(/\s+[-–—|]\s+|\s*\/\/\s*/).map(clean).filter(Boolean);
    if (dash.length >= 2) { producer = dash[0]; name = dash.slice(1).join(' · '); }
    rows.push({ producer, name, vintage, region: '', country: '', grapes: '', ...styleOf(s), line: s, wine: signal && !chatty });
  }
  // A short list with no signals at all (e.g. names only): treat plain short lines as wines.
  if (rows.length && !rows.some((r) => r.wine)) for (const r of rows) r.wine = r.line.split(' ').length <= 10 && !NOT_WINE.test(r.line) && !/[?!]\s*$/.test(r.line);
  return rows;
}
