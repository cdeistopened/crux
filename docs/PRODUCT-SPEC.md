# Doodle Reader — Product Spec v1

**A feed reader for the agentic age.**

*Any source on the internet → clean, enriched markdown → beautiful reading experience → downstream transformation.*

---

## The One-Liner

Doodle Reader replaces Google Alerts, Feedly, Pocket, and Whisper with a single agent-native platform that watches the entire internet, converts everything to markdown, learns your preferences, and serves it in a beautiful daily brief.

---

## Why This Exists

The internet produces content in dozens of formats across hundreds of platforms. Getting it into a useful, unified format requires stitching together 5-10 separate tools (Feedly + Readwise + Whisper + Firecrawl + Google Alerts + yt-dlp + ...). Each has its own API key, its own auth, its own output format.

**Three problems this solves:**

1. **Integration tax** — One tool replaces ten. One API key replaces ten.
2. **Agent-native architecture** — Built for agents running overnight, not humans clicking buttons. You wake up to a personalized digest.
3. **Transformation-ready output** — Not just raw content. Enriched markdown with frontmatter, ready for downstream skills: book chapters, newsletters, social posts, wikis, competitive intelligence reports.

---

## Who It's For

| Tier | User | What They Get | How They Pay |
|------|------|---------------|--------------|
| **BYOK** | Developers, Claude Code users | Open source CLI skills on Sundial Hub. Bring your own Gemini/Apify/Anthropic keys. | Free |
| **Pro** | Content professionals, researchers, creators | CLI + API + bundled API keys. No key management. | Usage-based + premium features |
| **Reader** | Everyone | Beautiful GUI with Cora-style daily briefs, e-magazine digests, preference learning | Usage-based + premium |

---

## Input Sources

Everything on the internet, converted to one format.

| Source | Method | Status |
|--------|--------|--------|
| **Podcast RSS** | Feed parse → audio download → Gemini transcription → polish | ✅ Built (podcast-ingest) |
| **YouTube** | yt-dlp → captions or Gemini transcription → polish | ✅ Built (youtube-ingest) |
| **RSS / Atom / OPML** | Incremental fetch → keyword filter → AI summary | ✅ Built (rss-digest) |
| **Web / Blog** | Turndown HTML→MD, or Firecrawl/Apify for hard sites | ✅ Built (web-scrape) |
| **PDF / Scan** | Vision-powered OCR, 7-phase pipeline, confidence scoring | ✅ Built (pdf-vision, 96.2% eval) |
| **X / Twitter** | Apify X actor → posts, threads, bookmarks → markdown | 🔨 To build |
| **X Bookmarks** | Sync bookmarks → triage → propose actions (install repo? read thread?) | 🔨 To build |
| **Instagram** | Apify IG actor → posts, reels, stories → markdown + vision descriptions | 🔨 To build |
| **TikTok** | yt-dlp + Apify → video download → Gemini vision description | 🔨 To build |
| **Reddit** | old.reddit.com scrape or API → posts, comments → markdown | 🔨 To build |
| **Newsletter** | Dedicated inbox (you@domain) → IMAP fetch → HTML→markdown | 🔨 To build |
| **Deep Web Search** | Gemini Deep Research (Interactions API) → structured report | ✅ Built (deep-research skill) |
| **Video Vision** | Gemini vision analysis of video frames (no transcript available) | 🔧 Research phase |

### Video Vision (Differentiator)

When there's no transcript (TikTok, Reels, muted videos), use Gemini vision to describe what's on screen. Massive competitive intel advantage: find top-performing accounts in a niche, analyze their outlier videos, reverse-engineer what's working visually. Nobody else does this.

---

## Output Format

Every source produces identical output: **markdown with YAML frontmatter**.

```yaml
---
title: "How Andrew Wilkinson Uses Opus 4.5"
source_type: podcast          # podcast | youtube | x | instagram | tiktok | web | pdf | reddit | newsletter
source_url: https://...
source_name: "AI & I"
author: Dan Shipper
date: 2026-01-21
ingested: 2026-03-08T07:00:00Z
transform_depth: enriched     # raw | clean | enriched
confidence: 0.94
topics: [claude-code, personal-tools, ai-workflow]
tags: [anthropic, opus, automation]
entities:
  people: [Andrew Wilkinson, Dan Shipper]
  companies: [Anthropic, Tiny]
  tools: [Claude Code, Opus 4.5]
summary: "Wilkinson describes using Claude Code as a personal CTO..."
related:
  - "[[how-we-built-claudie-ai-project-manager]]"
---

## Full Content

[Clean markdown body with headers, lists, tables, links preserved]
```

