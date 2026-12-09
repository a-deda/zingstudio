# Zingstudio

Karaoke-studio in de browser. Laad je eigen instrumental, zoek de songtekst op via [LRCLIB](https://lrclib.net), zing je take in en werk hem af in de studio.

## Wat erin zit
- **Nummer:** mp3/wav laden (titel en artiest uit de tags), toonsoort- en stemmingsdetectie, getimede songteksten zoeken of plakken, tekst-timing verschuiven, eerder gezongen nummers terugvinden.
- **Zingen:** meelopende tekst (regels vullen goud), aftellen, live toonhoogtelint met de noten van de toonsoort. Niet-getimede teksten tik je één keer mee, daarna lopen ze vanzelf.
- **Studio:** per take toonhoogtecorrectie (sterkte, karakter, toonsoort of chromatisch), ruisonderdrukking, de-esser, EQ, warmte, compressie, galm, ping-pong-echo, muziek die wijkt voor de stem, stem-timing en een A/B-vergelijking met het origineel. Vijf presets.
- **Master & export:** luidheidsmeting volgens ITU-R BS.1770, normalisatie naar −14/−10/−18 LUFS, brickwall-limiter op −1 dB, export als MP3 (192 kbps) of WAV.

Takes, teksten en instellingen blijven in de browser (IndexedDB) op dit apparaat.

## Gebruik
- Microfoon werkt alleen via https of localhost.
- Gebruik een koptelefoon met draad: Bluetooth geeft vertraging tussen stem en muziek.
- Lokaal draaien: `python3 -m http.server` in deze map en open `http://localhost:8000`.

## Bestanden
- `index.html`: opmaak
- `style.css`: ontwerp
- `dsp.js`: geluidsbewerking (toonhoogte, correctie, gate, de-esser, LUFS, limiter, toonsoort, WAV)
- `app.js`: app-logica, opname, studio, opslag
