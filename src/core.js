// Pure helpers: no DOM or extension APIs, so they can be tested in Node.
const GermanSentenceMiner = {
  // YouTube "json3" subtitles -> [{ start, end, text, words }], times in seconds.
  // Every word gets its own start time: automatic subtitles provide it, for
  // hand-written ones it is estimated from the word's position in the line.
  parseCaptions(body) {
    let data;
    try { data = JSON.parse(body); } catch { return []; }
    const cues = (data.events || [])
      .filter((e) => e.segs)
      .map((e) => {
        const start = e.tStartMs / 1000;
        const end = (e.tStartMs + (e.dDurationMs || 0)) / 1000;
        const segs = [];
        let raw = '';
        for (const s of e.segs) {
          segs.push({ at: raw.length, time: start + (s.tOffsetMs || 0) / 1000, speaker: Boolean(s.isSpeakerChange) });
          raw += s.utf8 || '';
        }
        const timed = e.segs.some((s) => s.tOffsetMs);
        const words = [...raw.matchAll(/\S+/g)].map((m) => {
          const i = segs.findLastIndex((s) => s.at <= m.index);
          const next = segs[i + 1] || { at: raw.length, time: Math.max(end, segs[i].time) };
          const share = (m.index - segs[i].at) / (next.at - segs[i].at || 1);
          return {
            text: m[0],
            start: timed ? segs[i].time : start + (end - start) * (m.index / raw.length),
            exact: timed && share < 0.5,
            speaker: segs.some((s) => s.speaker && s.at <= m.index && !raw.slice(s.at, m.index).trim()),
          };
        });
        return { start, end, words };
      })
      .filter((c) => c.words.length)
      .sort((x, y) => x.start - y.start);

    // Two cues at the same moment are two lines of one subtitle.
    const merged = [];
    for (const cue of cues) {
      const prev = merged[merged.length - 1];
      if (prev && Math.abs(prev.start - cue.start) < 0.05) {
        prev.words.push(...cue.words);
        prev.end = Math.max(prev.end, cue.end);
      } else merged.push(cue);
    }
    // Auto-generated cues overlap the following one; cut them where it starts.
    merged.forEach((cue, i) => {
      if (merged[i + 1]) cue.end = Math.min(cue.end, merged[i + 1].start);
      cue.text = cue.words.map((w) => w.text).join(' ');
      cue.words[0].first = true;
    });
    this.markSentences(merged);
    return merged;
  },

  // Gives every word an end time and a reference to the sentence it belongs to:
  // { words, start, end }.
  markSentences(cues) {
    const words = cues.flatMap((c) => c.words);
    cues.forEach((cue) => cue.words.forEach((w, i) => {
      const next = cue.words[i + 1];
      // A timed word doesn't last until the next one if there is a pause.
      const spoken = w.start + 0.4 + 0.07 * w.text.length;
      w.end = w.exact ? spoken : next ? next.start : cue.end;
    }));
    words.forEach((w, i) => {
      if (words[i + 1]) w.end = Math.max(w.start, Math.min(w.end, words[i + 1].start));
    });

    const stops = words.filter((w) => /[.!?…]["'“”»«)]*$/.test(w.text)).length;
    const punctuated = stops / words.length > 0.02;
    const maxPause = punctuated ? 3 : 0.8;
    const maxLength = punctuated ? 40 : 12;

    const finish = (list) => {
      // No punctuation to go by: split overlong stretches at their longest pause.
      if (list.length > 1 && list[list.length - 1].end - list[0].start > maxLength) {
        let cut = 1;
        for (let i = 1; i < list.length; i++) {
          const pause = (k) => list[k].start - list[k - 1].end;
          const nearer = Math.abs(i - list.length / 2) < Math.abs(cut - list.length / 2);
          if (pause(i) > pause(cut) + 0.01 || (Math.abs(pause(i) - pause(cut)) <= 0.01 && nearer)) cut = i;
        }
        finish(list.slice(0, cut));
        finish(list.slice(cut));
        return;
      }
      const sentence = { words: list, start: list[0].start, end: list[list.length - 1].end };
      list.forEach((w) => { w.sentence = sentence; });
    };

    let current = [];
    words.forEach((w, i) => {
      current.push(w);
      const next = words[i + 1];
      if (!next || next.start - w.end > maxPause || this.endsSentence(w, next)) {
        finish(current);
        current = [];
      }
    });
  },

  endsSentence(word, next) {
    const text = word.text;
    if (next.speaker || next.text.startsWith('>>')) return true;
    if (next.text.startsWith('[') || text.endsWith(']')) return true; // [Musik]
    if (next.first && /^[-–—](\p{Lu}|$)/u.test(next.text)) return true; // "- Ja, klar."
    if (!/[.!?…]["'“”»«)]*$/.test(text)) return false;
    if (/^["'„“»«(]*\p{Ll}/u.test(next.text)) return false; // „Was?“ fragte sie
    if (/^\d{1,2}\.$/.test(text)) return false; // 3. Mai
    if (/^\(?(\p{L}\.)+$/u.test(text)) return false; // z. B., d.h.
    return !/^\(?(Dr|Prof|Hr|Fr|Nr|St|Str|ca|bzw|evtl|ggf|inkl|Mio|Mrd|vgl|sog|Abs|Art|Bd)\.$/i.test(text);
  },

  // The whole sentence around the word at `offset` in cue.text, however many
  // subtitle lines it spans: { tokens, index, text, start, end }.
  sentenceAt(cue, offset) {
    let at = 0;
    const word = cue.words.find((w) => {
      if (offset < at + w.text.length) return true;
      at += w.text.length + 1;
      return false;
    });
    const { words, start, end } = word.sentence;
    const before = words.slice(0, words.indexOf(word)).reduce((n, w) => n + w.text.length + 1, 0);
    const full = words.map((w) => w.text).join(' ');
    const lead = full.match(/^(?:>>|[-–—])?\s*/)[0].length; // speaker marks
    const text = full.slice(lead);
    const target = before + offset - at - lead;
    const tokens = this.tokenize(text);
    let pos = 0;
    const index = tokens.findIndex((t) => (pos += t.text.length) > target);
    // Estimated times get more room so that no syllable is cut off.
    const last = words[words.length - 1];
    return {
      tokens, index, text,
      start: Math.max(0, start - (words[0].exact || words[0].first ? 0.15 : 0.4)),
      end: end + (last.exact ? 0.2 : 0.4),
    };
  },

  cueAt(cues, time) {
    return cues.find((c) => time >= c.start && time < c.end) || null;
  },

  // "Hallo, Welt!" -> [{text:"Hallo",word:true},{text:", ",word:false},...]
  tokenize(text) {
    const tokens = [];
    let pos = 0;
    for (const m of text.matchAll(/[\p{L}\p{M}]+(?:[-'’][\p{L}\p{M}]+)*/gu)) {
      if (m.index > pos) tokens.push({ text: text.slice(pos, m.index), word: false });
      tokens.push({ text: m[0], word: true });
      pos = m.index + m[0].length;
    }
    if (pos < text.length) tokens.push({ text: text.slice(pos), word: false });
    return tokens;
  },

  escapeHtml(s) {
    return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  },

  // Sentence as HTML, with the token at `index` in bold.
  highlight(tokens, index) {
    return tokens
      .map((t, i) => (i === index ? `<b>${this.escapeHtml(t.text)}</b>` : this.escapeHtml(t.text)))
      .join('');
  },

  // Mono Float32 samples -> 16-bit WAV bytes.
  encodeWav(samples, rate) {
    const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
    const ascii = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
    ascii(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); ascii(8, 'WAVEfmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    ascii(36, 'data'); view.setUint32(40, samples.length * 2, true);
    samples.forEach((s, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true));
    return new Uint8Array(view.buffer);
  },
};
if (typeof module !== 'undefined') module.exports = GermanSentenceMiner;