### Three Transform Depths

| Depth | What You Get | Cost |
|-------|-------------|------|
| **Raw** | Markdown conversion only. No AI processing. | ~$0 |
| **Clean** | Frontmatter extraction, formatting cleanup, deduplication | ~$0.001/item |
| **Enriched** | Summary, topics, entities, sentiment, key quotes, related content, tags | ~$0.01-0.05/item |

User-configurable per source: "just archive X bookmarks (raw) but deeply analyze competitor podcasts (enriched)."

---

## The GUI

### Design Language

**Benchmark:** Cora Briefs (information architecture) × Brave Leo AI (visual aesthetic)

**Design constraint:** Must work beautifully on Daylight DC-1 e-ink display (grayscale, no backlight). This means the design must be contrast-driven, not color-dependent. Color is enhancement, not structure.

#### Color System

**Primary palette (light mode):**

| Role | Color | Hex | Grayscale fallback |
|------|-------|-----|-------------------|
| Background | Solarized base3 (warm cream) | `#fdf6e3` | White |
| Surface (cards) | Solarized base2 | `#eee8d5` | Light gray |
| Body text | Solarized base00 | `#657b83` | Dark gray |
| Headings | Solarized base01 | `#586e75` | Darker gray |
| Primary accent | Anthropic red | `#d4603a` | — |
| Secondary accent | Anthropic beige/warm | `#c9a77c` | — |
| Tertiary | Solarized yellow | `#b58900` | — |
| Borders | Solarized base2 muted | `#ddd6c1` | Light gray hairline |

**Grayscale rule:** Every UI element must be distinguishable by contrast alone. Color adds warmth and brand identity on color displays but carries zero semantic weight. Test: screenshot → desaturate → still fully usable?

#### Typography

- **Sans-serif stack:** Inter or similar geometric sans (clean at small sizes, grayscale-friendly)
- **Large confident headings:** 24-32px, semibold, generous letter-spacing
- **Dense body text:** 14-16px, regular weight, optimized line-height (1.5-1.6)
- **Newspaper-quality layouts:** Multi-column where screen allows, single-column on mobile/e-ink

#### Surfaces & Cards

- **Rounded cards:** `border-radius: 12px`
- **Barely-there borders:** 1px solid `#eee8d5`, no heavy shadows
- **Subtle depth:** `box-shadow: 0 1px 3px rgba(0,0,0,0.04)` — almost invisible on screen, invisible on e-ink (which is correct)
- **Grid paper texture:** Optional subtle background texture on hero/landing, NOT in reading views

#### Spacing

- **Generous whitespace everywhere** — Brave Leo level or more
- **Content breathes** — minimum 24px between cards, 48px between sections
- **Optimized for e-ink refresh:** Large tap targets, clear visual hierarchy without hover states (e-ink has no hover)

### Views

#### 1. Daily Brief (Default)

Cora-style morning brief. Agent processed overnight; you wake up to this.

```
┌─────────────────────────────────────────────────────┐
│  Brief — Mar 08, 2026                    ☀ Morning  │
│                                                     │
│  ┌─ Important ──────────────────────────────────┐   │
│  │ ★ Anthropic Ships Claude 4.5                 │   │
│  │   Biggest model upgrade since Opus...        │   │
│  │   [Read] [Star] [Go Deeper] [Dismiss]        │   │
│  │                                              │   │
│  │ ★ Your competitor posted 3 TikToks           │   │
│  │   Vision analysis: product demo format...    │   │
│  │   [Read] [Star] [Go Deeper] [Dismiss]        │   │
│  └──────────────────────────────────────────────┘   │
│                                                     │
│  ┌─ Podcasts ───────────────────────────────────┐   │
│  │ 🎙 AI & I: "The Agent-Native Future"        │   │
│  │   Dan Shipper interviews...                  │   │
│  │   [Full Transcript] [Key Quotes] [Star]      │   │
│  └──────────────────────────────────────────────┘   │
│                                                     │
│  ┌─ Industry ───────────────────────────────────┐   │
│  │ 📰 3 articles matched "content ingestion"    │   │
│  │   • TechCrunch: New scraping startup...      │   │
│  │   • HN: Show HN: Markdown converter...       │   │
│  │   • Reddit: r/selfhosted discussion...       │   │
│  └──────────────────────────────────────────────┘   │
│                                                     │
│  ┌─ Calendar ───────────────────────────────────┐   │
│  │ 📅 Mar 08  Flow Chat with Constanza 4:30pm  │   │
│  └──────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────┘
```

