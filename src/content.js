(() => {
  const { cueAt, tokenize, encodeWav } = GermanSentenceMiner;
  const DEFAULTS = { deck: 'German Mining', audio: true, image: true, pauseOnHover: true };
  let settings = { ...DEFAULTS };
  chrome.storage.sync.get(DEFAULTS).then((s) => { settings = s; });
  chrome.storage.onChanged.addListener((changes) => {
    for (const [key, { newValue }] of Object.entries(changes)) settings[key] = newValue ?? DEFAULTS[key];
  });

  async function ask(type, params = {}) {
    if (!chrome.runtime?.id) throw new Error('german-sentence-miner was updated. Reload this page.');
    const { value, error } = await chrome.runtime.sendMessage({ type, ...params });
    if (error) throw new Error(error);
    return value;
  }

  const el = (tag, className, text = '') => {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const isGerman = (lang) => /^de\b/.test(lang);
  const getVideo = () => document.querySelector('#movie_player video');

  // ---------- subtitles ----------
  const cuesByVideo = new Map();
  let state = { videoId: '', lang: '', ad: false };
  let shown = null;        // cue on screen
  let busy = false;        // a card is being made
  let pausedByHover = false;

  window.addEventListener('message', ({ source, data }) => {
    if (source !== window || data?.tag !== 'german-sentence-miner') return;
    if (data.type === 'captions' && isGerman(data.lang)) {
      const cues = GermanSentenceMiner.parseCaptions(data.body);
      if (cues.length) cuesByVideo.set(data.videoId, cues);
    } else if (data.type === 'state') {
      state = data;
    }
  });

  const root = el('div', 'german-sentence-miner');
  const line = el('div', 'german-sentence-miner-line');
  line.lang = 'de';
  const card = el('div', 'german-sentence-miner-card');
  const toast = el('div', 'german-sentence-miner-toast');
  toast.setAttribute('role', 'status');
  root.append(toast, card, line);
  // Clicks on the subtitles must not reach the player (it would pause or seek).
  for (const type of ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup']) {
    root.addEventListener(type, (e) => e.stopPropagation());
  }

  function tick() {
    const player = document.getElementById('movie_player');
    const video = getVideo();
    const cues = location.pathname === '/watch' && !state.ad && isGerman(state.lang)
      ? cuesByVideo.get(state.videoId) : null;
    document.documentElement.classList.toggle('german-sentence-miner-on', Boolean(cues));
    if (!player || !video || !cues) {
      if (shown) { shown = null; line.replaceChildren(); card.classList.remove('open'); }
      return;
    }
    if (root.parentNode !== player) player.append(root);
    if (busy) return; // keep the mined sentence on screen while recording
    const cue = cueAt(cues, video.currentTime);
    if (cue === shown) return;
    shown = cue;
    card.classList.remove('open');
    line.replaceChildren(...(cue ? renderWords(cue) : []));
  }
  setInterval(tick, 100);

  function renderWords(cue) {
    let pos = 0;
    return tokenize(cue.text).map((token) => {
      const offset = pos;
      pos += token.text.length;
      if (!token.word) return document.createTextNode(token.text);
      const button = el('button', 'german-sentence-miner-word', token.text);
      button.addEventListener('mouseenter', () => openCard(button, token.text));
      button.addEventListener('focus', () => openCard(button, token.text));
      button.addEventListener('click', () => mine(button, GermanSentenceMiner.sentenceAt(cue, offset)));
      return button;
    });
  }

  line.addEventListener('mouseenter', () => {
    const video = getVideo();
    if (busy || !settings.pauseOnHover || !video || video.paused) return;
    video.pause();
    pausedByHover = true;
  });
  line.addEventListener('mouseleave', () => {
    card.classList.remove('open');
    if (busy || !pausedByHover) return;
    pausedByHover = false;
    getVideo()?.play();
  });

  // ---------- dictionary ----------
  const lookups = new Map();
  function lookup(word) {
    if (!lookups.has(word)) {
      const result = findEntry(word);
      lookups.set(word, result);
      result.catch(() => lookups.delete(word));
    }
    return lookups.get(word);
  }

  function readEntry(sections) {
    let lemma = '';
    const senses = [];
    for (const section of sections) {
      for (const { definition } of section.definitions) {
        const doc = new DOMParser().parseFromString(definition, 'text/html');
        doc.querySelectorAll('style, script, ol, ul, dl').forEach((n) => n.remove());
        const text = doc.body.textContent.replace(/\s+/g, ' ').trim();
        if (!text) continue;
        // "past tense of gehen": remember gehen if that is the first thing listed.
        if (!senses.length && !lemma && doc.querySelector('.form-of-definition')) {
          lemma = doc.querySelector('.form-of-definition-link a')?.textContent.trim() || '';
        }
        senses.push({ pos: section.partOfSpeech, text });
      }
    }
    return { lemma, senses };
  }

  async function findEntry(word) {
    const lower = word.toLocaleLowerCase('de');
    const forms = new Set([word, lower, lower[0].toLocaleUpperCase('de') + lower.slice(1)]);
    for (const form of forms) {
      const sections = await ask('define', { word: form });
      if (!sections) continue;
      let headword = form;
      let entry = readEntry(sections);
      if (!entry.senses.length) continue;
      if (entry.lemma && entry.lemma !== form) {
        const base = await ask('define', { word: entry.lemma });
        const baseEntry = base && readEntry(base);
        if (baseEntry?.senses.length) { headword = entry.lemma; entry = baseEntry; }
      }
      const article = entry.senses[0].pos === 'Noun'
        ? await ask('gender', { word: headword }).catch(() => '') : '';
      return { headword, article, senses: entry.senses.slice(0, 4) };
    }
    return { headword: word, article: '', senses: [] };
  }

  const title = (entry) => [entry.article, entry.headword].filter(Boolean).join(' ');

  let hovered = null;
  async function openCard(button, word) {
    if (busy) return;
    hovered = button;
    const fill = (heading, rows, hint) => {
      card.replaceChildren(el('div', 'german-sentence-miner-head', heading), ...rows, el('div', 'german-sentence-miner-hint', hint));
      const area = root.getBoundingClientRect();
      const at = button.getBoundingClientRect();
      const half = card.offsetWidth / 2;
      const x = at.left + at.width / 2 - area.left;
      card.style.left = `${Math.max(half + 8, Math.min(area.width - half - 8, x))}px`;
      card.style.bottom = `${area.bottom - at.top + 8}px`;
    };
    card.classList.add('open');
    fill(word, [], 'Looking up…');
    try {
      const entry = await lookup(word);
      if (hovered !== button) return;
      const rows = entry.senses.map((s) => {
        const row = el('div', 'german-sentence-miner-sense');
        row.append(el('span', 'german-sentence-miner-pos', s.pos), document.createTextNode(s.text));
        return row;
      });
      fill(title(entry), rows, rows.length ? 'Click to add to Anki' : 'Not in the dictionary. Click to add anyway');
    } catch {
      if (hovered === button) fill(word, [], 'Lookup failed. Click to add anyway');
    }
  }

  // ---------- translation ----------
  let translator = null;
  async function translate(text) {
    try {
      if (!('Translator' in self)) throw new Error('no on-device translator');
      const pair = { sourceLanguage: 'de', targetLanguage: 'en' };
      // The first use downloads a language pack; don't hold the card up for it.
      translator ||= Translator.create(pair).catch((e) => { translator = null; throw e; });
      const ready = await Promise.race([translator, sleep(3000)]);
      if (!ready) throw new Error('still downloading');
      return await ready.translate(text);
    } catch {
      return ask('translate', { text });
    }
  }

  // ---------- media ----------
  function toBase64(bytes) {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary);
  }

  function screenshot(video) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.min(640, video.videoWidth);
    canvas.height = Math.round(canvas.width * video.videoHeight / video.videoWidth);
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.8).split(',')[1];
  }

  // Replays the sentence once and records what the video plays.
  async function recordSentence(video, sentence) {
    const rate = video.playbackRate;
    const end = Math.min(sentence.end, video.duration || Infinity);
    video.pause();
    video.playbackRate = 1;
    let recorder;
    try {
      const seeked = new Promise((r) => video.addEventListener('seeked', r, { once: true }));
      video.currentTime = sentence.start;
      await Promise.race([seeked, sleep(5000)]);
      await video.play();
      const tracks = video.captureStream().getAudioTracks();
      if (!tracks.length) throw new Error('This video has no audio to record.');
      recorder = new MediaRecorder(new MediaStream(tracks), { mimeType: 'audio/webm;codecs=opus' });
      const chunks = [];
      recorder.ondataavailable = (e) => chunks.push(e.data);
      const stopped = new Promise((r) => { recorder.onstop = r; });
      recorder.start();
      const deadline = Date.now() + (end - sentence.start) * 1000 + 10000;
      while (video.currentTime < end && !video.ended) {
        if (Date.now() > deadline || (video.paused && !video.ended)) throw new Error('Playback was interrupted.');
        await sleep(30);
      }
      recorder.stop();
      await stopped;
      const compressed = await new Blob(chunks).arrayBuffer();
      const rateHz = 24000; // OfflineAudioContext resamples and mixes to mono
      const decoded = await new OfflineAudioContext(1, 1, rateHz).decodeAudioData(compressed);
      const mix = new OfflineAudioContext(1, decoded.length, rateHz);
      const node = mix.createBufferSource();
      node.buffer = decoded;
      node.connect(mix.destination);
      node.start();
      const mono = (await mix.startRendering()).getChannelData(0);
      return toBase64(encodeWav(mono, rateHz));
    } finally {
      if (recorder?.state === 'recording') recorder.stop();
      video.pause();
      video.playbackRate = rate;
    }
  }

  // ---------- one-click card ----------
  let toastTimer;
  function say(text, { error = false, undo = null, sticky = false } = {}) {
    clearTimeout(toastTimer);
    toast.replaceChildren(document.createTextNode(text));
    toast.className = `german-sentence-miner-toast open${error ? ' error' : ''}`;
    if (undo) {
      const button = el('button', 'german-sentence-miner-undo', 'Undo');
      button.addEventListener('click', undo);
      toast.append(button);
    }
    if (!sticky) toastTimer = setTimeout(() => toast.classList.remove('open'), 6000);
  }

  async function mine(button, sentence) {
    if (busy) return;
    const { tokens, index } = sentence;
    const video = getVideo();
    const videoId = state.videoId;
    const resume = pausedByHover || !video.paused;
    const originalTime = video.currentTime;
    const { deck, audio: wantAudio, image: wantImage } = settings;
    busy = true;
    pausedByHover = false;
    card.classList.remove('open');
    button.classList.add('mining');
    const problems = [];
    const optional = (promise, label) => promise.catch(() => { problems.push(label); return ''; });
    try {
      say('Making card…', { sticky: true });
      video.pause();
      // Started right away: Chrome needs a fresh click to fetch its language pack.
      const translation = optional(translate(sentence.text), 'translation');
      const entry = await lookup(tokens[index].text).catch(() => {
        problems.push('definition');
        return { headword: tokens[index].text, article: '', senses: [] };
      });
      const word = title(entry);
      if (!(await ask('prepare', { deck, word: GermanSentenceMiner.escapeHtml(word) }))) {
        say(`“${word}” is already in ${deck}`);
        return;
      }
      const image = wantImage ? await optional((async () => screenshot(video))(), 'screenshot') : '';
      if (wantAudio) {
        say('Recording the sentence…', { sticky: true });
        // Show everything that goes on the card, not just the clicked line.
        line.replaceChildren(...tokens.map((t, i) =>
          (i === index ? el('span', 'german-sentence-miner-word mining', t.text) : document.createTextNode(t.text))));
      }
      const audio = wantAudio ? await optional(recordSentence(video, sentence), 'audio') : '';
      if (state.videoId !== videoId) throw new Error('The video changed, so no card was made.');

      const esc = (s) => GermanSentenceMiner.escapeHtml(s);
      const link = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&t=${Math.floor(sentence.start)}s`;
      const name = document.title.replace(/^\(\d+\)\s*/, '').replace(/ - YouTube$/, '');
      const noteId = await ask('add', {
        deck, audio, image,
        fields: {
          Word: esc(word),
          Sentence: GermanSentenceMiner.highlight(tokens, index),
          Translation: esc(await translation),
          Definition: entry.senses.map((s) => `<div><i>${esc(s.pos)}</i> ${esc(s.text)}</div>`).join(''),
          Source: `<a href="${esc(link)}">${esc(name)}</a>`,
        },
      });
      const missing = problems.length ? ` (without ${problems.join(', ')})` : '';
      say(`Added “${word}”${missing}`, {
        undo: () => ask('undo', { noteId }).then(
          () => say(`Removed “${word}”`),
          (e) => say(e.message, { error: true })),
      });
    } catch (e) {
      say(e.message, { error: true });
    } finally {
      button.classList.remove('mining');
      busy = false;
      shown = undefined; // redraw the subtitle line
      if (state.videoId === videoId) {
        if (video.currentTime < originalTime) video.currentTime = originalTime;
        if (resume && line.matches(':hover') && settings.pauseOnHover) pausedByHover = true;
        else if (resume) video.play().catch(() => {});
      }
    }
  }
})();
