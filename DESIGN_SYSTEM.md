# Andreas Krieger — Design System Architecture

Dieses Dokument beschreibt das finale, implementierte Design-System für die persönliche Web-Präsenz ([andreaskrieger.github.io](https://andreaskrieger.github.io)).

---

## 1. Farb- & Atmosphären-Architektur (Obsidian Slate)

Die Website basiert auf einem tiefen, warmen Nacht-Graphit mit feinen Milchglas-Highlights:

| Token | Wert | Rolle / Verwendung |
|---|---|---|
| `--color-bg-base` | `#08080a` | Primärer Hintergrund (Obsidian Slate) |
| `--color-bg-surface` | `rgba(255, 255, 255, 0.03)` | Glas-Oberflächen der Panels & Cards |
| `--color-bg-surface-hover` | `rgba(255, 255, 255, 0.06)` | Hover-Zustand für Panels |
| `--text-primary` | `#f4f4f5` | Headlines & Primärtext (Soft-White) |
| `--text-body` | `#d4d4d8` | Fließtext & Beschreibungen (Hohe Lesbarkeit) |
| `--text-muted` | `#71717a` | Meta-Tags, Datumsangaben, Labels |
| `--glass-border` | `rgba(255, 255, 255, 0.08)` | Subtile Glasränder |
| `--glass-border-top` | `rgba(255, 255, 255, 0.18)` | Oberkanten-Lichtreflexion |

### Workbench-Layer (Arbeitsbuch / Blueprint)

Zusatz-Palette für die Arbeitsbuch-Seiten (aktuell `/software/`). Simuliert Bleistift auf dunklem Millimeterpapier. Bewusst monochrom gehalten, damit die Arbeitsbuch-Seiten farblich exakt zur Startseite passen. Alle Handstriche, Pfeile und die Reißzwecke leiten sich aus `--ink-accent` ab (SVG-Masken bzw. `color-mix`), ein Token-Tausch färbt also die komplette Seite um:

| Token | Wert | Rolle / Verwendung |
|---|---|---|
| `--ink-accent` | `#c5c7cf` | Tinten-Akzent (Graphit): Handschrift-Headlines, Unterstreichungen, Pfeile, Timeline, Reißzwecke |
| `--ink-accent-soft` | `rgba(197, 199, 207, 0.5)` | Eck-Klammern, Hover-Ränder |
| `--ink-accent-faint` | `rgba(197, 199, 207, 0.18)` | Gestrichelte Timeline-Achse |
| `--blueprint-grid` | `rgba(255, 255, 255, 0.028)` | Millimeterpapier-Raster (34×34px) |
| `--blueprint-guide` | `rgba(255, 255, 255, 0.09)` | Gestrichelte Blatt- & Spaltenkanten |
| `--paper-dash` | `rgba(255, 255, 255, 0.16)` | Gestrichelte Ränder der Notizzettel |
| `--tape-fill` | `rgba(255, 255, 255, 0.14)` | Klebeband-Streifen |

---

## 2. Typografie-Architektur (100% Self-Hosted / DSGVO-konform)

Alle Schriftarten liegen als performante `.woff2`-Dateien lokal in `assets/fonts/` und werden ohne externe Serveranfragen ausgeliefert. Lizenz: **SIL Open Font License (OFL 1.1)**.

Das System folgt einer strikten 4-Schichten-Hierarchie für 100% konsistente Gestaltung über alle Unterseiten:

| Schicht | Schriftfamilie | Schnitt & Tracking | Verwendungszweck |
|---|---|---|---|
| **Display / Brand Headline** | `Pixelify Sans` | Semibold (`600`), Tracking `0.04em` | Große Hero Titles (`h1`), Markenname (`Hi, ich bin Andi.`, `BRAVEBOX`) |
| **Blueprint / Maker-Hand** | `Architects Daughter` | Bold/Regular (`700`/`400`), Tracking `0.05em`, Uppercase | Handschriftliche Titel (`.hand-title`), Notizblöcke, Versionen, Workflow-Marker |
| **Body / Lesefluss** | `Inter` | Regular/Medium (`400`/`500`), Zeilenhöhe `1.78` | Sämtlicher Fließtext, Geschichten, Card-Beschreibungen |
| **Meta & Code** | `IBM Plex Mono` | Medium (`500`/`600`), Tracking `0.02em` | Badges, Status-Pills, Navigation, Metadaten, DJ-Crate-Codes |

---

## 3. Dateistruktur & Komponenten-Hierarchie

```
andreaskrieger.github.io/
├── index.html                  # Semantisches HTML5-Markup
├── DESIGN_SYSTEM.md            # Diese Spezifikation
├── .gitignore                  # Git-Ausschlüsse (Builds, Temp)
└── assets/
    ├── css/
    │   ├── main.css            # Master-Manifest & @import
    │   ├── tokens.css          # Design-Tokens & Farbvariablen
    │   ├── typography.css      # Typografie-Skala & Lesefluss
    │   ├── reset.css           # Modern CSS Reset
    │   ├── layout.css          # Layout-Container & Grid-System
    │   └── components/
    │       ├── nav.css         # Minimalistische Top-Right Navbar
    │       ├── cards.css       # Accordion-Panels & App-Window Frame
    │       ├── buttons.css     # Primary CTA & Glass Buttons
    │       └── badges.css      # Status-Pills & Tech-Chips
    ├── fonts/
    │   ├── fonts.css           # Lokale @font-face Definitionen
    │   └── *.woff2             # 56 optimierte Schrift-Dateien
    ├── images/
    │   ├── andi-profile.png    # Hero Bar-Porträtfoto
    │   └── andi-club.png       # Club-Porträtfoto
    ├── js/
    │   └── main.js             # Live-Altersberechnung, Accordion & Spotlight
    └── software/
        └── index.html          # BRAVEBOX-Arbeitsbuch (Maker's Workbench)
```

---

## 4. Kern-Komponenten

### 1. In-Place Accordion Cards („Andis Welt“)
Klickbare Glass-Panels mit sanfter CSS-Transition zur Anzeige von Subpage-Inhalten ohne Seitenwechsel:
```html
<div class="glass-panel spotlight-card expandable-card is-open">
    <div class="card-header-clickable">
        <h3>Software</h3>
        <div class="expand-chevron">...</div>
    </div>
    <div class="card-expanded-body">
        <!-- Reicher Inhalt: Techstack, BRAVEBOX, etc. -->
    </div>
</div>
```

### 2. BRAVEBOX App-Window Frame
Stilisierter Desktop-Fensterrahmen mit Window-Dots und Platzhalter für Video-/Screenshot-Showcases:
```html
<div class="app-window-frame">
    <div class="app-window-header">
        <div class="window-dots">
            <div class="window-dot red"></div>
            <div class="window-dot yellow"></div>
            <div class="window-dot green"></div>
        </div>
        <span>BRAVEBOX</span>
    </div>
    <div class="placeholder-screen-area">...</div>
</div>
```

### 3. Dezentrales Impressum-Modal (§ 5 DDG & DSGVO)
Abgedunkeltes Milchglas-Overlay für rechtliche Pflichtangaben:
```html
<div id="legal-modal" class="modal-backdrop">
    <div class="modal-dialog-box">
        <!-- Angaben gem. § 5 DDG & DSGVO-Hinweise -->
    </div>
</div>
```

### 4. Maker's Workbench (Arbeitsbuch-Seite)

Die gesamte Seite ist als Arbeitsbuch auf dunklem Millimeterpapier aufgebaut: die Startseite als **Deckblatt**, `/software/` als erstes **Kapitel**. Baukasten in `assets/css/components/workbench.css`:

| Klasse | Funktion |
|---|---|
| `.workbench-page` (auf `<body>`) | Blueprint-Raster als Seitenhintergrund |
| `.container-wide` | Breiterer Satzspiegel (1240px) für zweispaltige Blätter |
| `.workbench-grid` / `.workbench-col-notes` | Zweispaltiges Blatt, links Notizspalte mit gestrichelter Kante |
| `.hand-title`, `.hand-note`, `.hand-label` | Handschrift-Ebenen (Script-Headline, Notiztext, Tinten-Label) |
| `.hand-underline` | Handgezogene Unterstreichung (Inline-SVG als Data-URI, keine externen Requests) |
| `.hand-bracket`, `.paper-scrap` | Merksatz mit Eck-Klammern, Millimeterpapier-Schnipsel als Deko |
| `.ink-timeline` + `.ink-timeline-item` | Gestrichelte Tinten-Timeline mit Ring-Punkten |
| `.pinned-shot` / `.push-pin` / `.tape-strip` | Angepinnter Screenshot mit Reißzwecke und Klebeband |
| `.flow-steps` + `.flow-step` | Drei nummerierte Tinten-Kreise, verbunden durch handgezeichnete SVG-Pfeile |
| `.note-card-grid` + `.note-card` | Module als gestrichelte Notizzettel |
| `.progress-band`, `.hand-curve-arrow`, `.boxed-arrow-link` | Status-Band „In Progress" mit Handpfeil auf den Kasten-CTA |
| `.pinned-portrait` | Angepinntes Porträt auf dem Deckblatt (Pin + Klebeband statt Glasrahmen) |
| `.sheet-rows` | Zeilenliste auf einem Blatt, gestrichelte Trenner (Socials) |

**Arbeitsteilung der Schriften:** Pixelify Sans setzt den Namen, `Caveat` die Sektions-Headlines mit Handstrich, `IBM Plex Mono` alle Stempel, Labels und Reiter-Titel. `Architects Daughter` bleibt der *Notiz-Stimme* der Kapitel vorbehalten (kurze Gedanken, Timeline, Beschriftungen) — durchlaufender Fließtext bleibt bewusst `Inter`, damit die Handschrift ihre Bedeutung behält.

**Konsequenz für neue Seiten:** `<body class="workbench-page">` plus `.container-wide`, Sektionsköpfe als `.workbook-head` mit `.hand-title` links und `.workbook-stamp` rechts, Flächen als `.sheet` mit gestrichelten Kanten — keine `glass-panel` mehr auf Arbeitsbuch-Seiten.

```html
<body class="workbench-page">
    <main class="container-wide">
        <section class="workbench-grid">
            <div class="workbench-col-notes">
                <h2 class="hand-title"><span class="hand-underline">Was ist BRAVEBOX?</span></h2>
                <div class="hand-note">...</div>
                <ul class="ink-timeline">...</ul>
            </div>
            <div>
                <div class="pinned-shot">...</div>
            </div>
        </section>
    </main>
</body>
```