#### 2. Feed View

Feedly-style dense scrollable feed. All ingested content in reverse chronological order. Filterable by source type, topic, tag. Inline summaries with expand-to-full.

#### 3. Reader View

Pocket/Instapaper-style distraction-free reading. Typography-first. Dark mode. Highlights and annotations. Save for later.

#### 4. E-Magazine Mode

Weekly/monthly auto-generated magazine-style layout. Cover, table of contents, sections by topic. Printable. Shareable.

Digest generation: **automated defaults, templates optional.** Agent generates the digest overnight. Power users can create templates ("Monday: AI news. Wednesday: competitor intel. Friday: industry roundup").

### Continuous Learning

**Implicit + Explicit + Feedback Loop:**

- **Implicit:** Track what you read, how long, what you skip, what you expand. Learn silently.
- **Explicit:** Star/dismiss/go-deeper buttons on every item. Thumbs up/down (Cora-style).
- **Feedback loop:** Periodic check-ins: "I noticed you skipped all crypto content this week. Should I deprioritize?"
- **Agent asks:** Via WhatsApp/Slack if OpenClaw is connected: "Your competitor posted 5x more this week. Want a breakdown?"

---

## Keyword Monitoring (Google Alerts Replacement)

**This is core, not a feature.** Our monitoring is BETTER than Google Alerts because we cover:

- Podcast transcripts (nobody else monitors these)
- YouTube video transcripts
- X/Twitter posts and threads
- Reddit discussions
- Newsletter content
- Web articles
- TikTok/Instagram (via vision)

**Setup:** User defines topics/keywords/accounts to watch. Agent runs on schedule (configurable frequency). Results appear in Daily Brief under relevant sections.

**Depth configurable:** "Alert me immediately if competitor launches a product. Weekly digest for industry trends. Monthly report for academic research."

---

## Architecture

### The Three-Layer Stack

```
┌─────────────────────────────────────────────┐
│  LAYER 3: TRANSFORMATION                    │
│  (Downstream — Skill Stack ecosystem)       │
│                                             │
│  Wiki plugins, book chapters, newsletters,  │
│  social posts, competitive intel reports,   │
│  "Authorized" podcast-to-book pipeline      │
│                                             │
│  These consume the markdown this tool       │
│  produces. Plugin ecosystem = 6mo dream.    │
├─────────────────────────────────────────────┤
│  LAYER 2: READING & CURATION               │
│  (This product — the GUI)                   │
│                                             │
│  Daily brief, feed view, reader view,       │
│  e-magazine, preference learning,           │
│  keyword monitoring, digest generation      │
├─────────────────────────────────────────────┤
│  LAYER 1: INGESTION                         │
│  (This product — the CLI/API)               │
│                                             │
│  Universal source → markdown converter      │
│  Podcast, YouTube, X, IG, TikTok, RSS,      │
│  web, PDF, newsletter, Reddit, deep search  │
└─────────────────────────────────────────────┘
```

### Streams → Delivery Pipeline (March 2026 Vision)

The product is bigger than a CLI tool. It's a universal markdown downloader + intelligent curation + multi-format delivery system:

```
STREAMS (topic-oriented collections, e.g. "AI Infrastructure", "Competitor Intel")
  └── FEEDS (RSS, YouTube channels, podcast RSS, blog URLs, keywords, X bookmarks, social accounts)
        └── INGESTER (universal downloader → clean markdown with frontmatter)
              └── GATING AGENT (cheap model relevance filter, continuous preference learning)
                    └── DELIVERY (multiple output formats):
                          ├── Magazine/newspaper layout (ranked, headlines, synthesis)
                          ├── Email digest (skimmable, mobile-first)
                          ├── Audio episodes (NotebookLM-style, configurable voice + length + detail)
                          └── Agent report (what your agents worked on overnight)
```

**Key architectural ideas:**

- **Gating agent uses cheap models** (haiku) on low-fidelity summaries (e.g. raw YouTube VTT, RSS excerpt) for relevance scoring. Only items that pass the gate get full enrichment. This keeps costs near-zero for high-volume feeds.
- **Preference learning is continuous:** like/dislike signals update gating agent directives over time. Not batch training — real-time directive updates. "I noticed you skipped all crypto content this week. Should I deprioritize?"
- **Audio delivery uses different voices** for different sections — news voice for headlines, conversational for deep dives, narrator for synthesis. User picks format: 5-min briefing vs 30-min deep dive.
- **Future expansion:** X bookmarks become actionable agent instructions (bookmark a GitHub repo → agent clones and summarizes it). Social notifications, email inbox merge, calendar-aware delivery timing.
- **Research needed:** cheaper RAG/semantic search alternatives (what Notion, Readwise use), Readwise Reader's limitations as competitive opportunity.

