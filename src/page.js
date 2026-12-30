// Runs in YouTube's own JS world. It passes on the subtitle files the player
// downloads, and reports which subtitle track is currently showing.
(() => {
  const TAG = 'german-sentence-miner';
  const send = (msg) => window.postMessage({ tag: TAG, ...msg }, location.origin);

  function handleTimedText(rawUrl, body) {
    try {
      const url = new URL(rawUrl, location.href);
      if (url.pathname !== '/api/timedtext' || !body) return;
      send({
        type: 'captions',
        videoId: url.searchParams.get('v'),
        lang: url.searchParams.get('tlang') || url.searchParams.get('lang') || '',
        body,
      });
    } catch { /* never break the player */ }
  }
  const isTimedText = (url) => String(url).includes('/api/timedtext');

  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    if (isTimedText(url)) {
      this.addEventListener('load', () => {
        const body = this.responseType === '' || this.responseType === 'text'
          ? this.responseText
          : this.responseType === 'json' ? JSON.stringify(this.response) : '';
        handleTimedText(url, body);
      });
    }
    return open.call(this, method, url, ...rest);
  };

  const realFetch = window.fetch;
  window.fetch = function (input, init) {
    const result = realFetch.call(this, input, init);
    const url = input instanceof Request ? input.url : input;
    if (isTimedText(url)) {
      result.then((r) => r.clone().text()).then((t) => handleTimedText(url, t)).catch(() => {});
    }
    return result;
  };

  // Turn German subtitles on once per video, but only if the video is in German.
  let autoTried = '';
  function autoEnable(player, videoId) {
    if (autoTried === videoId) return;
    const response = player.getPlayerResponse?.();
    if (response?.videoDetails?.videoId !== videoId) return;
    const tracks = response.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
    const german = tracks.filter((t) => t.languageCode?.startsWith('de'));
    const spoken = tracks.find((t) => t.kind === 'asr');
    const isGerman = spoken ? spoken.languageCode.startsWith('de') : german.length === tracks.length;
    if (!german.length || !isGerman) { autoTried = videoId; return; }

    player.loadModule?.('captions');
    const available = player.getOption?.('captions', 'tracklist', { includeAsr: true }) || [];
    const choices = available.filter((t) => t.languageCode?.startsWith('de'));
    if (!choices.length) return; // module still loading, retry on next tick
    autoTried = videoId;
    player.setOption('captions', 'track', choices.find((t) => t.kind !== 'asr') || choices[0]);
  }

  let last = '';
  setInterval(() => {
    const player = document.getElementById('movie_player');
    if (location.pathname !== '/watch' || !player?.getVideoData) return;
    try {
      const videoId = player.getVideoData().video_id;
      const ad = player.classList.contains('ad-showing');
      if (videoId && !ad) autoEnable(player, videoId);
      const track = player.getOption?.('captions', 'track') || {};
      const ccOn = document.querySelector('.ytp-subtitles-button')?.getAttribute('aria-pressed') !== 'false';
      const lang = ccOn ? track.translationLanguage?.languageCode || track.languageCode || '' : '';
      const state = JSON.stringify({ videoId, lang, ad });
      if (state !== last) {
        last = state;
        send({ type: 'state', videoId, lang, ad });
      }
    } catch { /* player not ready */ }
  }, 500);
})();
