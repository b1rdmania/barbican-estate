// Fetch Thomas Michael (thomasmichael.co.uk) Barbican Estate listings, lettings and sales,
// into data/thomasmichael-<theirId>.json (one file per listing).
// Usage: node fetchers/thomasmichael.mjs
// How: the site moved to Alto/EaPow in late 2026 (server-rendered). /properties-for-sale and
// /properties-to-let list everything, twelve a page. Each detail page is parsed for the rest.
// Plain fetch, sequential, ~30 requests. No browser needed.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const BASE = 'https://www.thomasmichael.co.uk';
const PHONE = '020 7060 0450';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(path) {
  await sleep(400);
  const res = await fetch(BASE + path, { headers: { 'user-agent': UA } });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.text();
}

const BLOCKS = ['Cromwell Tower', 'Shakespeare Tower', 'Lauderdale Tower', 'Andrewes House', 'Ben Jonson House',
  'Breton House', 'Bryer Court', 'Bunyan Court', 'Defoe House', 'Frobisher Crescent', 'Gilbert House',
  'Mountjoy House', 'Speed House', 'Thomas More House', 'Willoughby House', 'Seddon House', 'Wallside',
  'Lambert Jones Mews', 'The Postern', 'Brandon Mews', 'John Trundle Court'];

const decode = (s) => s
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
  .replace(/&pound;/g, '£').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&rsquo;|&lsquo;/g, "'")
  .replace(/&rdquo;|&ldquo;/g, '"').replace(/&ndash;/g, '–').replace(/&mdash;/g, '—').replace(/&quot;/g, '"')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const text = (s) => decode(s.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const money = (n) => '£' + Math.round(n).toLocaleString('en-GB');

// 1. Every listing, with its public path. The lists page in twelves (?start=12).
const listings = new Map();
for (const [channel, path] of [['sales', '/properties-for-sale'], ['lettings', '/properties-to-let']]) {
  for (let start = 0; start < 600; start += 12) {
    const page = await get(start ? `${path}?start=${start}` : path);
    const before = listings.size;
    for (const m of page.matchAll(new RegExp(`href="(${path}/property/(\\d+)-[^"]*)"`, 'g'))) listings.set(m[2], { id: m[2], path: m[1], channel });
    if (listings.size === before || !page.includes(`start=${start + 12}`)) break;
  }
}
console.log(`${listings.size} listings on the site`);
if (!listings.size) throw new Error('no listings found: has the site changed?');

// 2. Detail pages.
mkdirSync('data', { recursive: true });
const counts = { lettings: 0, sales: 0 };
for (const l of listings.values()) {
  const html = await get(l.path);
  const h1 = html.match(/<h1>([\s\S]*?)<\/h1>/)?.[1] ?? '';
  const h2 = text(h1.split('<small')[0]);
  const desc = html.match(/eapow-desc-wrapper">([\s\S]*?)<\/div>/)?.[1].replace(/<hr\s*\/?>/g, '') ?? '';
  const descText = text(desc);
  const lead = descText.slice(0, 400);
  // Photo names carry the agent's own reference (TM228-1.jpg). Use it, so a flat keeps its page address.
  const slides = [...html.matchAll(/imageTitle">([^<]*)<\/div>\s*<img src="([^"]+)"/g)].map((m) => [m[1], m[2]]);
  const ref = slides.map(([t]) => t.match(/^(TML?\d+)-/i)?.[1]).find(Boolean) || l.id;
  const file = `thomasmichael-${ref.toLowerCase()}`;
  const old = existsSync(`data/${file}.json`) ? JSON.parse(readFileSync(`data/${file}.json`, 'utf8')) : null;
  // The new site shortens descriptions, so a block we already knew beats one mentioned in passing.
  const named = (t) => BLOCKS.find((b) => new RegExp(`\\b${b}\\b`, 'i').test(t));
  const block = BLOCKS.find((b) => b === old?.road_name) || named(lead) || named(descText);
  const pcFull = (h2 + ' ' + descText).match(/\bEC2Y\s?(\d[A-Z]{2})\b/i);
  const postcode = pcFull ? `EC2Y ${pcFull[1].toUpperCase()}` : (/EC2Y/i.test(h2) ? 'EC2Y' : (h2.match(/\b[A-Z]{1,2}\d[A-Z\d]?\b/)?.[0] ?? ''));
  const barbican = /^EC2Y 8/.test(postcode) || /barbican/i.test(h2 + ' ' + l.path) || (block && BLOCKS.includes(block) && lead.toLowerCase().includes(block.toLowerCase()));
  if (!barbican) { console.log(`skip ${l.id}: ${h2}`); continue; }

  const area = postcode || old?.postcode || 'EC2Y';

  // Status and price.
  const status = (text(html.match(/eapow-bannertopright"><img[^>]*alt="([^"]*)"/)?.[1] ?? '') || 'Available').replace(/^Agreement Signed$/i, 'Let Agreed');
  const h3 = text(h1.match(/<small[^>]*>([\s\S]*?)<\/small>/)?.[1] ?? '');
  let price = '', priceValue = '', tenure = '';
  const amount = parseFloat((h3.match(/£\s?([\d,]+(?:\.\d+)?)/)?.[1] ?? '').replace(/,/g, ''));
  if (l.channel === 'lettings' && amount) {
    if (/pw/i.test(h3)) { const pcm = amount * 52 / 12; price = `£${amount}pw (${money(pcm)}pcm)`; priceValue = String(Math.round(pcm)); }
    else { price = `${money(amount)}pcm`; priceValue = String(Math.round(amount)); }
  } else if (amount) { price = money(amount); priceValue = String(Math.round(amount)); }
  tenure = descText.match(/\b(Leasehold|Share of Freehold|Freehold)\b/i)?.[1] ?? old?.tenure ?? '';

  // Photos in the agent's order (the page sorts them 1, 10, 11, 2).
  const num = (t) => +(t.match(/-(\d+)\.\w+$/)?.[1] ?? 999);
  const url = (u) => decode(u).replace(/\[/g, '%5B').replace(/\]/g, '%5D');
  const photos = [...new Set(slides.sort((a, b) => num(a[0]) - num(b[0])).map(([, u]) => url(u)))];
  const floorplans = [...new Set([...html.matchAll(/src="(https:[^"]*\/Floorplan\/[^"]+\.(?:jpe?g|png|gif|webp))"/gi)].map((m) => url(m[1])))];
  const icon = (n) => html.match(new RegExp(`fa-${n}"[^>]*></i>\\s*<span class="IconNum">(\\d+)`))?.[1] ?? '';
  const map = html.match(/lat: "([\d.-]+)",\s*lon: "([\d.-]+)"/);

  // Description as simple HTML.
  const clean = decode(desc).replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .split(/<b>Viewing<\/b>/)[0]
    .replace(/<(\/?)p\b[^>]*>/gi, '<$1p>').replace(/<(?!\/?(p|br|b)\b)[^>]+>/gi, '')
    .replace(/<br\s*\/?>/gi, '<br>').replace(/\s*\n\s*/g, ' ').replace(/(<br>\s*){3,}/g, '<br><br>').trim();

  const building = block ?? '';
  const display_address = [building, 'Barbican', 'London'].filter(Boolean).join(', ');
  const features = [...(html.match(/<ul id="starItem">([\s\S]*?)<\/ul>/)?.[1] ?? '').matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => text(m[1]));
  const furn = descText.match(/\b(Unfurnished|Furnished|Part[- ]furnished)\b/i)?.[1];
  if (furn) features.push(furn[0].toUpperCase() + furn.slice(1).toLowerCase());
  const tax = descText.match(/Council tax[^.]*?Band ([A-H])/i)?.[1];
  if (tax) features.push(`Council tax band ${tax}`);
  const sqft = descText.match(/\(?(\d[\d,]*)\s*sq\.?\s*ft/i)?.[1];
  if (sqft) features.push(`${sqft} sq ft`);
  const typ = descText.match(/\bType ([A-Z]?\d+[A-Z]?)\b/)?.[1] ?? old?.features?.map((x) => x.match(/^Barbican flat type (.+)/)?.[1]).find(Boolean);
  if (typ) features.push(`Barbican flat type ${typ}`);

  const out = {
    property_id: file, agency_name: 'Thomas Michael', channel: l.channel, status,
    display_address, road_name: building || 'Barbican', postcode: area,
    lat: map ? +map[1] : old?.lat ?? null, lng: map ? +map[2] : old?.lng ?? null,
    price, price_value: priceValue,
    bedrooms: icon('bed') || old?.bedrooms || (/\bstudio\b/i.test(lead) ? '0' : ''), bathrooms: icon('bath'), reception_rooms: icon('couch'),
    photos, floorplans, epcs: [], features, description_html: clean,
    contact_telephone: PHONE, source_url: BASE + l.path, tenure, fetched_at: new Date().toISOString(),
  };
  writeFileSync(`data/${file}.json`, JSON.stringify(out, null, 2));
  counts[l.channel]++;
  console.log(`${file}: ${display_address} | ${postcode} | ${price} | ${status} | ${out.bedrooms}bd | ${photos.length} photos`);
}
console.log(`wrote ${counts.lettings} lettings, ${counts.sales} sales`);
