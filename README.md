# german-sentence-miner

A Chrome extension for mining German sentences from YouTube. Click a word in the
subtitles and it becomes an Anki card with the sentence, a translation, dictionary
definitions, the sentence audio, a screenshot and a link back to that moment.

## Setup

1. In Anki, open **Tools → Add-ons → Get Add-ons**, enter `2055492159` (AnkiConnect),
   then restart Anki. Keep Anki open while mining.
2. In Chrome, open `chrome://extensions`, turn on **Developer mode**, choose
   **Load unpacked** and select this folder.
3. Reload any YouTube tabs that were already open.

## Use

- Open a German video. If it has German subtitles they turn on by themselves;
  otherwise pick a German track in YouTube's subtitle menu.
- Point at a word to pause and see its meaning.
- Click the word to make the card. The sentence replays once to record its audio.
- **Undo** in the confirmation message removes the card again.

The toolbar icon opens the settings: deck, audio, screenshot, pause on hover. The deck
and the "german-sentence-miner" note type are created with the first card.

## Good to know

- Verbs and plurals are saved in dictionary form (ging → gehen), nouns with their article.
- A word already in the deck is not added twice.
- Separable verbs are looked up by the part you click ("ruft … an" gives rufen).
- Cards use the whole sentence from the transcript, even when it is split over several
  subtitle lines. Sentence ends come from punctuation and speaker changes. If a video's
  subtitles have no punctuation, pauses in the speech are used, which is less exact.
- Hand-written subtitles have no times for single words. When a sentence starts or ends
  in the middle of a line, its audio may include a bit of the neighbouring sentence.
- Turning audio off in the settings makes cards without the replay.

## What leaves your computer

Words you point at go to Wiktionary. Sentences are translated on your device by Chrome's
built-in translator when it is available, otherwise by MyMemory (a free web service
with a daily limit). Definitions come from Wiktionary (CC BY-SA).