### Agent-Native Principles (Applied)

From Charlie's architecture reference doc:

| Principle | How We Apply It |
|-----------|----------------|
| **Parity** | Everything the GUI does, the CLI/API can do. Every view, every action. |
| **Granularity** | Atomic skills: `ingest`, `enrich`, `search`, `digest`. Not `ingest-and-enrich-and-publish`. |
| **Composability** | New features = new prompts. "Generate a competitor analysis from this week's ingested content" — no code needed. |
| **Emergent Capability** | Agent handles unexpected: "Compare all podcast mentions of 'agentic' across the last 30 days" — works without building a feature for it. |
| **Files as interface** | Markdown files ARE the data layer. Inspectable, portable, sync-able. |
| **context.md pattern** | User preferences, topic subscriptions, learning history — all in readable files. |
| **Retry + escalate** | Every ingestion attempt: try method A → fail → try method B → fail → try method C → fail → flag for human. Never silently drop content. (Adapted from agency-agents orchestrator pattern.) |
| **Default to NEEDS WORK** | Enrichment layer defaults to skeptical. If a summary makes a claim the source doesn't support, flag it. Anti-hallucination as architecture, not afterthought. (Adapted from agency-agents reality checker.) |

### Three Entry Points

| Entry | Command | Who |
|-------|---------|-----|
| **Sundial Skill** | `npx sundial-hub add doodle/markdownizer` | Agent/Claude Code users |
| **npx (no install)** | `npx doodle-reader ingest <url>` | Quick one-off use |
| **Global CLI** | `doodle ingest <url>` | Power users |

### CLI Design

```bash
# Ingest anything
doodle ingest <url>                    # Auto-detect source type
doodle ingest --type podcast <rss-url> # Explicit type
doodle ingest --depth enriched <url>   # Set transform depth
doodle ingest --batch urls.txt         # Batch mode

# Monitor
doodle watch <topic>                   # Set up keyword monitoring
doodle watch --accounts @competitor    # Monitor specific accounts
doodle watch --frequency daily         # Set check frequency

# Digest
doodle digest                          # Generate today's digest
doodle digest --template weekly-ai     # Use a template
doodle digest --since 7d               # Custom timeframe

# Search
doodle search "agentic architecture"   # Search all ingested content
doodle search --type podcast --since 30d "Claude Code"

# Export
doodle export --format obsidian        # Export to Obsidian vault
doodle export --format notion          # Push to Notion
doodle export --format json            # Raw JSON for API consumers
```

### Processing Architecture

```
User configures sources (CLI or GUI)
         ↓
Scheduler (cron / cloud function)
         ↓
Ingestion Workers (per source type)
  ├── RSS fetcher (incremental, tracks lastRun)
  ├── Podcast downloader + Gemini transcriber
  ├── YouTube yt-dlp + caption/transcription
  ├── Social scraper (Apify actors: X, IG, TikTok, Reddit)
  ├── Web scraper (Turndown → Firecrawl fallback)
  ├── Newsletter IMAP poller
  ├── PDF vision OCR pipeline
  └── Deep research (Gemini Interactions API)
         ↓
Markdown + Frontmatter (stored locally or cloud)
         ↓
Enrichment (optional, per-source depth config)
  ├── Summary generation
  ├── Entity extraction (people, companies, tools)
  ├── Topic classification
  ├── Sentiment analysis
  ├── Key quote extraction
  └── Related content linking
         ↓
Index (search, preference learning, digest generation)
         ↓
Delivery
  ├── GUI (Daily Brief, Feed, Reader, E-Magazine)
  ├── Export (Obsidian, Notion, JSON, Google Docs)
  └── Push (WhatsApp/Slack via OpenClaw, email)
```

### API Bundle (Managed Tier)

One login, one subscription. User never touches an API key.

| Service | What It Powers | Approximate Cost/1K ops |
|---------|---------------|------------------------|
| **Gemini** | Transcription, vision, OCR, enrichment, deep research | $0.50-5.00 |
| **Apify** | X, Instagram, TikTok, Reddit, YouTube scraping | $2.00-10.00 |
| **Anthropic** | Intelligence layer — routing, summarization, preference learning | $1.00-5.00 |
| **Firecrawl** | Hard-to-scrape websites → clean markdown | $1.00-3.00 |

