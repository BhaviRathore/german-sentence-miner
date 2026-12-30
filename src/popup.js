const DEFAULTS = { deck: 'German Mining', audio: true, image: true, pauseOnHover: true };
const $ = (id) => document.getElementById(id);

chrome.storage.sync.get(DEFAULTS).then((settings) => {
  for (const [key, value] of Object.entries(settings)) {
    const input = $(key);
    const prop = typeof value === 'boolean' ? 'checked' : 'value';
    input[prop] = value;
    input.addEventListener(prop === 'checked' ? 'change' : 'input', () => {
      chrome.storage.sync.set({ [key]: prop === 'checked' ? input.checked : input.value.trim() || DEFAULTS[key] });
    });
  }
});

chrome.runtime.sendMessage({ type: 'status' }).then(({ value, error }) => {
  $('status').textContent = error || 'Connected to Anki';
  $('status').className = error ? 'bad' : 'ok';
  $('decks').replaceChildren(...(value?.decks || []).map((name) => new Option(name, name)));
});
