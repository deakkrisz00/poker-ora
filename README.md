# PókerÓra (iOS-re optimalizált póker timer webapp)

Egyszerű, **fekvő módra (landscape)** tervezett, offline is működő pókeróra webapp iPhone-ra (PWA).

## Mit tud?

- **Fix vakstruktúra** (kisvak = nagyvak fele):
  `10/20, 15/30, 20/40, 25/50, 50/100, 75/150, 100/200, 150/300, 200/400, 300/600, 400/800, 500/1000`
  *(Beállításokban szükség esetén szerkeszthető.)*
- **Okos szintidő-ajánló** a ti **39 valós partitok** alapján:
  - bekéri a létszámot (`4–12+ fő`), a teljes időkeretet (szünetekkel), és a **szünet-buffert** (alapból **30 perc** cigi/pisi/megállásokra),
  - becsüli a várható rebuy-t (1000 kezdő zseton + 1000 rebuy) és a várható összzsetont,
  - úgy számolja a szintidőt, hogy **BB 600–800 körül** érjetek véget (BB 1000 ritkán),
  - megmutatja a **valós várható befejezési időpontot** (ha játék közben megállítod az órát, élőben tolja tovább!).
- **Mentett szintidők / profilok**: játék előtt egy koppintással választható, és bármennyi saját beállítás elmenthető (`localStorage`).
- **Fekvő módra szabott letisztult játék képernyő**:
  - óriási aktuális **kisvak / nagyvak** és visszaszámláló,
  - a **következő szint** halványan, a háttérben marad,
  - nagy **`↺ 1p hátra`** (`+01:00`) és **`1p előre ↻`** (`−01:00`) gombok, amelyek szintváltáson is pontosan áthúzhatók.
- **Hangjelzések (iOS Safari-kompatibilis Web Audio)**:
  - választható szintváltás hang (`Gong` / `Csengő` / `Csipogás`),
  - 1 perces figyelmeztetés, utolsó 10 mp visszaszámlálás, szünet hangjelzés,
  - `Hang tesztelése` gomb, hangerő és azonnali némítás.
- **Szünetkövetés & időzített szünet**:
  - méri az aktuális és az összesített szünetidőt a tervezett 30 perchez képest,
  - `5 perc` / `10 perc` gyors szünetóra a `⋯` menüben.
- **Opcionális fő / rebuy számláló** (alapból rejtve a tiszta kijelzőért), **Képernyő ébrentartása (Wake Lock API)**, **Extra sötét OLED mód**.
- **Statisztika + JSON import**: a beépített 39 parti adatai alapján számol, de később újabb exportot is betölthetsz (minden adat csak a telefonodon marad).

## Hogyan tedd fel iPhone-ra?

1. **Leggyorsabb ingyenes megoldás (Netlify Drop / Cloudflare Pages / GitHub Pages):**
   - Töltsd fel a `poker-ora` mappa tartalmát (pl. https://app.netlify.com/drop oldalra húzva).
   - Kapni fogsz egy `https://...` linket.
2. **iPhone-on:**
   - Nyisd meg a linket **Safari**-ban.
   - Koppints a **Megosztás** ikonra → **Főképernyőre**.
   - Ezután teljes képernyős, offline is működő pókeróra alkalmazásként indul a saját ikonjával!
   - *Tipp hanghoz:* indítás előtt kapcsold ki a telefon bal oldali némító kapcsolóját, és próbáld ki a **Hang tesztelése** gombot.

## Helyi kipróbálás gépen

Mivel az app ES modulokat és Service Workert használ, egyszerű HTTP szerverrel érdemes megnyitni:

```bash
npx serve .
```
vagy Pythonnal:
```bash
python -m http.server 8080
```