**Pricing:** Usage-based with premium tier. Operations have different token costs. Premium unlocks: GUI, preference learning, e-magazine generation, scheduled digests, priority processing.

---

## Open Source Strategy

| Layer | Open/Closed | Rationale |
|-------|-------------|-----------|
| **Ingestion skills** | Open (Sundial Hub) | Distribution, developer adoption, ecosystem |
| **CLI tool** | Open (npm/GitHub) | Developer traction, BYOK users |
| **Enrichment engine** | Open (basic) / Closed (advanced) | Basic entity extraction open; preference learning, digest AI closed |
| **API** | Closed (managed) | Revenue — bundled keys, rate limiting, billing |
| **GUI** | Closed (paid) | The premium product. Beautiful reader IS the value. |

---

## Existing Assets to Reuse

| Asset | Location | Role in Product |
|-------|----------|----------------|
| podcast-ingest | cli/podcast-ingest/ | Layer 1 ingestion |
| youtube-ingest | cli/youtube-ingest/ | Layer 1 ingestion |
| rss-digest | cli/rss-digest/ | Layer 1 ingestion |
| web-scrape | cli/web-scrape/ | Layer 1 ingestion |
| pdf-vision | document-tools/pdf-vision/ | Layer 1 ingestion (best in class, 96.2%) |
| pdf-maestro | document-tools/pdf-maestro/ | Layer 1 adaptive PDF parsing |
| pdf-filler | document-tools/pdf-filler/ | Layer 1 form processing |
| ocr-tool | document-tools/ocr-tool/ | Layer 1 Latin manuscript OCR |
| deep-research | .claude/skills/deep-research/ | Layer 1 deep web search |
| OpenEd RSS pipeline | OpenEd Vault/ | Pattern for preference learning |
| GUI scaffolding | gui/ (React 19 + Convex + Clerk) | Layer 2 GUI foundation |
| doodle-scanner | ../doodle-scanner/ (Railway) | Layer 1 camera scanning |
| NanoClaw | nanoclaw/ | Delivery layer (WhatsApp/Slack) |
| Content-OS (37 skills) | content-os/ | Layer 3 transformation ecosystem |
| Wiki plugins (4) | wiki-projects/ | Layer 3 transformation |
| Skill Stack | skill-stack/ | Brand / platform identity |

---

## Competitive Landscape

| Competitor | What They Do | What We Do Better |
|-----------|-------------|-------------------|
| **Cora (Every)** | Email intelligence, beautiful daily briefs | We cover ALL sources, not just email. Podcasts, YouTube, social, PDF. |
| **Feedly + Leo AI** | RSS reader with AI prioritization | We ingest sources Feedly can't touch: podcasts (transcribed), social, PDFs. Agent-native. |
| **Readwise Reader** | Read-it-later + highlights + spaced repetition | We're upstream — we FIND the content, not just save it. |
| **Google Alerts** | Keyword monitoring across web | We monitor podcast transcripts, YouTube, X, Reddit, newsletters — not just web. |
| **Whisper / Deepgram** | Audio transcription | We transcribe AND enrich AND serve in a beautiful reader. End-to-end. |
| **Firecrawl / Jina** | Web → markdown | One source type. We do 12+. |
| **Anthropic PDF skill** | PDF processing | Ours scores 96.2% vs their 40%. Flagged HIGH on Sundial. |

**Nobody combines:** universal ingestion + agent-native processing + beautiful reading + bundled APIs + plugin ecosystem.

---

## Phased Roadmap

### Phase 1: CLI Bundle (Weeks 1-2) ← FIRST SHIP

Package all ingestion skills into one installable CLI.

```bash
npm install -g doodle-reader
doodle ingest <any-url>
```

**Deliverables:**
- [ ] Unified CLI with `ingest`, `digest`, `search` subcommands
- [ ] Auto-detect source type from URL
- [ ] All 5 existing skills working under one command
- [ ] BYOK configuration (user provides own API keys)
- [ ] Publish to npm
- [ ] Publish individual skills to Sundial Hub

### Phase 2: Social Ingestion (Weeks 3-4)

Add the sources nobody else has.

- [ ] X/Twitter ingestion (posts, threads, bookmarks) via Apify
- [ ] Instagram ingestion (posts, reels) via Apify
- [ ] TikTok ingestion (videos + vision description) via yt-dlp + Gemini
- [ ] Reddit ingestion (posts, comments, subreddit monitoring)
- [ ] Newsletter inbox (dedicated email + IMAP polling)

