// Network side: AnkiConnect, Wiktionary and the fallback translator.
const ANKI_URL = 'http://127.0.0.1:8765';
const MODEL = 'german-sentence-miner';
const FIELDS = ['Word', 'Sentence', 'Translation', 'Definition', 'Audio', 'Image', 'Source'];

async function anki(action, params = {}) {
  let res;
  try {
    res = await fetch(ANKI_URL, {
      method: 'POST',
      body: JSON.stringify({ action, version: 6, params }),
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new Error('Can’t reach Anki. Is it open, with the AnkiConnect add-on installed?');
  }
  if (!res.ok) throw new Error(`AnkiConnect refused the request (${res.status}).`);
  const { result, error } = await res.json();
  if (error) throw new Error(error);
  return result;
}

const CSS = `.card { font: 22px/1.5 system-ui, sans-serif; text-align: center; max-width: 640px; margin: 0 auto; padding: 16px; }
.word { font-size: 34px; font-weight: 700; }
.sentence b { color: #0b7a75; }
.nightMode .sentence b { color: #5fd0c5; }
.definition { font-size: 18px; text-align: left; margin: 16px auto; }
.translation { opacity: .75; }
.source { font-size: 13px; }
img { max-width: 100%; border-radius: 8px; }`;

async function ensureSetup(deck) {
  await anki('createDeck', { deck });
  if ((await anki('modelNames')).includes(MODEL)) return;
  await anki('createModel', {
    modelName: MODEL,
    inOrderFields: FIELDS,
    css: CSS,
    cardTemplates: [{
      Name: 'Recognise',
      Front: '<div class="word">{{Word}}</div>\n<p class="sentence">{{Sentence}}</p>',
      Back: '{{FrontSide}}\n<hr id="answer">\n{{Audio}}\n<div class="definition">{{Definition}}</div>\n<p class="translation">{{Translation}}</p>\n{{Image}}\n<p class="source">{{Source}}</p>',
    }],
  });
}

const noteFor = (deck, fields) => ({
  deckName: deck,
  modelName: MODEL,
  fields,
  tags: ['german-sentence-miner', 'youtube'],
  options: { allowDuplicate: false, duplicateScope: 'deck' },
});

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Lookup failed (${res.status})`);
  return res.json();
}

const handlers = {
  async status() {
    return { version: await anki('version'), decks: await anki('deckNames') };
  },

  // Creates deck and note type if needed; false means the word is already there.
  async prepare({ deck, word }) {
    await ensureSetup(deck);
    const [ok] = await anki('canAddNotes', { notes: [noteFor(deck, { Word: word })] });
    return ok;
  },

  async add({ deck, fields, audio, image }) {
    const note = noteFor(deck, fields);
    const name = `german-sentence-miner_${Date.now()}`;
    if (audio) note.audio = [{ data: audio, filename: `${name}.wav`, fields: ['Audio'] }];
    if (image) note.picture = [{ data: image, filename: `${name}.jpg`, fields: ['Image'] }];
    return anki('addNote', { note });
  },

  async undo({ noteId }) {
    await anki('deleteNotes', { notes: [noteId] });
  },

  // Raw German entries; the content script turns their HTML into text.
  async define({ word }) {
    const data = await getJson(
      `https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(word)}`);
    return data?.de || null;
  },

  async gender({ word }) {
    const res = await fetch(
      `https://de.wiktionary.org/w/index.php?action=raw&title=${encodeURIComponent(word)}`,
      { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return '';
    const heading = (await res.text()).match(/\{\{Wortart\|Substantiv\|Deutsch\}\}[^=\n]*/)?.[0] || '';
    const articles = { m: 'der', f: 'die', n: 'das' };
    const found = [...heading.matchAll(/\{\{([mfn]+)\}\}/g)].flatMap((m) => [...m[1]]);
    return [...new Set(found)].map((g) => articles[g]).join('/');
  },

  async translate({ text }) {
    const data = await getJson(
      `https://api.mymemory.translated.net/get?langpair=de|en&q=${encodeURIComponent(text)}`);
    if (Number(data?.responseStatus) !== 200 || data.quotaFinished) throw new Error('Translation unavailable');
    // The top match is often a mislabelled crowd entry, so go by quality score.
    const [best] = (data.matches || [])
      .filter((m) => m.match >= 0.85)
      .sort((x, y) => y.quality - x.quality || y.match - x.match);
    return (best?.translation || data.responseData.translatedText).trim();
  },
};

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  const handler = Object.hasOwn(handlers, msg.type) && handlers[msg.type];
  if (!handler) return false;
  handler(msg).then(
    (value) => reply({ value }),
    (error) => reply({ error: error.message }),
  );
  return true;
});