### Phase 3: Keyword Monitoring (Weeks 5-6)

Replace Google Alerts.

- [ ] `doodle watch <topic>` — set up cross-source monitoring
- [ ] Configurable frequency and depth per topic
- [ ] Account monitoring (watch specific X/YouTube accounts)
- [ ] Alert routing (email, Slack, WhatsApp via OpenClaw)

### Phase 4: GUI MVP (Weeks 7-10)

The beautiful reader.

- [ ] Daily Brief view (Cora-style, solarized light theme)
- [ ] Feed view (Feedly-density, filterable)
- [ ] Reader view (Pocket-clean, typography-first)
- [ ] Preference learning (star/dismiss/thumbs, implicit tracking)
- [ ] Auth + user accounts
- [ ] Cloud storage (Convex or alternative)

### Phase 5: Managed API + Premium (Weeks 11-14)

The business.

- [ ] Bundled API key infrastructure
- [ ] Usage tracking + billing
- [ ] Premium features (e-magazine, scheduled digests, advanced learning)
- [ ] Export targets (Obsidian, Notion, Google Docs, JSON)

### Phase 6: Plugin Ecosystem (Months 4-6)

The platform.

- [ ] Plugin API for transformation skills
- [ ] Skill Stack integration — marketplace for content transformation
- [ ] Third-party skill installation
- [ ] Revenue sharing for plugin authors

---

## Topic Board Data Model

The core organizational unit is a **Board** — a user-defined topic that aggregates sources and learns preferences.

```
Board
├── name: string                    # "AI Infrastructure", "Competitor Intel"
├── keywords: string[]              # Monitoring terms
├── sources: Source[]               # Feeds, accounts, search queries
│   ├── type: rss | youtube | x | reddit | podcast | newsletter | web
│   ├── url: string                 # Feed URL, channel, account handle
│   ├── depth: raw | clean | enriched
│   └── frequency: realtime | daily | weekly
├── preferences: Preferences        # Learned from user behavior
│   ├── liked_topics: weighted[]
│   ├── dismissed_topics: weighted[]
│   └── starred_sources: string[]
├── delivery: Delivery              # How and when the user sees results
│   ├── channel: gui | slack | whatsapp | email
│   └── schedule: cron expression
└── items: Item[]                   # Processed content
    ├── source_url: string
    ├── markdown: string
    ├── frontmatter: YAML
    ├── status: new | read | starred | dismissed
    └── enrichment: summary | entities | sentiment | key_quotes
```

**OPML integration:** `doodle import --opml feeds.opml` creates a Board per OPML category. `doodle export --opml` generates OPML from Board sources. Existing RSS users can migrate their entire Feedly/Inoreader setup in one command.

---

## Launch Plan (Demo Videos)

From `dr-plugin-launch-and-vision.md` — screen recordings showing time compression:

1. **"I turned 5 podcast episodes into an Obsidian knowledge base in 10 minutes"** — Already built (AI & I episodes). Tag Dan Shipper.
2. **"My AI reads 50 RSS feeds while I sleep"** — Show cron setup, overnight run, morning digest arriving.
3. **"From YouTube tutorial to Claude Code skill in 3 minutes"** — Skillify pipeline: transcribe → extract framework → SKILL.md. Tag Anthropic.
4. **"I'm writing a book from someone's podcast backlog"** — 200 episodes → themes → chapter outline. The CIA offer, demonstrated.

**Distribution:** Standalone X posts (not threads), each linking to GitHub plugin. Space 2-3 days apart. Tag relevant people.

---

## Name

TBD. Candidates:

- **Doodle Reader** — existing brand, but may undersell the vision
- Something SHORT — for the `you@name.domain` newsletter inbox
- Should work as: CLI command, app name, email domain, Sundial namespace

*Decision deferred. Ship under `doodle-reader` for Phase 1, rename if needed before Phase 4 (GUI launch).*

---

## Success Metrics

| Timeframe | Metric |
|-----------|--------|
| 2 weeks | CLI published to npm + 5 skills on Sundial Hub |
| 1 month | 100+ Sundial installs, pdf-maestro competing with Anthropic's |
| 3 months | GUI MVP live, 50 beta users, keyword monitoring working |
| 6 months | Plugin ecosystem, 500 users, developers building transformation skills on top |

---

*This spec is a living document. Updated as interview insights and build progress evolve.*
