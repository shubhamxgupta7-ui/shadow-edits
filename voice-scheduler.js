/* =========================================================================
 * SHADOW EDITS WORKFLOW — Voice-Input Task, Schedule & Project Scheduler
 * Smart deterministic (100% on-device, zero external AI API) intent &
 * conversational clause extractor turning natural speech into clean,
 * structured Shoot Projects, Schedule Blocks, or Tasks.
 * ========================================================================= */
(function (global) {
  'use strict';

  const VOICE_CONSENT_KEY = 'se_voice_consent_v1';
  const GEMINI_KEY_STORAGE = 'se_gemini_api_key_v1';
  const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1/interactions';
  const GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-helium', 'gemini-4-neon'];
  const MAX_TRANSCRIPT_LEN = 2000;
  const MAX_TITLE_LEN = 120;
  const MAX_NOTES_LEN = 500;

  const VOICE_CONSENT_COPY = {
    title: 'Voice Input & Microphone Notice',
    body: 'This app prefers your browser’s on-device speech recognition when supported. If on-device recognition is unavailable, your browser may send microphone audio to the browser vendor’s speech service (for example, Google in Chrome or Apple in Safari) to convert speech into text. This app never records, stores, or uploads audio files, and only saves structured text after you review and confirm it.',
    allowLabel: 'Allow & Start Mic',
    cancelLabel: 'Cancel'
  };

  const VALID_PRIORITIES = ['Low', 'Medium', 'High', 'Urgent'];
  const VALID_FREQS = ['none', 'daily', 'weekly', 'monthly'];
  const VALID_PROJECT_STATUSES = ['Not Started', 'In Progress', 'Under Review', 'Completed', 'Delivered'];
  const VALID_SCHEDULE_CATS = ['Editing', 'Shoot', 'Client Call', 'Review / Export', 'Admin', 'Break'];

  const DAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  const DAY_NAMES_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const DAY_WORD_TO_INDEX = {
    sun: 0, sunday: 0, suns: 0, sundays: 0,
    mon: 1, monday: 1, mons: 1, mondays: 1,
    tue: 2, tues: 2, tuesday: 2, tuesdays: 2,
    wed: 3, weds: 3, wednesday: 3, wednesdays: 3,
    thu: 4, thur: 4, thurs: 4, thursday: 4, thursdays: 4,
    fri: 5, friday: 5, fridays: 5,
    sat: 6, saturday: 6, saturdays: 6
  };
  const MONTH_WORD_TO_INDEX = {
    jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3,
    may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7,
    sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11
  };
  const NUMBER_WORDS = {
    zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
    ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
    seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50,
    sixty: 60, seventy: 70, eighty: 80, ninety: 90, a: 1, an: 1, half: 0.5
  };
  const NUM_WORD_ALT = 'zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty';
  const NUM_TOKEN_ALT = `(?:\\d+|${NUM_WORD_ALT})`;

  // Words that must never be captured as a client/company name after "for" or "with"
  const COMPANY_STOPWORDS = new Set([
    'today', 'tomorrow', 'tonight', 'morning', 'afternoon', 'evening', 'night', 'noon', 'midnight',
    'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
    'mon', 'tue', 'tues', 'wed', 'thu', 'thur', 'thurs', 'fri', 'sat', 'sun',
    'this', 'next', 'that', 'these', 'those', 'me', 'us', 'you', 'him', 'her', 'them', 'myself',
    'my', 'our', 'your', 'the', 'a', 'an', 'it', 'its', 'food', 'gym', 'workout', 'work', 'edit',
    'editing', 'shoot', 'shooting', 'reel', 'reels', 'video', 'videos', 'project', 'task', 'call',
    'meeting', 'sync', 'review', 'export', 'break', 'lunch', 'dinner', 'admin', 'client', 'brand',
    'company', 'notes', 'note', 'music', 'sfx', 'captions', 'grade', 'grading', 'status', 'rate',
    'minute', 'minutes', 'min', 'mins', 'hour', 'hours', 'hr', 'hrs', 'day', 'days', 'week', 'weeks',
    'month', 'months', 'now', 'later', 'asap', 'urgent', 'free', 'fun', 'delivery', 'draft'
  ]);

  // --- Sanitization & Validation ---
  function stripControlChars(str) {
    return String(str ?? '').replace(/[\u0000-\u001F\u007F]/g, ' ');
  }

  function clampText(str, maxLen) {
    return stripControlChars(str).replace(/\s+/g, ' ').trim().slice(0, maxLen);
  }

  function capitalizeFirst(str) {
    const s = String(str || '').trim();
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
  }

  function titleCasePhrase(str) {
    return String(str || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map(w => w.length <= 2 && w === w.toUpperCase() ? w : (w.charAt(0).toUpperCase() + w.slice(1)))
      .join(' ');
  }

  function parseSpokenNumber(raw) {
    if (raw === null || raw === undefined) return null;
    const s = String(raw).trim().toLowerCase();
    if (!s) return null;
    if (/^\d+(?:\.\d+)?k$/.test(s)) return Math.round(parseFloat(s) * 1000);
    if (/^\d+(?:\.\d+)?$/.test(s)) return Number(s);
    if (s === 'half a dozen') return 6;
    if (s === 'a dozen' || s === 'dozen') return 12;
    if (NUMBER_WORDS[s] !== undefined) return NUMBER_WORDS[s];
    const parts = s.split(/[\s-]+/).filter(Boolean);
    if (parts.length === 2 && NUMBER_WORDS[parts[0]] >= 20 && NUMBER_WORDS[parts[1]] >= 1 && NUMBER_WORDS[parts[1]] <= 9) {
      return NUMBER_WORDS[parts[0]] + NUMBER_WORDS[parts[1]];
    }
    return null;
  }

  function formatISODate(d) {
    const dt = d instanceof Date ? d : new Date(d);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  }

  function parseISODateLocal(iso) {
    if (!isValidISODate(iso)) return null;
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  function addDaysDate(baseDate, days) {
    const d = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate());
    d.setDate(d.getDate() + days);
    return d;
  }

  function isValidISODate(str) {
    if (typeof str !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
    const [y, m, d] = str.split('-').map(Number);
    if (m < 1 || m > 12 || d < 1 || d > 31) return false;
    const dt = new Date(y, m - 1, d);
    return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
  }

  function isValidTime24(str) {
    if (typeof str !== 'string' || !/^\d{2}:\d{2}$/.test(str)) return false;
    const [h, m] = str.split(':').map(Number);
    return h >= 0 && h <= 23 && m >= 0 && m <= 59;
  }

  function normalizePriority(p) {
    const clean = String(p || 'Medium').trim().toLowerCase();
    return VALID_PRIORITIES.find(v => v.toLowerCase() === clean) || 'Medium';
  }

  function normalizeProjectStatus(s) {
    const clean = String(s || 'Not Started').trim().toLowerCase();
    return VALID_PROJECT_STATUSES.find(v => v.toLowerCase() === clean) || 'Not Started';
  }

  function normalizeScheduleCategory(c) {
    const clean = String(c || 'Editing').trim().toLowerCase();
    return VALID_SCHEDULE_CATS.find(v => v.toLowerCase() === clean) || 'Editing';
  }

  function normalizeRecurrence(rec) {
    if (!rec || typeof rec !== 'object') {
      return { freq: 'none', interval: 1, byDay: [] };
    }
    const freq = VALID_FREQS.includes(rec.freq) ? rec.freq : 'none';
    const interval = Math.max(1, Math.min(52, Math.round(Number(rec.interval) || 1)));
    const byDay = Array.isArray(rec.byDay)
      ? [...new Set(rec.byDay.map(d => String(d).toUpperCase()).filter(d => DAY_CODES.includes(d)))]
      : [];
    return { freq, interval, byDay: freq === 'weekly' ? byDay : [] };
  }

  function timeToMinutes(hhmm) {
    if (!isValidTime24(hhmm)) return 0;
    const [h, m] = hhmm.split(':').map(Number);
    return h * 60 + m;
  }

  function minutesToHHMM(mins) {
    const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(mins)));
    return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`;
  }

  function to24h(hourRaw, minRaw, meridiem) {
    let h = Number(hourRaw);
    const m = Number(minRaw || 0);
    if (Number.isNaN(h) || Number.isNaN(m) || m < 0 || m > 59) return null;
    if (meridiem) {
      const mer = meridiem.toLowerCase().replace(/\./g, '');
      if (h < 1 || h > 12) return null;
      if (mer === 'pm' && h !== 12) h += 12;
      if (mer === 'am' && h === 12) h = 0;
    } else if (h < 0 || h > 23) {
      return null;
    }
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  const COMPANY_BUSINESS_SUFFIXES = new Set([
    'studio', 'studios', 'apparel', 'media', 'film', 'films', 'production', 'productions',
    'agency', 'lab', 'labs', 'co', 'inc', 'ltd', 'llp', 'foods', 'cafe', 'kitchen', 'bakery',
    'fitness', 'motors', 'realty', 'events', 'design', 'designs', 'tech', 'digital', 'group',
    'wear', 'store', 'shop', 'works', 'collective', 'club', 'roasters', 'bistro', 'grill',
    'hotel', 'hotels', 'resort', 'spa', 'clinic', 'dental', 'clothing', 'co.', 'records', 'house'
  ]);
  const PREPOSITION_STOPS = new Set([
    'with', 'for', 'to', 'at', 'on', 'in', 'from', 'about', 'regarding', 'and', 'or', 'by', 'of',
    'is', 'are', 'was', 'were', 'be', 'it', 'its', 'that', 'this', 'as', 'called', 'named', 'titled'
  ]);
  const CLIENT_EVENT_HEADS = new Set([
    'call', 'calls', 'meeting', 'meetings', 'review', 'reviews', 'sync', 'feedback', 'shoot',
    'shoots', 'brief', 'update', 'updates', 'check', 'checkin', 'check-in', 'visit', 'demo',
    'pitch', 'work', 'project', 'projects', 'list', 'invoice', 'invoices', 'billing', 'onboarding',
    'deck', 'presentation', 'notes', 'note', 'task', 'tasks', 'deadline', 'delivery'
  ]);

  // Extract a clean company name and tell the caller exactly how many words were consumed
  // so trailing topic words (like "for Abel food reels 4") remain available for Project Name.
  function extractCompanyTokens(raw) {
    const tokens = String(raw || '').trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) return { company: '', consumedCount: 0 };
    const cleanTok = (t) => t.replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, '');
    const first = cleanTok(tokens[0]);
    if (!first) return { company: '', consumedCount: 0 };
    const firstLower = first.toLowerCase();
    if (COMPANY_STOPWORDS.has(firstLower) || PREPOSITION_STOPS.has(firstLower)) {
      return { company: '', consumedCount: 0 };
    }
    const kept = [first];
    const firstIsUpper = /^[A-Z]/.test(first);
    for (let i = 1; i < Math.min(3, tokens.length); i++) {
      const tok = cleanTok(tokens[i]);
      if (!tok) break;
      const lower = tok.toLowerCase();
      if (COMPANY_STOPWORDS.has(lower) || PREPOSITION_STOPS.has(lower)) break;
      const isUpper = /^[A-Z]/.test(tok);
      const isBizSuffix = COMPANY_BUSINESS_SUFFIXES.has(lower);
      if (firstIsUpper && !isUpper && !isBizSuffix) break;
      if (!firstIsUpper && !isBizSuffix) break;
      kept.push(tok);
    }
    return { company: titleCasePhrase(kept.join(' ')), consumedCount: kept.length };
  }

  function cleanCompanyCandidate(raw) {
    return extractCompanyTokens(raw).company;
  }

  function formatProjectNameFromTopic(topic) {
    const t = titleCasePhrase(String(topic || '').replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, ''));
    if (!t) return '';
    if (/\b(shoot|project|campaign|lookbook|reels?|videos?|ads?|launch|series|collection|promo|vlog|trailer|film)\b/i.test(t)) {
      return t;
    }
    // Single word like "food" -> "Food Shoot"
    return t.split(/\s+/).length === 1 ? `${t} Shoot` : t;
  }

  function detectScheduleCategory(text) {
    if (/\b(client\s+call|feedback\s+call|video\s+call|phone\s+call|zoom|google\s+meet|meeting|sync\s+call|call\s+with|sync\s+with)\b/i.test(text)) {
      return 'Client Call';
    }
    if (/\b(shoot|filming|production|camera\s+day|on\s+set|outdoor\s+shoot|studio\s+shoot)\b/i.test(text)) {
      return 'Shoot';
    }
    if (/\b(export|render|deliver|delivery|client\s+review|final\s+review|upload)\b/i.test(text)) {
      return 'Review / Export';
    }
    if (/\b(break|lunch|dinner|rest|nap|screen\s+reset)\b/i.test(text)) {
      return 'Break';
    }
    if (/\b(edit|editing|rough\s+cut|color\s+grade|colour\s+grade|sfx|sound\s+design|captions?|subtitles?|reel\s+\d+|cut\s+reel)\b/i.test(text)) {
      return 'Editing';
    }
    return 'Admin';
  }

  function defaultTitleForCategory(cat) {
    if (cat === 'Client Call') return 'Client Call';
    if (cat === 'Shoot') return 'Shoot';
    if (cat === 'Review / Export') return 'Review & Export';
    if (cat === 'Break') return 'Break';
    if (cat === 'Editing') return 'Editing Session';
    return '';
  }

  function escapeRegex(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // Build matchable aliases from saved companies like "CORE (Abel)" -> ["CORE (Abel)", "CORE", "Abel"]
  function buildCompanyAliasEntries(knownCompanies) {
    const entries = [];
    const seen = new Set();
    const addAlias = (alias, canonical) => {
      const a = String(alias || '').trim();
      const key = a.toLowerCase();
      if (!a || a.length < 2 || COMPANY_STOPWORDS.has(key) || seen.has(`${key}=>${canonical}`)) return;
      seen.add(`${key}=>${canonical}`);
      entries.push({ alias: a, key, canonical });
    };
    (Array.isArray(knownCompanies) ? knownCompanies : []).forEach(raw => {
      const canonical = String(raw || '').trim();
      if (!canonical) return;
      addAlias(canonical, canonical);
      const parenMatch = canonical.match(/^([^(]+?)\s*\(([^)]+)\)\s*$/);
      if (parenMatch) {
        addAlias(parenMatch[1], canonical);
        addAlias(parenMatch[2], canonical);
      }
    });
    // Sort longest alias first so "CORE (Abel)" wins over "CORE"
    return entries.sort((a, b) => b.alias.length - a.alias.length);
  }

  function matchKnownCompany(rawText, knownCompanies) {
    const entries = buildCompanyAliasEntries(knownCompanies);
    const text = String(rawText || '');
    for (const e of entries) {
      const re = new RegExp(`(?<![A-Za-z0-9])${escapeRegex(e.alias)}(?:'s)?(?![A-Za-z0-9])`, 'i');
      if (re.test(text)) return e.canonical;
    }
    return '';
  }

  // Find distinct saved company mentions ordered by character offset
  function findCompanyMentionsInText(text, knownCompanies) {
    const entries = buildCompanyAliasEntries(knownCompanies);
    const hits = [];
    for (const e of entries) {
      const re = new RegExp(`(?<![A-Za-z0-9])${escapeRegex(e.alias)}(?:'s)?(?![A-Za-z0-9])`, 'gi');
      let m;
      while ((m = re.exec(text)) !== null) {
        const start = m.index;
        const end = start + m[0].length;
        if (hits.some(h => !(end <= h.start || start >= h.end))) continue;
        hits.push({ start, end, canonical: e.canonical, raw: m[0] });
      }
    }
    return hits.sort((a, b) => a.start - b.start);
  }

  // Split multi-company / multi-schedule commands into independent clauses
  // without breaking single-item sentences like "for Abel, and it's about food, and it's for tomorrow".
  function splitMultiVoiceCommands(rawInput, knownCompanies) {
    const cleaned = clampText(rawInput, MAX_TRANSCRIPT_LEN).replace(/[’‘]/g, "'");
    if (!cleaned) return [];

    // Stage 1: explicit separators & multi-action cues
    const connectorRe = /(?:\s*;\s*|(?:,\s*|\s+)(?:and\s+with\s+that\s+(?:also\s+)?|with\s+that\s+also\s+|and\s+also\s+|as\s+well\s+as\s+|along\s+with\s+that\s+|plus\s+(?:also\s+)?|separately\s+|and\s+then\s+|then\s+also\s+)(?=(?:schedule|add|create|make|book|remind|another|for|of|with|put|set)\b)|(?:,\s*|\s+)(?:and\s+)?also\s+(?=(?:schedule|add|create|make|book|remind|another|a\s+shoot|a\s+project|a\s+task|for\s+|of\s+|with\s+))|(?:,\s*|\s+)(?:and\s+)?(?=another\s+(?:schedule|project|shoot|task|block|reminder)\s+(?:for|of|with)\b))/i;

    const rawParts = cleaned
      .split(connectorRe)
      .map(s => s.trim().replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, ''))
      .filter(Boolean);

    // Stage 2: if a single part still names 2+ distinct saved companies in separate clauses,
    // split right before the next distinct company mention (only when actionable tokens exist in both halves)
    const stage2 = [];
    const actionableRe = /\b(?:reels?|tomorrow|today|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{1,2}(?::\d{2})?\s*(?:am|pm)|shoot|project|task|call|edit|editing|schedule|deliver|give|send)\b/i;

    for (const part of rawParts) {
      const mentions = findCompanyMentionsInText(part, knownCompanies);
      const uniqueCanon = [...new Set(mentions.map(h => h.canonical))];
      if (uniqueCanon.length < 2) {
        stage2.push(part);
        continue;
      }
      // Split right before each transition to a DIFFERENT canonical company
      let sliceStart = 0;
      let prevCanon = mentions[0].canonical;
      const chunks = [];
      for (let i = 1; i < mentions.length; i++) {
        if (mentions[i].canonical === prevCanon) continue;
        // Walk backwards over short lead words ("for", "of", "with", "schedule", "and", ",")
        let cut = mentions[i].start;
        const prefix = part.slice(sliceStart, cut);
        const leadBack = prefix.match(/(?:,\s*|\s+)(?:and\s+)?(?:(?:also\s+)?(?:schedule|add|create|make|book|another\s+schedule|another\s+project|another\s+task)\s+)?(?:for|of|with)?\s*$/i);
        if (leadBack) cut = sliceStart + prefix.length - leadBack[0].length;
        const left = part.slice(sliceStart, cut).trim().replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, '');
        const right = part.slice(cut).trim().replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, '');
        if (left && right && actionableRe.test(left) && actionableRe.test(right)) {
          chunks.push(left);
          sliceStart = cut;
          prevCanon = mentions[i].canonical;
        }
      }
      const tail = part.slice(sliceStart).trim().replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, '');
      if (tail) chunks.push(tail);
      chunks.forEach(c => stage2.push(c));
    }

    // Drop meta-only fragments like "I have registered two companies CORE and GROWING" when real actionable clauses exist
    const filtered = stage2.filter(seg => actionableRe.test(seg) || seg.split(/\s+/).length >= 3);
    const nonMeta = filtered.filter(seg => !/\b(?:have\s+registered|registered\s+two|two\s+companies)\b/i.test(seg) || /\b(?:reels?|tomorrow|today|\d{1,2}\s*(?:am|pm))\b/i.test(seg));
    return nonMeta.length ? nonMeta : (stage2.length ? stage2 : [cleaned]);
  }

  // Resolve conversational self-corrections like "make it 6 reels, no wait 5"
  // or "for Abel, actually Nike" before clause extraction runs.
  function applySelfCorrections(text, warnings) {
    let out = String(text || '');
    const cue = '(?:no\\s+wait|wait\\s+no|wait|actually|sorry|i\\s+mean|i\\s+meant|scratch\\s+that|make\\s+that|rather|change\\s+(?:it|that)\\s+to|instead\\s+make\\s+it)';
    const dateTokAlt = '(?:day\\s+after\\s+tomorrow|tomorrow|today|tonight|sundays?|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?)';

    // 1. Reel count corrections ("make it 6 reels, no wait 5", "reels are 4, actually 5")
    const reelCorr1 = new RegExp(`\\b(${NUM_TOKEN_ALT})\\s+reels?\\s*[,;.]?\\s*${cue}\\s+(${NUM_TOKEN_ALT})(?:\\s+reels?)?\\b`, 'gi');
    out = out.replace(reelCorr1, (_, oldRaw, newRaw) => {
      const a = parseSpokenNumber(oldRaw);
      const b = parseSpokenNumber(newRaw);
      if (b === null || b < 1) return _;
      if (Array.isArray(warnings)) warnings.push(`Correction applied: ${a ?? oldRaw} → ${Math.round(b)} reels.`);
      return `${Math.round(b)} reels`;
    });
    const reelCorr2 = new RegExp(`\\b(reels?\\s+(?:are|is|count|:|=)?\\s*)(${NUM_TOKEN_ALT})\\s*[,;.]?\\s*${cue}\\s+(${NUM_TOKEN_ALT})(?:\\s+reels?)?\\b`, 'gi');
    out = out.replace(reelCorr2, (_, lead, oldRaw, newRaw) => {
      const a = parseSpokenNumber(oldRaw);
      const b = parseSpokenNumber(newRaw);
      if (b === null || b < 1) return _;
      if (Array.isArray(warnings)) warnings.push(`Correction applied: ${a ?? oldRaw} → ${Math.round(b)} reels.`);
      return `reels ${Math.round(b)}`;
    });

    // 2. Time corrections ("at 5 pm, no wait 6 pm")
    const timeCorr = new RegExp(`\\b(\\d{1,2}(?::\\d{2})?\\s*(?:am|pm))\\s*[,;.]?\\s*${cue}\\s+(\\d{1,2}(?::\\d{2})?\\s*(?:am|pm))\\b`, 'gi');
    out = out.replace(timeCorr, (_, oldT, newT) => {
      if (Array.isArray(warnings)) warnings.push(`Correction applied: ${oldT.trim()} → ${newT.trim()}.`);
      return newT.trim();
    });

    // 3. Date corrections ("tomorrow, actually Friday")
    const dateCorr = new RegExp(`\\b(${dateTokAlt})\\s*[,;.]?\\s*${cue}\\s+(?:on\\s+|for\\s+)?(${dateTokAlt})\\b`, 'gi');
    out = out.replace(dateCorr, (_, oldD, newD) => {
      if (Array.isArray(warnings)) warnings.push(`Correction applied: ${oldD.trim()} → ${newD.trim()}.`);
      return newD.trim();
    });

    // 4. Company corrections ("for Abel, no wait Nike")
    const compCorr = new RegExp(`\\b(for|with)\\s+([A-Za-z][A-Za-z0-9&'.-]*)\\s*[,;.]?\\s*${cue}\\s+(?:for\\s+|with\\s+)?([A-Za-z][A-Za-z0-9&'.-]*)\\b`, 'gi');
    out = out.replace(compCorr, (full, prep, oldC, newC) => {
      if (COMPANY_STOPWORDS.has(oldC.toLowerCase()) || COMPANY_STOPWORDS.has(newC.toLowerCase())) return full;
      if (Array.isArray(warnings)) warnings.push(`Correction applied: ${oldC} → ${newC}.`);
      return `${prep} ${newC}`;
    });

    // 5. Topic corrections ("about shoes, actually food")
    const topicCorr = new RegExp(`\\b(about|regarding)\\s+([^,.;]+?)\\s*[,;.]?\\s*${cue}\\s+(?:about\\s+)?([^,.;]+?)(?=\\s*(?:,|\\.|\\band\\b|\\bfor\\b|\\bdeadline\\b|\\bstatus\\b|\\brate\\b|\\bnotes?\\b|\\bmake\\b|\\d+\\s+reels?\\b|$))`, 'gi');
    out = out.replace(topicCorr, (_, prep, oldTopic, newTopic) => {
      const cleanOld = oldTopic.trim();
      const cleanNew = newTopic.trim();
      if (!cleanNew || /^(?:make|set|put|keep|leave)\b/i.test(cleanNew)) return _;
      if (Array.isArray(warnings)) warnings.push(`Correction applied: "${cleanOld}" → "${cleanNew}".`);
      return `${prep} ${cleanNew}`;
    });

    return out.replace(/\s+/g, ' ').trim();
  }

  // --- Core Smart Conversational Parser ---
  function parseVoiceCommand(rawInput, referenceDate, options) {
    const ref = referenceDate instanceof Date && !Number.isNaN(referenceDate.getTime())
      ? new Date(referenceDate.getTime())
      : new Date();
    const opts = options && typeof options === 'object' ? options : {};
    const knownCompanies = Array.isArray(opts.knownCompanies)
      ? [...opts.knownCompanies].filter(Boolean).sort((a, b) => b.length - a.length)
      : [];
    const defaultRate = Number.isFinite(Number(opts.defaultRate)) && Number(opts.defaultRate) > 0
      ? Number(opts.defaultRate)
      : 3500;

    const rawTranscript = clampText(rawInput, MAX_TRANSCRIPT_LEN);
    const warnings = [];

    if (!rawTranscript) {
      return {
        target: 'task',
        title: '',
        projectName: '',
        company: '',
        date: formatISODate(ref),
        deadline: formatISODate(ref),
        time: null,
        durationMins: 30,
        category: 'Admin',
        totalReels: 4,
        completedReels: 0,
        status: 'Not Started',
        ratePerReel: defaultRate,
        autoCreateTasks: true,
        recurrence: { freq: 'none', interval: 1, byDay: [] },
        priority: 'Medium',
        notes: '',
        rawTranscript: '',
        warnings: ['No speech text received — speak or type a command.']
      };
    }

    // Normalize common Indian/UK/US STT quirks ("5.30 p.m." -> "5:30 pm", "it’s" -> "it's"),
    // resolve self-corrections ("make it 6 reels, no wait 5"), THEN strip hesitations.
    let work = rawTranscript
      .replace(/[’‘]/g, "'")
      .replace(/\b([ap])\.\s*m\.?/gi, (_, ap) => `${ap.toLowerCase()}m`)
      .replace(/\b(\d{1,2})\.(\d{2})\s*(am|pm)\b/gi, '$1:$2 $3')
      .replace(/\s+/g, ' ')
      .replace(/[!?]+$/g, '')
      .replace(/\.+$/g, '')
      .trim();

    work = applySelfCorrections(work, warnings);

    work = work
      .replace(/\b(?:uh+|um+|er+|ah+|hmm+|what\s+(?:we|you)\s+(?:call|say)|you\s+know|i\s+mean)\b[,\s]*/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const originalNorm = work;

    // Detect Intent BEFORE stripping phrases
    const explicitProjectIntent =
      /\b(?:shoot\s+project|new\s+project|reel\s+project|video\s+project|project\s+(?:for|about|called|named)|(?:create|make|add|start|build|open)\s+(?:me\s+)?(?:a\s+|an\s+|new\s+)*(?:shoot\s+)?project|(?:create|make|add|book)\s+(?:me\s+)?(?:a\s+|an\s+|new\s+)*shoot\s+for)\b/i.test(originalNorm) ||
      new RegExp(`\\b(?:make|create|add|start|set|change)\\s+(?:it\\s+|me\\s+|that\\s+)?${NUM_TOKEN_ALT}\\s+reels?\\b`, 'i').test(originalNorm) ||
      (/\breels?\b/i.test(originalNorm) && /\b(?:status|rate|per\s+reel|deadline|project|total\s+reels|reels?\s+(?:are|is|count)|number\s+of\s+reels)\b/i.test(originalNorm) && !/\b(?:schedule\s+(?:a\s+)?(?:block|call|slot|meeting)|from\s+\d+\s*(?:am|pm)?\s+to\s+\d+)\b/i.test(originalNorm));

    const explicitScheduleIntent = !explicitProjectIntent && (
      /\b(?:schedule|calendar|time\s*block|schedule\s+block|block\s+(?:for|from|at)|slot\s+for|client\s+call|feedback\s+call|meeting\s+(?:with|at|on|for)|sync\s+(?:with|at|on|call)|editing\s+(?:block|slot|session|sprint)|color\s+grade|colour\s+grade|shoot\s+with)\b/i.test(originalNorm) ||
      /\bfrom\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s+(?:to|till|until|-|–)\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/i.test(originalNorm) ||
      new RegExp(`\\bfor\\s+(?:${NUM_TOKEN_ALT}|half\\s+an?)\\s*(?:hours?|hrs?|minutes?|mins?)\\b`, 'i').test(originalNorm)
    );

    const detectedCategory = detectScheduleCategory(originalNorm);

    const removeMatch = (re) => {
      const m = work.match(re);
      if (m) {
        work = work.replace(re, ' ').replace(/\s+/g, ' ').trim();
        return m;
      }
      return null;
    };

    // 1. Extract explicit trailing notes clause ("notes confirm music track")
    let notes = '';
    const notesMatch = removeMatch(/[,.;]?\s*\b(?:with\s+)?(?:notes?|remarks?|memo|details?)\s*(?:is|are|:|-)?\s+(.+)$/i);
    if (notesMatch && notesMatch[1]) {
      notes = capitalizeFirst(clampText(notesMatch[1], MAX_NOTES_LEN));
    }

    // 2. Extract priority
    let priority = 'Medium';
    if (removeMatch(/\b(?:urgent|urgently|asap|critical|p0|p1)\b/i)) {
      priority = 'Urgent';
    } else if (removeMatch(/\b(?:high\s+priority|top\s+priority|important|priority\s+high)\b/i)) {
      priority = 'High';
    } else if (removeMatch(/\b(?:low\s+priority|not\s+urgent|whenever|priority\s+low)\b/i)) {
      priority = 'Low';
    } else if (removeMatch(/\b(?:medium\s+priority|normal\s+priority)\b/i)) {
      priority = 'Medium';
    }

    // 3. Extract recurrence
    let recurrence = { freq: 'none', interval: 1, byDay: [] };
    const dayAlt = 'sundays?|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sun|mon|tues?|weds?|thurs?|fri|sat';
    const everyDaysRe = new RegExp(`\\bevery\\s+((?:${dayAlt})(?:\\s*(?:,|and|&)\\s*(?:${dayAlt}))*)\\b`, 'i');
    const everyDaysMatch = removeMatch(everyDaysRe);
    if (everyDaysMatch) {
      const tokens = everyDaysMatch[1].toLowerCase().match(new RegExp(`\\b(?:${dayAlt})\\b`, 'g')) || [];
      const codes = [...new Set(tokens.map(t => DAY_CODES[DAY_WORD_TO_INDEX[t]]).filter(Boolean))];
      if (codes.length) recurrence = { freq: 'weekly', interval: 1, byDay: codes };
    } else if (removeMatch(/\b(?:every\s+weekdays?|on\s+weekdays?|weekdays)\b/i)) {
      recurrence = { freq: 'weekly', interval: 1, byDay: ['MO', 'TU', 'WE', 'TH', 'FR'] };
    } else if (removeMatch(/\b(?:every\s+weekends?|on\s+weekends?|weekends)\b/i)) {
      recurrence = { freq: 'weekly', interval: 1, byDay: ['SA', 'SU'] };
    } else if (removeMatch(/\b(?:every\s+day|daily|each\s+day)\b/i)) {
      recurrence = { freq: 'daily', interval: 1, byDay: [] };
    } else if (removeMatch(/\b(?:every\s+week|weekly|each\s+week)\b/i)) {
      recurrence = { freq: 'weekly', interval: 1, byDay: [DAY_CODES[ref.getDay()]] };
    } else if (removeMatch(/\b(?:every\s+month|monthly|each\s+month)\b/i)) {
      recurrence = { freq: 'monthly', interval: 1, byDay: [] };
    }

    // 4. Extract project status (and strip vague "keep the status like that")
    let status = 'Not Started';
    if (removeMatch(/\b(?:and\s+)?(?:keep|leave|set)\s+(?:the\s+)?status\s+(?:like\s+that|as\s+it\s+is|the\s+same|same|default|normal|open|unchanged)\b/i)) {
      status = 'Not Started';
    } else if (removeMatch(/\b(?:status\s*(?:is|to|as|:)?\s*)?(?:delivered|sent\s+to\s+client)\b/i)) {
      status = 'Delivered';
    } else if (removeMatch(/\b(?:status\s*(?:is|to|as|:)?\s*)?(?:under\s+review|in\s+review|for\s+review|client\s+review)\b/i)) {
      status = 'Under Review';
    } else if (removeMatch(/\b(?:status\s*(?:is|to|as|:)?\s*)?(?:in\s+progress|ongoing|working\s+on\s+it)\b/i)) {
      status = 'In Progress';
    } else if (removeMatch(/\bstatus\s*(?:is|to|as|:)?\s*(?:completed|finished|done)\b/i)) {
      status = 'Completed';
    } else if (removeMatch(/\b(?:status\s*(?:is|to|as|:)?\s*)?(?:not\s+started|pending|queued|upcoming)\b/i)) {
      status = 'Not Started';
    }

    // 5. Extract completedReels & totalReels (including ranges like "four or five")
    let totalReels = null;
    let completedReels = 0;

    let compMatch =
      removeMatch(new RegExp(`\\b(${NUM_TOKEN_ALT})\\s+reels?\\s+(?:are\\s+|is\\s+)?(?:already\\s+)?(?:done|completed|finished|edited)\\b`, 'i')) ||
      removeMatch(new RegExp(`\\b(?:already\\s+)?(?:completed|finished|done)\\s+(${NUM_TOKEN_ALT})\\s+reels?\\b`, 'i'));
    if (!compMatch && (explicitProjectIntent || /\breels?\b/i.test(originalNorm))) {
      compMatch =
        removeMatch(new RegExp(`(?:^|[,;])\\s*(${NUM_TOKEN_ALT})\\s+(?:of\\s+them\\s+)?(?:are\\s+|is\\s+)?(?:already\\s+)?(?:done|completed|finished|edited)\\b`, 'i')) ||
        removeMatch(new RegExp(`\\b(${NUM_TOKEN_ALT})\\s+(?:of\\s+them|are|is|already)\\s+(?:already\\s+)?(?:done|completed|finished|edited)\\b`, 'i'));
    }
    if (compMatch) {
      const n = parseSpokenNumber(compMatch[1]);
      if (n !== null && n >= 0) completedReels = Math.round(n);
    }

    const reelRangeRe1 = new RegExp(`\\b(?:and\\s+)?(?:the\\s+)?(?:number\\s+of\\s+|total\\s+)?reels?\\s+(?:are|is|count\\s+is|count|:|-)?\\s*(${NUM_TOKEN_ALT})\\s*(?:or|to|-|–)\\s*(${NUM_TOKEN_ALT})\\b`, 'i');
    const reelRangeRe2 = new RegExp(`\\b(${NUM_TOKEN_ALT})\\s*(?:or|to|-|–)\\s*(${NUM_TOKEN_ALT})\\s+(?:vertical\\s+|campaign\\s+|product\\s+|food\\s+|edit\\s+)?reels?\\b`, 'i');
    const rangeMatch = removeMatch(reelRangeRe1) || removeMatch(reelRangeRe2);
    if (rangeMatch) {
      const a = parseSpokenNumber(rangeMatch[1]);
      const b = parseSpokenNumber(rangeMatch[2]);
      if (a !== null && b !== null) {
        const lo = Math.min(a, b);
        const hi = Math.max(a, b);
        totalReels = Math.max(1, Math.min(200, Math.round(hi)));
        warnings.push(`Heard range ${lo}–${hi} reels — set to ${totalReels}, adjust if needed.`);
      }
    }

    if (totalReels === null) {
      const singleRe1 = new RegExp(`\\b(?:and\\s+)?(?:the\\s+)?(?:number\\s+of\\s+|total\\s+)?reels?(?:\\s*(?:are|is|count\\s+is|count|:|-|=)\\s*|\\s+)(${NUM_TOKEN_ALT})\\b`, 'i');
      const singleRe2 = new RegExp(`\\b(${NUM_TOKEN_ALT})\\s+(?:vertical\\s+|campaign\\s+|product\\s+|food\\s+|edit\\s+|total\\s+)?reels?\\b`, 'i');
      const singleMatch = removeMatch(singleRe1) || ((explicitProjectIntent || explicitScheduleIntent || /\b(?:deliver|give|send|submit|shoot|edit)\b/i.test(originalNorm)) ? removeMatch(singleRe2) : null);
      if (singleMatch) {
        const n = parseSpokenNumber(singleMatch[1]);
        if (n !== null && n >= 1) totalReels = Math.min(200, Math.round(n));
      }
    }

    if (totalReels !== null && completedReels > totalReels) {
      totalReels = completedReels;
    }

    // 6. Extract rate per reel ("rate 4000", "at 3.5k per reel", "₹3500 per reel")
    let ratePerReel = defaultRate;
    const rateMatch =
      removeMatch(/\b(?:rate|price|charge|fee|budget)\s*(?:per\s+reel)?\s*(?:is|of|at|:|-)?\s*(?:₹|rs\.?|inr|\$|usd|€|£)?\s*(\d+(?:\.\d+)?k?)\s*(?:per\s+reel|a\s+reel|each)?\b/i) ||
      removeMatch(/\b(?:at\s+)?(?:₹|rs\.?|inr|\$|usd|€|£)?\s*(\d+(?:\.\d+)?k?)\s+(?:per|a|each)\s+reel\b/i);
    if (rateMatch) {
      const rVal = parseSpokenNumber(rateMatch[1]);
      if (rVal !== null && rVal >= 0) ratePerReel = rVal;
    }

    // 7. Extract time range ("from 2 pm to 4 pm", "from 2 to 4 pm") OR time + duration
    let time = null;
    let durationMins = explicitScheduleIntent ? 60 : 30;
    const rangeTimeMatch = removeMatch(/\b(?:from\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s+(?:to|till|until|-|–)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
    if (rangeTimeMatch) {
      const endMer = rangeTimeMatch[6];
      const startMer = rangeTimeMatch[3] || endMer;
      const st = to24h(rangeTimeMatch[1], rangeTimeMatch[2], startMer);
      const en = to24h(rangeTimeMatch[4], rangeTimeMatch[5], endMer);
      if (st && en) {
        time = st;
        const diff = timeToMinutes(en) - timeToMinutes(st);
        if (diff >= 15) durationMins = Math.min(480, diff);
      }
    }

    // Explicit duration ("for 2 hours", "for 45 minutes", "for half an hour")
    if (removeMatch(/\bfor\s+(?:half\s+an?\s+hour|half\s+hour)\b/i)) {
      durationMins = 30;
    } else if (removeMatch(/\bfor\s+(?:an?\s+hour\s+and\s+a?\s*half|1\.5\s*(?:hours?|hrs?))\b/i)) {
      durationMins = 90;
    } else {
      const durMatch = removeMatch(new RegExp(`\\bfor\\s+(${NUM_TOKEN_ALT}|\\d+\\.\\d+)\\s*(hours?|hrs?|minutes?|mins?)\\b`, 'i'));
      if (durMatch) {
        const val = parseSpokenNumber(durMatch[1]);
        const isHr = /^h/i.test(durMatch[2]);
        if (val !== null && val > 0) {
          durationMins = Math.max(15, Math.min(480, Math.round(isHr ? val * 60 : val)));
        }
      }
    }

    // Single start time
    let explicitDateFound = false;
    let dateObj = null;
    if (!time) {
      const tAtAmPm = removeMatch(/\b(?:at\s+|around\s+|by\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
      if (tAtAmPm) {
        time = to24h(tAtAmPm[1], tAtAmPm[2], tAtAmPm[3]);
      } else {
        const t24 = removeMatch(/\b(?:at\s+|around\s+|by\s+)?([01]?\d|2[0-3]):([0-5]\d)\b/i);
        if (t24) time = to24h(t24[1], t24[2], null);
        else if (removeMatch(/\b(?:at\s+)?(?:noon|midday)\b/i)) time = '12:00';
        else if (removeMatch(/\b(?:at\s+)?midnight\b/i)) time = '00:00';
        else if (removeMatch(/\b(?:in\s+the\s+|this\s+)?morning\b/i)) time = '09:00';
        else if (removeMatch(/\b(?:in\s+the\s+|this\s+)?afternoon\b/i)) time = '14:00';
        else if (removeMatch(/\b(?:in\s+the\s+|this\s+)?evening\b/i)) time = '18:00';
        else if (removeMatch(/\btonight\b/i)) {
          time = '20:00';
          dateObj = addDaysDate(ref, 0);
          explicitDateFound = true;
        } else if (removeMatch(/\b(?:at\s+)?night\b/i)) {
          time = '20:00';
        }
      }
    }

    // 8. Extract date (supports "it's for tomorrow", "deadline is Friday", "due 5 Jan", etc.)
    const monthAlt = 'january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec';
    const dateLead = '(?:(?:and\\s+)?(?:it\'?s\\s+|deadline\\s+(?:is\\s+|on\\s+)?|due\\s+(?:date\\s+(?:is\\s+)?)?|for\\s+|on\\s+|by\\s+))?';

    const isoMatch = !explicitDateFound && removeMatch(new RegExp(`${dateLead}\\b(\\d{4}-\\d{2}-\\d{2})\\b`, 'i'));
    if (isoMatch && isValidISODate(isoMatch[1])) {
      dateObj = parseISODateLocal(isoMatch[1]);
      explicitDateFound = true;
    }
    if (!explicitDateFound && removeMatch(new RegExp(`${dateLead}\\bday\\s+after\\s+tomorrow\\b`, 'i'))) {
      dateObj = addDaysDate(ref, 2); explicitDateFound = true;
    }
    if (!explicitDateFound && removeMatch(new RegExp(`${dateLead}\\btomorrow\\b`, 'i'))) {
      dateObj = addDaysDate(ref, 1); explicitDateFound = true;
    }
    if (!explicitDateFound && removeMatch(new RegExp(`${dateLead}\\btoday\\b`, 'i'))) {
      dateObj = addDaysDate(ref, 0); explicitDateFound = true;
    }
    const inDaysMatch = !explicitDateFound && removeMatch(new RegExp(`${dateLead}\\bin\\s+(${NUM_TOKEN_ALT})\\s+(day|days|week|weeks)\\b`, 'i'));
    if (inDaysMatch) {
      const count = Math.min(365, Math.max(1, parseSpokenNumber(inDaysMatch[1]) || 1));
      const mult = inDaysMatch[2].toLowerCase().startsWith('week') ? 7 : 1;
      dateObj = addDaysDate(ref, count * mult); explicitDateFound = true;
    }
    const dMonthDay = !explicitDateFound && removeMatch(new RegExp(`${dateLead}\\b(${monthAlt})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s*(\\d{4}))?\\b`, 'i'));
    if (dMonthDay) {
      const mo = MONTH_WORD_TO_INDEX[dMonthDay[1].toLowerCase()];
      const dy = Number(dMonthDay[2]);
      const yr = dMonthDay[3] ? Number(dMonthDay[3]) : ref.getFullYear();
      const cand = new Date(yr, mo, dy);
      if (cand.getMonth() === mo && cand.getDate() === dy) {
        if (!dMonthDay[3] && cand < addDaysDate(ref, 0)) cand.setFullYear(yr + 1);
        dateObj = cand; explicitDateFound = true;
      }
    }
    const dDayMonth = !explicitDateFound && removeMatch(new RegExp(`${dateLead}\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${monthAlt})(?:,?\\s*(\\d{4}))?\\b`, 'i'));
    if (dDayMonth) {
      const dy = Number(dDayMonth[1]);
      const mo = MONTH_WORD_TO_INDEX[dDayMonth[2].toLowerCase()];
      const yr = dDayMonth[3] ? Number(dDayMonth[3]) : ref.getFullYear();
      const cand = new Date(yr, mo, dy);
      if (cand.getMonth() === mo && cand.getDate() === dy) {
        if (!dDayMonth[3] && cand < addDaysDate(ref, 0)) cand.setFullYear(yr + 1);
        dateObj = cand; explicitDateFound = true;
      }
    }
    const slashMatch = !explicitDateFound && removeMatch(new RegExp(`${dateLead}\\b(\\d{1,2})/(\\d{1,2})(?:/(\\d{2,4}))?\\b`, 'i'));
    if (slashMatch) {
      const dy = Number(slashMatch[1]);
      const mo = Number(slashMatch[2]) - 1;
      let yr = slashMatch[3] ? Number(slashMatch[3]) : ref.getFullYear();
      if (yr < 100) yr += 2000;
      const cand = new Date(yr, mo, dy);
      if (mo >= 0 && mo <= 11 && cand.getMonth() === mo && cand.getDate() === dy) {
        if (!slashMatch[3] && cand < addDaysDate(ref, 0)) cand.setFullYear(yr + 1);
        dateObj = cand; explicitDateFound = true;
      }
    }
    const nextDayRe = new RegExp(`${dateLead}\\b(?:(next|this)\\s+)?(sundays?|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?)\\b`, 'i');
    const nextDayMatch = !explicitDateFound && removeMatch(nextDayRe);
    if (nextDayMatch) {
      const mod = (nextDayMatch[1] || '').toLowerCase();
      const targetIdx = DAY_WORD_TO_INDEX[nextDayMatch[2].toLowerCase()];
      let diff = (targetIdx - ref.getDay() + 7) % 7;
      if (mod === 'next') diff = diff === 0 ? 7 : diff;
      else if (diff === 0 && time && timeToMinutes(time) <= ref.getHours() * 60 + ref.getMinutes()) diff = 7;
      dateObj = addDaysDate(ref, diff); explicitDateFound = true;
    }

    if (!explicitDateFound && recurrence.freq === 'weekly' && recurrence.byDay.length) {
      const refMins = ref.getHours() * 60 + ref.getMinutes();
      let bestOffset = 7;
      recurrence.byDay.forEach(code => {
        const idx = DAY_CODES.indexOf(code);
        let diff = (idx - ref.getDay() + 7) % 7;
        if (diff === 0 && time && timeToMinutes(time) <= refMins) diff = 7;
        if (diff < bestOffset) bestOffset = diff;
      });
      dateObj = addDaysDate(ref, bestOffset); explicitDateFound = true;
    }
    if (!explicitDateFound) {
      dateObj = addDaysDate(ref, 0);
      if (time && !explicitProjectIntent && timeToMinutes(time) <= ref.getHours() * 60 + ref.getMinutes()) {
        dateObj = addDaysDate(ref, 1);
        warnings.push('That time has passed today — defaulted to tomorrow.');
      }
    }

    // 9. Extract Company / Client (supports saved company aliases like "CORE" -> "CORE (Abel)" and possessives like "CORE's")
    let company = '';
    const aliasEntries = buildCompanyAliasEntries(knownCompanies);
    for (const entry of aliasEntries) {
      const re = new RegExp(`(?:\\b(?:for|with|of|client|company|brand|from)\\s+)?(?<![A-Za-z0-9])${escapeRegex(entry.alias)}(?:'s)?(?![A-Za-z0-9])`, 'i');
      const m = work.match(re);
      if (!m) continue;
      const hasLead = /\b(?:for|with|of|client|company|brand|from)\s+/i.test(m[0]);
      const hasPossessive = /'s\b/i.test(m[0]);
      if (explicitProjectIntent || explicitScheduleIntent || hasLead || hasPossessive) {
        if (!/^remind\s+me\s+to\s+call/i.test(originalNorm) || /\b(?:for|with|client|company)\b/i.test(m[0])) {
          work = work.replace(re, ' ').replace(/\s+/g, ' ').trim();
          company = entry.canonical;
          break;
        }
      }
    }

    // Otherwise extract explicit client/company phrase ("for Abel", "client is Nike", "with Kora Apparel")
    const consumeLeadingCompanyMatch = (re) => {
      const m = work.match(re);
      if (!m) return '';
      const rawTail = m[2] || m[1] || '';
      const headWord = rawTail.trim().split(/\s+/)[0].replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, '').toLowerCase();
      if (re.source.includes('client|company|brand') && CLIENT_EVENT_HEADS.has(headWord)) return '';
      const parsed = extractCompanyTokens(rawTail);
      if (!parsed.company || parsed.consumedCount === 0) return '';
      const lead = m[1] || '';
      const tailTokens = rawTail.trim().split(/\s+/).slice(0, parsed.consumedCount);
      const exactRemove = new RegExp(`\\b${escapeRegex(lead)}${tailTokens.map(escapeRegex).join('\\s+')}\\b`, 'i');
      work = work.replace(exactRemove, ' ').replace(/\s+/g, ' ').trim();
      return parsed.company;
    };

    if (!company) {
      company = consumeLeadingCompanyMatch(/\b((?:client|company|brand)\s+(?:name\s+)?(?:is\s+|:\s*)?)([A-Za-z][A-Za-z0-9&'.-]*(?:\s+[A-Za-z][A-Za-z0-9&'.-]*){0,2})/i);
    }
    if (!company) {
      const stopAhead = '(?=\\s*(?:,|\\.|\\band\\b|\\bit\'?s\\b|\\babout\\b|\\bregarding\\b|\\bcalled\\b|\\bnamed\\b|\\bto\\b|\\bon\\b|\\bat\\b|\\bfrom\\b|\\bfor\\b|\\bwith\\b|\\bdeadline\\b|\\bdue\\b|\\bstatus\\b|\\brate\\b|\\bnotes?\\b|\\breels?\\b|\\bevery\\b|$))';
      const forRe = new RegExp(`\\b(for\\s+(?:the\\s+|client\\s+|company\\s+)?)([A-Za-z][A-Za-z0-9&'.-]*(?:\\s+[A-Za-z][A-Za-z0-9&'.-]*){0,2})${stopAhead}`, 'i');
      if (explicitProjectIntent || explicitScheduleIntent || /\b(?:project|shoot|task|send|make|create|deliver|call)\b/i.test(originalNorm)) {
        company = consumeLeadingCompanyMatch(forRe);
      }
    }
    if (!company && explicitScheduleIntent) {
      const stopAhead = '(?=\\s*(?:,|\\.|\\band\\b|\\bit\'?s\\b|\\babout\\b|\\bregarding\\b|\\bfrom\\b|\\bon\\b|\\bat\\b|\\bto\\b|\\bfor\\b|\\bnotes?\\b|\\bevery\\b|$))';
      const withRe = new RegExp(`\\b(with\\s+)([A-Za-z][A-Za-z0-9&'.-]*(?:\\s+[A-Za-z][A-Za-z0-9&'.-]*){0,2})${stopAhead}`, 'i');
      company = consumeLeadingCompanyMatch(withRe);
    }

    // 10. Extract "about <topic>" / "called <name>" / "named <name>"
    let topic = '';
    const aboutRe = /(?:,?\s*\band\b\s*)?\b(?:it'?s\s+|that'?s\s+)?(?:about|regarding|topic\s+is|theme\s+is|called|named|titled)\s+(?:a\s+|an\s+|the\s+)?([^,.]+?)(?=\s*(?:,|\band\s+(?:it'?s|that'?s|the|keep|leave|set|make|put|for|due|deadline|status|rate|reels?|notes?|priority|at|from|with)\b|\bfor\b|\bdeadline\b|\bstatus\b|\brate\b|\bnotes?\b|$))/i;
    const aboutMatch = removeMatch(aboutRe);
    if (aboutMatch && aboutMatch[1]) {
      topic = aboutMatch[1]
        .replace(/\b(?:shoot|project|video)\s*$/i, m => m)
        .replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, '')
        .trim();
    }

    // 11. Strip conversational filler from remaining text to build clean short title
    let cleaned = work
      .replace(/,?\s*\band\s+(?:it'?s|that'?s|the|keep|leave|set|make|please)\b/gi, ' ')
      .replace(/\b(?:i'?m\s+saying(?:\s+that)?|what\s+i\s+meant\s+to\s+say|kind\s+of|sort\s+of|which\s+i\s+(?:have|need|want)\s+to\s+give|i\s+(?:have|need|want)\s+to\s+give|i\s+want\s+to|another\s+(?:schedule|project|task|block)?|alag\s+se|where)\b/gi, ' ')
      .replace(/\b(?:it'?s\s+for|it'?s|that'?s|which\s+is|like\s+that|keep\s+it|keep\s+that|for\s+me|please|hey|hi|ok|okay|yo|actually|basically)\b/gi, ' ')
      .replace(/\b(?:i\s+want(?:\s+you)?\s+to|could\s+you|can\s+you|would\s+you)\b/gi, ' ')
      .replace(/\b(?:create\s+me|make\s+me|add\s+me|schedule\s+me|book\s+me|set\s+up)\b/gi, ' ')
      .replace(/^(?:remind\s+me\s+to|remind\s+me\s+about|remind\s+me|set\s+a?\s*reminder\s+(?:to|for)|add\s+a?\s*(?:new\s+)?(?:task|reminder|event|block)\s*(?:to|for)?|create\s+a?\s*(?:new\s+)?(?:shoot\s+)?(?:project|task|reminder|event|block)\s*(?:to|for)?|make\s+a?\s*(?:new\s+)?(?:shoot\s+)?(?:project|task|reminder|event|block)\s*(?:to|for)?|schedule\s+(?:a\s+|an\s+|another\s+)?(?:time\s*block|block|slot|schedule)?\s*(?:for|to|of)?|book\s+(?:a\s+|an\s+)?|add|create|make|todo|to\s+do|schedule)\s*/i, '')
      .replace(/\b(?:shoot\s+project|new\s+project|project|time\s*block|schedule\s+block|schedule)\b/gi, ' ')
      .replace(/\b(?:number\s+of|total\s+reels|reels\s+are|reels\s+is)\b/gi, ' ')
      .replace(/\b(?:deadline|due\s+date|due)\b/gi, ' ')
      .replace(/\s+(?:on|at|by|for|with|from|to|of|in|is|are|and|the|a|an|every|,|\.|:|-)+$/gi, '')
      .replace(/^(?:on|at|by|for|with|from|to|of|in|is|are|and|the|a|an|every|,|\.|:|-)+\s+/gi, '')
      .replace(/\s*,\s*/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (/^(?:(?:um+|uh+|er+|ah+|hmm+)(?:\s+|$))+$/i.test(cleaned)) cleaned = '';
    if (/^(?:and|for|with|to|a|an|the|it|is|are)$/i.test(cleaned)) cleaned = '';

    // 12. Decide final target & compose clean human-readable fields
    let target = explicitProjectIntent ? 'project' : explicitScheduleIntent ? 'schedule' : (time ? 'schedule' : 'task');
    let title = '';
    let projectName = '';

    if (target === 'project') {
      projectName = topic
        ? formatProjectNameFromTopic(topic)
        : (cleaned ? formatProjectNameFromTopic(cleaned) : 'Shoot Project');
      title = clampText(projectName, MAX_TITLE_LEN);
      if (totalReels === null) {
        totalReels = 4;
        warnings.push('No reel count detected — defaulted to 4 reels.');
      }
      if (!company) {
        warnings.push('No client name detected — please fill in Company.');
      }
    } else if (target === 'schedule') {
      const reelFallbackTitle = totalReels !== null ? `${totalReels} ${totalReels === 1 ? 'Reel' : 'Reels'} Delivery` : '';
      const rawTitle = cleaned || reelFallbackTitle || defaultTitleForCategory(detectedCategory) || topic || '';
      const formattedTitle = rawTitle.toLowerCase() === detectedCategory.toLowerCase()
        ? detectedCategory
        : capitalizeFirst(rawTitle);
      title = clampText(formattedTitle, MAX_TITLE_LEN);
      if (topic && !notes) notes = capitalizeFirst(clampText(topic, MAX_NOTES_LEN));
      else if (topic && notes) notes = clampText(`${capitalizeFirst(topic)} · ${notes}`, MAX_NOTES_LEN);
      if (!notes && totalReels !== null && reelFallbackTitle && cleaned) notes = `${totalReels} reels`;
      if (!title) warnings.push('Task title looks empty — please edit before saving.');
      if (!time) warnings.push('No time detected — pick a start time or switch to Task.');
    } else {
      const reelFallbackTitle = totalReels !== null ? `${totalReels} ${totalReels === 1 ? 'Reel' : 'Reels'} Delivery` : '';
      const merged = [cleaned, topic].filter(Boolean).join(' — ') || reelFallbackTitle;
      title = clampText(capitalizeFirst(merged), MAX_TITLE_LEN);
      if (!title) warnings.push('Task title looks empty — please type or re-record before saving.');
      if (!time) warnings.push('No time detected — pick a time or save as a task without a time slot.');
    }

    const isoDate = formatISODate(dateObj);
    return {
      target,
      title,
      projectName: target === 'project' ? title : title,
      company: clampText(company, 80),
      date: isoDate,
      deadline: isoDate,
      time,
      durationMins,
      category: detectedCategory,
      totalReels: totalReels !== null ? totalReels : 4,
      completedReels,
      status: normalizeProjectStatus(status),
      ratePerReel,
      autoCreateTasks: true,
      recurrence,
      priority,
      notes: clampText(notes, MAX_NOTES_LEN),
      rawTranscript,
      warnings,
      parserSource: 'local'
    };
  }

  const ORDINAL_TO_NUM = {
    first: 1, '1st': 1, one: 1, '1': 1,
    second: 2, '2nd': 2, two: 2, '2': 2,
    third: 3, '3rd': 3, three: 3, '3': 3,
    fourth: 4, '4th': 4, four: 4, '4': 4,
    fifth: 5, '5th': 5, five: 5, '5': 5,
    sixth: 6, '6th': 6, six: 6, '6': 6,
    seventh: 7, '7th': 7, seven: 7, '7': 7,
    eighth: 8, '8th': 8, eight: 8, '8': 8,
    ninth: 9, '9th': 9, nine: 9, '9': 9,
    tenth: 10, '10th': 10, ten: 10, '10': 10
  };

  function sanitizeReelEntry(entry, fallbackDate) {
    const src = entry && typeof entry === 'object' ? entry : {};
    const name = clampText(src.name || src.title, MAX_TITLE_LEN) || 'Edit Cut';
    const date = isValidISODate(src.date || src.deadline)
      ? (src.date || src.deadline)
      : (isValidISODate(fallbackDate) ? fallbackDate : formatISODate(new Date()));
    const time = src.time && isValidTime24(src.time) ? src.time : null;
    const priority = normalizePriority(src.priority);
    const notes = clampText(src.notes, MAX_NOTES_LEN);
    return { name, date, time, priority, notes };
  }

  // Deterministic Company-First Reel Breakdown parser:
  // "Food campaign shoot, 3 reels, first reel is burger unboxing for tomorrow, second reel is chef interview for Friday, third reel is kitchen tour deadline Monday"
  function parseCompanyReelBreakdown(rawInput, referenceDate, options) {
    const ref = referenceDate instanceof Date && !Number.isNaN(referenceDate.getTime())
      ? new Date(referenceDate.getTime())
      : new Date();
    const opts = options && typeof options === 'object' ? options : {};
    const lockedCompany = clampText(opts.lockedCompany, 80);
    const defaultRate = Number.isFinite(Number(opts.defaultRate)) && Number(opts.defaultRate) > 0
      ? Number(opts.defaultRate)
      : 3500;
    const rawTranscript = clampText(rawInput, MAX_TRANSCRIPT_LEN);
    if (!rawTranscript) return null;

    const warnings = [];
    let normalized = rawTranscript
      .replace(/[’‘]/g, "'")
      .replace(/\b([ap])\.\s*m\.?/gi, (_, ap) => `${ap.toLowerCase()}m`)
      .replace(/\b(\d{1,2})\.(\d{2})\s*(am|pm)\b/gi, '$1:$2 $3')
      .replace(/\s+/g, ' ')
      .trim();
    normalized = applySelfCorrections(normalized, warnings);
    normalized = normalized
      .replace(/\b(?:uh+|um+|er+|ah+|hmm+|what\s+(?:we|you)\s+(?:call|say)|you\s+know|i\s+mean)\b[,\s]*/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const markerRe = /(?:\b(?:the\s+)?(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|1st|2nd|3rd|4th|5th|6th|7th|8th|9th|10th)\s+reel\b|\breel\s+(?:number\s+|#\s*)?(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b)/gi;
    const markers = [];
    let m;
    while ((m = markerRe.exec(normalized)) !== null) {
      const ordRaw = (m[1] || m[2] || '').toLowerCase();
      markers.push({
        start: m.index,
        end: m.index + m[0].length,
        num: ORDINAL_TO_NUM[ordRaw] || (markers.length + 1)
      });
    }
    if (!markers.length) return null;

    const headerRaw = normalized.slice(0, markers[0].start).replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, '').trim();
    const headerParsed = headerRaw ? parseVoiceCommand(headerRaw, ref, { knownCompanies: opts.knownCompanies, defaultRate }) : null;
    const headerHasDeadline = headerRaw && /\b(?:today|tomorrow|tonight|day\s+after\s+tomorrow|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}|in\s+\d+\s+(?:day|week)s?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))\b/i.test(headerRaw);
    const headerDeadline = headerHasDeadline && headerParsed ? headerParsed.date : formatISODate(ref);

    // Count explicit reels mentioned in header (e.g. "3 reels" or "four reels")
    let headerReelsCount = 0;
    const hCountMatch = headerRaw.match(new RegExp(`\\b(${NUM_TOKEN_ALT})\\s+(?:vertical\\s+|campaign\\s+|product\\s+|food\\s+|edit\\s+|total\\s+)?reels?\\b`, 'i')) ||
      headerRaw.match(new RegExp(`\\breels?\\s*(?:are|is|count|:)?\\s*(${NUM_TOKEN_ALT})\\b`, 'i'));
    if (hCountMatch) {
      const n = parseSpokenNumber(hCountMatch[1]);
      if (n !== null && n >= 1) headerReelsCount = Math.min(50, Math.round(n));
    }

    const parsedReels = [];
    for (let i = 0; i < markers.length; i++) {
      const segStart = markers[i].end;
      const segEnd = i + 1 < markers.length ? markers[i + 1].start : normalized.length;
      let seg = normalized.slice(segStart, segEnd)
        .replace(/^[\s,.:;-]+/, '')
        .replace(/\b(?:is|will\s+be|should\s+be|would\s+be|about|called|named|titled)\s+/i, '')
        .replace(/[,;\s]*(?:\band\s+)?(?:the\s+)?$/i, '')
        .trim();
      if (!seg) {
        parsedReels.push({ name: 'Edit Cut', date: headerDeadline, time: null, priority: 'Medium', notes: '' });
        continue;
      }
      const p = parseVoiceCommand(seg, ref, { knownCompanies: [], defaultRate });
      const segHasDate = /\b(?:today|tomorrow|tonight|day\s+after\s+tomorrow|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}|in\s+\d+\s+(?:day|week)s?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))\b/i.test(seg);
      const reelDate = segHasDate ? p.date : headerDeadline;
      let reelName = (p.title || seg)
        .replace(/^(?:is|about|for|of|the)\s+/i, '')
        .replace(/\s+(?:and|the|for|on|due|deadline|at|,)+$/i, '')
        .trim();
      if (!reelName || /^(?:reel|edit|project|schedule)$/i.test(reelName)) reelName = 'Edit Cut';
      parsedReels.push(sanitizeReelEntry({
        name: titleCasePhrase(reelName),
        date: reelDate,
        time: p.time || null,
        priority: p.priority || 'Medium',
        notes: p.notes || ''
      }, headerDeadline));
    }

    const totalReels = Math.max(parsedReels.length, headerReelsCount || parsedReels.length);
    while (parsedReels.length < totalReels && parsedReels.length < 50) {
      parsedReels.push({ name: 'Edit Cut', date: headerDeadline, time: null, priority: 'Medium', notes: '' });
    }

    // Overall deadline = explicit header deadline if later than all, else latest reel date
    const allDates = parsedReels.map(r => r.date).filter(isValidISODate).sort();
    const latestReelDate = allDates.length ? allDates[allDates.length - 1] : headerDeadline;
    const projectDeadline = headerHasDeadline && headerDeadline > latestReelDate ? headerDeadline : latestReelDate;

    // Clean project name from header
    let projectName = headerParsed ? clampText(headerParsed.title, MAX_TITLE_LEN) : '';
    projectName = projectName
      .replace(/\b\d+\s+reels?\b/gi, '')
      .replace(/\b(?:i\s+have|have|need|want|to\s+edit|to\s+give|for\s+me|package)\b/gi, '')
      .replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, '')
      .trim();
    if (!projectName || /^(?:shoot\s+project|project|shoot|reels?|reel\s+delivery)$/i.test(projectName)) {
      projectName = 'Reel Package';
    } else {
      projectName = titleCasePhrase(projectName);
    }

    const ratePerReel = headerParsed && headerParsed.ratePerReel ? headerParsed.ratePerReel : defaultRate;
    const status = headerParsed ? normalizeProjectStatus(headerParsed.status) : 'Not Started';
    const hasAnyTimedReel = parsedReels.some(r => Boolean(r.time));
    const allWarnings = [...warnings, ...(headerParsed ? (headerParsed.warnings || []).filter(w => !/no time|no reel count|no client name|looks empty/i.test(w)) : [])];

    return {
      target: 'project',
      title: projectName,
      projectName,
      company: lockedCompany || (headerParsed ? headerParsed.company : ''),
      date: projectDeadline,
      deadline: projectDeadline,
      time: null,
      durationMins: 60,
      category: 'Editing',
      totalReels: parsedReels.length,
      completedReels: 0,
      status,
      ratePerReel,
      autoCreateTasks: true,
      autoScheduleReels: hasAnyTimedReel,
      reels: parsedReels,
      recurrence: { freq: 'none', interval: 1, byDay: [] },
      priority: headerParsed ? headerParsed.priority : 'Medium',
      notes: headerParsed ? headerParsed.notes : '',
      rawTranscript,
      warnings: [...new Set(allWarnings)],
      parserSource: 'local'
    };
  }

  // Multi-item local parser: splits multi-company / multi-schedule commands into separate editable drafts
  function parseVoiceCommands(rawInput, referenceDate, options) {
    const ref = referenceDate instanceof Date && !Number.isNaN(referenceDate.getTime())
      ? new Date(referenceDate.getTime())
      : new Date();
    const opts = options && typeof options === 'object' ? options : {};
    const knownCompanies = Array.isArray(opts.knownCompanies) ? opts.knownCompanies.filter(Boolean) : [];
    const lockedCompany = clampText(opts.lockedCompany, 80);
    const rawTranscript = clampText(rawInput, MAX_TRANSCRIPT_LEN);

    // Company-first mode: check for individual named reels first ("first reel ..., second reel ...")
    if (lockedCompany || /\b(?:first|second|third|1st|2nd|3rd)\s+reel\b|\breel\s+(?:number\s+|#\s*)?(?:1|2|one|two)\b/i.test(rawTranscript)) {
      const breakdown = parseCompanyReelBreakdown(rawTranscript, ref, { ...opts, lockedCompany });
      if (breakdown) {
        return {
          items: [breakdown],
          rawTranscript,
          parserSource: 'local',
          warnings: breakdown.warnings
        };
      }
    }

    if (lockedCompany) {
      const single = parseVoiceCommand(rawTranscript, ref, opts);
      single.company = lockedCompany;
      single.warnings = (single.warnings || []).filter(w => !/no client name/i.test(w));
      return { items: [single], rawTranscript, parserSource: 'local', warnings: single.warnings };
    }

    const parts = splitMultiVoiceCommands(rawTranscript, knownCompanies);

    if (parts.length <= 1) {
      const single = parseVoiceCommand(rawTranscript, ref, opts);
      return { items: [single], rawTranscript, parserSource: 'local', warnings: single.warnings };
    }

    const explicitDateRe = /\b(?:today|tomorrow|tonight|day\s+after\s+tomorrow|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}|in\s+\d+\s+(?:day|week)s?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))\b/i;
    let sharedDate = null;
    let sharedTarget = null;
    const items = parts.map((part, idx) => {
      const parsed = parseVoiceCommand(part, ref, opts);
      const hasDate = explicitDateRe.test(part);
      if (idx === 0) {
        if (hasDate) sharedDate = parsed.date;
        sharedTarget = parsed.target;
      } else {
        if (!hasDate && sharedDate) {
          parsed.date = sharedDate;
          parsed.deadline = sharedDate;
        } else if (hasDate && !sharedDate) {
          sharedDate = parsed.date;
        }
        if (sharedTarget === 'schedule' && parsed.target === 'task' && /\b(?:another|also|schedule|reels?)\b/i.test(part)) {
          parsed.target = 'schedule';
        }
      }
      return {
        ...parsed,
        rawTranscript
      };
    });

    // If any clause failed to produce a real company OR title (e.g., pure intro noise), drop it only when valid items exist
    const cleanItems = items.filter(it => it.title || it.company);
    const finalItems = cleanItems.length ? cleanItems : items;
    return {
      items: finalItems.slice(0, 12),
      rawTranscript,
      parserSource: 'local',
      warnings: finalItems.length > 1 ? [`Split into ${finalItems.length} separate items — review each card before saving.`] : (finalItems[0]?.warnings || [])
    };
  }

  // --- Optional Personal Gemini API Key Parsing (Text-Only, Multi-Item, Stateless store:false) ---
  function extractInteractionJsonText(data) {
    if (!data || typeof data !== 'object') return '';
    if (typeof data.output_text === 'string' && data.output_text.trim()) return data.output_text.trim();
    const steps = Array.isArray(data.steps) ? data.steps : [];
    for (let i = steps.length - 1; i >= 0; i--) {
      const s = steps[i];
      if (!s || s.type !== 'model_output' || !Array.isArray(s.content)) continue;
      const texts = s.content.filter(c => c && c.type === 'text' && typeof c.text === 'string').map(c => c.text);
      if (texts.length) return texts.join('').trim();
    }
    if (Array.isArray(data.outputs)) {
      const texts = data.outputs.filter(o => o && o.type === 'text' && typeof o.text === 'string').map(o => o.text);
      if (texts.length) return texts.join('').trim();
    }
    return '';
  }

  async function parseVoiceCommandsWithGemini(rawInput, referenceDate, options) {
    const ref = referenceDate instanceof Date && !Number.isNaN(referenceDate.getTime())
      ? new Date(referenceDate.getTime())
      : new Date();
    const opts = options && typeof options === 'object' ? options : {};
    const apiKey = String(opts.apiKey || '').trim();
    const model = GEMINI_MODELS.includes(opts.model) ? opts.model : 'gemini-3.5-flash-lite';
    const knownCompanies = Array.isArray(opts.knownCompanies) ? opts.knownCompanies.filter(Boolean).slice(0, 80) : [];
    const lockedCompany = clampText(opts.lockedCompany, 80);
    const defaultRate = Number.isFinite(Number(opts.defaultRate)) && Number(opts.defaultRate) > 0
      ? Number(opts.defaultRate)
      : 3500;
    const rawTranscript = clampText(rawInput, MAX_TRANSCRIPT_LEN);
    const localFallback = () => parseVoiceCommands(rawTranscript, ref, { knownCompanies, defaultRate, lockedCompany });

    if (!rawTranscript || !apiKey) {
      return localFallback();
    }

    const fetchFn = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!fetchFn) {
      const fb = localFallback();
      fb.warnings.unshift('Browser fetch unavailable — used on-device parser.');
      if (fb.items[0]) fb.items[0].warnings.unshift('Browser fetch unavailable — used on-device parser.');
      return fb;
    }

    const refIso = formatISODate(ref);
    const refDay = DAY_NAMES_FULL[ref.getDay()];
    const refTime = `${String(ref.getHours()).padStart(2, '0')}:${String(ref.getMinutes()).padStart(2, '0')}`;

    const itemSchema = {
      type: 'object',
      properties: {
        target: { type: 'string', enum: ['project', 'schedule', 'task'] },
        title: { type: 'string' },
        company: { type: 'string' },
        date: { type: 'string' },
        time: { type: ['string', 'null'] },
        durationMins: { type: 'integer' },
        category: { type: 'string', enum: VALID_SCHEDULE_CATS },
        totalReels: { type: 'integer' },
        completedReels: { type: 'integer' },
        status: { type: 'string', enum: VALID_PROJECT_STATUSES },
        ratePerReel: { type: 'number' },
        priority: { type: 'string', enum: VALID_PRIORITIES },
        recurrence: {
          type: 'object',
          properties: {
            freq: { type: 'string', enum: VALID_FREQS },
            interval: { type: 'integer' },
            byDay: { type: 'array', items: { type: 'string', enum: DAY_CODES } }
          },
          required: ['freq', 'interval', 'byDay']
        },
        notes: { type: 'string' },
        reels: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              date: { type: 'string' },
              time: { type: ['string', 'null'] },
              priority: { type: 'string', enum: VALID_PRIORITIES },
              notes: { type: 'string' }
            },
            required: ['name', 'date', 'time', 'priority', 'notes']
          }
        },
        warnings: { type: 'array', items: { type: 'string' } }
      },
      required: ['target', 'title', 'company', 'date', 'time', 'durationMins', 'category', 'totalReels', 'completedReels', 'status', 'ratePerReel', 'priority', 'recurrence', 'notes', 'reels', 'warnings']
    };

    const schema = {
      type: 'object',
      properties: {
        items: { type: 'array', items: itemSchema },
        globalWarnings: { type: 'array', items: { type: 'string' } }
      },
      required: ['items', 'globalWarnings']
    };

    const sysPrompt = [
      'You extract structured studio commands for SHADOW EDITS WORKFLOW (video editing & reel production OS).',
      `Reference local date/time: ${refIso} (${refDay}), ${refTime}.`,
      lockedCompany
        ? `LOCKED COMPANY SELECTED BY USER: "${lockedCompany}". Assign company="${lockedCompany}" to EVERY item in items! Do NOT invent or change the company.`
        : `Known saved companies: ${knownCompanies.length ? knownCompanies.join(', ') : '(none yet)'}.`,
      `Default rate per reel: ${defaultRate}.`,
      'Rules:',
      '- REEL BREAKDOWN RULE: Whenever the user describes individual reels (e.g. "3 reels, first reel is burger unboxing for tomorrow, second reel is chef interview for Friday, third reel is kitchen tour deadline Monday" OR "reel 1 ..., reel 2 ..."), set target="project", totalReels=<count>, and populate `reels` with ONE entry per reel: clean short `name`, its own YYYY-MM-DD `date`, optional HH:MM `time` (or null), `priority`, and `notes`. Pad unnamed remaining reels with name="Edit Cut". Set the project `date` to the overall spoken deadline or latest reel date. If no individual reels are named, return `reels: []`.',
      '- CRITICAL MULTI-ITEM RULE: When no single company is locked and the user mentions TWO or more separate companies/deliverables (e.g. "CORE\'s two reels tomorrow and also GROWING three reels"), ALWAYS return SEPARATE entries in `items` — never merge two companies! ("alag se", "separately", "also", "and with that", "another schedule" = separate items).',
      '- COMPANY ALIAS RULE: Map short names or contact names in parentheses to the exact saved company name (e.g. "CORE" or "Abel" -> "CORE (Abel)", "GROWING" or "Jowin" -> "Growing (Jowin)").',
      '- Handle natural rambling speech, Hinglish, fillers ("uh", "um", "what we call"), and SELF-CORRECTIONS ("make it 6 reels, no wait 5" -> totalReels=5, adding a short warning).',
      '- NEVER put the whole spoken sentence in title or reel name. Keep titles crisp (e.g., "Food Campaign Shoot", "Burger Unboxing", "Client Call").',
      '- Choose target: "project" for shoots/reel packages/reel breakdowns; "schedule" for timed calendar blocks/calls/editing slots; "task" for untimed reminders.',
      '- Use YYYY-MM-DD for date and HH:MM (24h) or null for time. durationMins between 15 and 480. ratePerReel defaults to the default rate if omitted.',
      '- For recurrence, use byDay codes SU/MO/TU/WE/TH/FR/SA when freq="weekly".'
    ].join('\n');

    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timeoutId = ctrl ? setTimeout(() => ctrl.abort(), Number(opts.timeoutMs) || 15000) : null;

    try {
      const resp = await fetchFn(GEMINI_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        signal: ctrl ? ctrl.signal : undefined,
        body: JSON.stringify({
          model,
          store: false,
          system_instruction: sysPrompt,
          input: rawTranscript,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema
          }
        })
      });
      if (!resp.ok) {
        const fb = localFallback();
        const reason = resp.status === 401 || resp.status === 403
          ? `Gemini key rejected (HTTP ${resp.status})`
          : resp.status === 429
            ? 'Gemini rate limit reached (HTTP 429)'
            : `Gemini returned HTTP ${resp.status}`;
        const msg = `${reason} — fell back to on-device parser.`;
        fb.warnings.unshift(msg);
        if (fb.items[0]) fb.items[0].warnings.unshift(msg);
        return fb;
      }
      const data = await resp.json();
      const jsonText = extractInteractionJsonText(data);
      if (!jsonText) throw new Error('Empty Gemini response');
      const cleanedJson = jsonText.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
      const parsed = JSON.parse(cleanedJson);
      const rawItems = Array.isArray(parsed.items) && parsed.items.length
        ? parsed.items
        : (parsed && typeof parsed === 'object' && parsed.title ? [parsed] : []);
      if (!rawItems.length) throw new Error('No items in Gemini response');

      const items = rawItems.slice(0, 12).map(it => {
        const clean = sanitizeParsedTask({ ...it, rawTranscript });
        if (lockedCompany) {
          clean.company = lockedCompany;
        } else {
          const matched = knownCompanies.length ? matchKnownCompany(clean.company, knownCompanies) : '';
          if (matched) clean.company = matched;
        }
        if (clean.reels && clean.reels.length) {
          clean.totalReels = Math.max(clean.totalReels, clean.reels.length);
          while (clean.reels.length < clean.totalReels && clean.reels.length < 50) {
            clean.reels.push({ name: 'Edit Cut', date: clean.deadline, time: null, priority: clean.priority, notes: '' });
          }
          if (clean.reels.some(r => Boolean(r.time))) clean.autoScheduleReels = true;
        }
        const aiWarnings = Array.isArray(it.warnings)
          ? it.warnings.map(w => clampText(w, 160)).filter(Boolean).slice(0, 4)
          : [];
        return {
          ...clean,
          warnings: aiWarnings,
          parserSource: 'gemini',
          parserModel: model
        };
      });

      const globalWarnings = Array.isArray(parsed.globalWarnings)
        ? parsed.globalWarnings.map(w => clampText(w, 160)).filter(Boolean).slice(0, 4)
        : [];
      return {
        items,
        rawTranscript,
        parserSource: 'gemini',
        parserModel: model,
        warnings: globalWarnings
      };
    } catch (err) {
      const fb = localFallback();
      const isAbort = err && err.name === 'AbortError';
      const msg = isAbort
        ? 'Gemini timed out — fell back to on-device parser.'
        : 'Could not reach Gemini — fell back to on-device parser.';
      fb.warnings.unshift(msg);
      if (fb.items[0]) fb.items[0].warnings.unshift(msg);
      return fb;
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  }

  async function parseVoiceCommandWithGemini(rawInput, referenceDate, options) {
    const res = await parseVoiceCommandsWithGemini(rawInput, referenceDate, options);
    const first = res.items[0] || parseVoiceCommand(rawInput, referenceDate, options);
    return { ...first, items: res.items, globalWarnings: res.warnings };
  }

  function sanitizeParsedTask(input) {
    const src = input && typeof input === 'object' ? input : {};
    const title = clampText(src.title || src.projectName, MAX_TITLE_LEN);
    const date = isValidISODate(src.date || src.deadline) ? (src.date || src.deadline) : formatISODate(new Date());
    const time = src.time && isValidTime24(src.time) ? src.time : null;
    const durationMins = Math.max(15, Math.min(480, Math.round(Number(src.durationMins) || 30)));
    const totalReels = Math.max(1, Math.min(200, Math.round(Number(src.totalReels) || 4)));
    const completedReels = Math.max(0, Math.min(totalReels, Math.round(Number(src.completedReels) || 0)));
    const ratePerReel = Math.max(0, Number(src.ratePerReel) || 0);
    const target = src.target === 'project' ? 'project' : (src.target === 'task' ? 'task' : (time ? 'schedule' : 'task'));
    const reels = Array.isArray(src.reels)
      ? src.reels.slice(0, 50).map(r => sanitizeReelEntry(r, date))
      : [];
    const finalTotalReels = reels.length ? Math.max(totalReels, reels.length) : totalReels;
    const autoScheduleReels = src.autoScheduleReels !== undefined
      ? Boolean(src.autoScheduleReels)
      : reels.some(r => Boolean(r.time));
    return {
      target,
      title,
      projectName: title,
      company: clampText(src.company, 80),
      date,
      deadline: date,
      time,
      durationMins,
      category: normalizeScheduleCategory(src.category),
      totalReels: finalTotalReels,
      completedReels,
      status: normalizeProjectStatus(src.status),
      ratePerReel,
      autoCreateTasks: src.autoCreateTasks !== false,
      autoScheduleReels,
      reels,
      recurrence: normalizeRecurrence(src.recurrence),
      priority: normalizePriority(src.priority),
      notes: clampText(src.notes, MAX_NOTES_LEN),
      rawTranscript: clampText(src.rawTranscript, MAX_TRANSCRIPT_LEN)
    };
  }

  // --- Recurrence Helpers ---
  function doesRecurrenceMatchDate(item, targetISO) {
    if (!item || !isValidISODate(targetISO)) return false;
    const startISO = item.date || item.assignedDate || item.deadline;
    if (!isValidISODate(startISO)) return false;
    if (Array.isArray(item.excludedDates) && item.excludedDates.includes(targetISO)) return false;
    if (targetISO === startISO) return true;

    const rec = normalizeRecurrence(item.recurrence);
    if (rec.freq === 'none' || targetISO < startISO) return false;

    const startDt = parseISODateLocal(startISO);
    const targetDt = parseISODateLocal(targetISO);
    const diffDays = Math.round((targetDt - startDt) / 86400000);
    if (diffDays <= 0) return false;

    if (rec.freq === 'daily') return diffDays % rec.interval === 0;
    if (rec.freq === 'weekly') {
      const code = DAY_CODES[targetDt.getDay()];
      const activeDays = rec.byDay.length ? rec.byDay : [DAY_CODES[startDt.getDay()]];
      if (!activeDays.includes(code)) return false;
      const startWeekMonday = addDaysDate(startDt, -((startDt.getDay() + 6) % 7));
      const targetWeekMonday = addDaysDate(targetDt, -((targetDt.getDay() + 6) % 7));
      const weeksApart = Math.round((targetWeekMonday - startWeekMonday) / (7 * 86400000));
      return weeksApart >= 0 && weeksApart % rec.interval === 0;
    }
    if (rec.freq === 'monthly') {
      const monthsApart = (targetDt.getFullYear() - startDt.getFullYear()) * 12 + (targetDt.getMonth() - startDt.getMonth());
      if (monthsApart <= 0 || monthsApart % rec.interval !== 0) return false;
      const lastDay = new Date(targetDt.getFullYear(), targetDt.getMonth() + 1, 0).getDate();
      return targetDt.getDate() === Math.min(startDt.getDate(), lastDay);
    }
    return false;
  }

  function recurrenceLabel(rec) {
    const r = normalizeRecurrence(rec);
    if (r.freq === 'none') return '';
    if (r.freq === 'daily') return r.interval === 1 ? 'Daily' : `Every ${r.interval} days`;
    if (r.freq === 'monthly') return r.interval === 1 ? 'Monthly' : `Every ${r.interval} months`;
    if (r.freq === 'weekly') {
      if (r.byDay.length === 5 && ['MO', 'TU', 'WE', 'TH', 'FR'].every(d => r.byDay.includes(d))) return 'Weekdays';
      if (r.byDay.length === 2 && r.byDay.includes('SA') && r.byDay.includes('SU')) return 'Weekends';
      if (r.byDay.length) {
        return `Every ${r.byDay.map(c => DAY_NAMES_FULL[DAY_CODES.indexOf(c)].slice(0, 3)).join(', ')}`;
      }
      return r.interval === 1 ? 'Weekly' : `Every ${r.interval} weeks`;
    }
    return '';
  }

  function recurrenceToRRULE(rec) {
    const r = normalizeRecurrence(rec);
    if (r.freq === 'none') return '';
    const parts = [`FREQ=${r.freq.toUpperCase()}`];
    if (r.interval > 1) parts.push(`INTERVAL=${r.interval}`);
    if (r.freq === 'weekly' && r.byDay.length) parts.push(`BYDAY=${r.byDay.join(',')}`);
    return parts.join(';');
  }

  // --- Calendar Export (Zero-Secret .ics & Google Calendar Link) ---
  function icsEscape(str) {
    return String(str ?? '')
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,')
      .replace(/\r?\n/g, '\\n');
  }
  function formatCompactDate(iso) { return String(iso || '').replace(/-/g, ''); }
  function formatCompactDateTime(iso, hhmm) { return `${formatCompactDate(iso)}T${String(hhmm || '09:00').replace(':', '')}00`; }

  function buildICSContent(task) {
    const clean = sanitizeParsedTask(task);
    const summary = clean.company && clean.target === 'project' ? `${clean.company} — ${clean.title}` : (clean.title || 'Studio Task');
    const descParts = [clean.company ? `Client: ${clean.company}` : '', `Priority: ${clean.priority}`, clean.notes || ''].filter(Boolean);
    const uidVal = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}@shadowedits.local`;
    const nowStamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//SHADOW EDITS WORKFLOW//Voice Scheduler//EN',
      'CALSCALE:GREGORIAN',
      'BEGIN:VEVENT',
      `UID:${uidVal}`,
      `DTSTAMP:${nowStamp}`,
      `SUMMARY:${icsEscape(summary)}`,
      `DESCRIPTION:${icsEscape(descParts.join(' | '))}`
    ];
    if (clean.time) {
      const endHHMM = minutesToHHMM(timeToMinutes(clean.time) + clean.durationMins);
      lines.push(`DTSTART:${formatCompactDateTime(clean.date, clean.time)}`);
      lines.push(`DTEND:${formatCompactDateTime(clean.date, endHHMM)}`);
    } else {
      const nextDate = formatISODate(addDaysDate(parseISODateLocal(clean.date), 1));
      lines.push(`DTSTART;VALUE=DATE:${formatCompactDate(clean.date)}`);
      lines.push(`DTEND;VALUE=DATE:${formatCompactDate(nextDate)}`);
    }
    const rrule = recurrenceToRRULE(clean.recurrence);
    if (rrule) lines.push(`RRULE:${rrule}`);
    lines.push('END:VEVENT', 'END:VCALENDAR');
    return lines.join('\r\n');
  }

  function buildGoogleCalendarUrl(task) {
    const clean = sanitizeParsedTask(task);
    const params = new URLSearchParams();
    params.set('action', 'TEMPLATE');
    params.set('text', clean.company && clean.target === 'project' ? `${clean.company} — ${clean.title}` : (clean.title || 'Studio Task'));
    const descParts = ['Created in SHADOW EDITS WORKFLOW', clean.company ? `Client: ${clean.company}` : '', `Priority: ${clean.priority}`, clean.notes || ''].filter(Boolean);
    params.set('details', descParts.join(' · '));
    if (clean.time) {
      const endHHMM = minutesToHHMM(timeToMinutes(clean.time) + clean.durationMins);
      params.set('dates', `${formatCompactDateTime(clean.date, clean.time)}/${formatCompactDateTime(clean.date, endHHMM)}`);
    } else {
      const nextDate = formatISODate(addDaysDate(parseISODateLocal(clean.date), 1));
      params.set('dates', `${formatCompactDate(clean.date)}/${formatCompactDate(nextDate)}`);
    }
    const rrule = recurrenceToRRULE(clean.recurrence);
    if (rrule) params.set('recur', `RRULE:${rrule}`);
    return `https://calendar.google.com/calendar/render?${params.toString()}`;
  }

  // --- Security, Feature Detection & Error Mapping ---
  function isSecureOriginForMic(loc) {
    const l = loc || (typeof window !== 'undefined' ? window.location : null);
    if (!l) return false;
    if (l.protocol === 'https:') return true;
    return l.protocol === 'http:' && (l.hostname === 'localhost' || l.hostname === '127.0.0.1' || l.hostname === '[::1]');
  }

  function getSpeechRecognitionCtor(win) {
    const w = win || (typeof window !== 'undefined' ? window : null);
    if (!w) return null;
    return w.SpeechRecognition || w.webkitSpeechRecognition || null;
  }

  async function checkOnDeviceAvailability(ctor, lang) {
    if (!ctor || typeof ctor.available !== 'function') return 'unsupported';
    try {
      const res = await ctor.available({ langs: [lang || 'en-IN'], quality: 'command', processLocally: true });
      if (['available', 'downloadable', 'downloading', 'unavailable'].includes(res)) return res;
      return 'unavailable';
    } catch (_) {
      return 'unsupported';
    }
  }

  async function installOnDeviceModel(ctor, lang) {
    if (!ctor || typeof ctor.install !== 'function') return false;
    await ctor.install({ langs: [lang || 'en-IN'], quality: 'command', processLocally: true });
    return true;
  }

  function mapSpeechError(code) {
    switch (code) {
      case 'not-allowed':
        return { message: 'Microphone permission was denied. Enable it in your browser site settings, or type your command below.', fallback: true, denied: true };
      case 'service-not-allowed':
        return { message: 'Speech recognition service is unavailable or blocked (for example, an on-device language pack is missing). You can type your command below.', fallback: true, denied: false };
      case 'no-speech':
        return { message: 'No speech detected. Speak clearly near the mic and try again, or type your command below.', fallback: true, denied: false };
      case 'audio-capture':
        return { message: 'No microphone was found on this device. Connect a mic or type your command below.', fallback: true, denied: false };
      case 'network':
        return { message: 'Speech service network error. Check your connection, install the on-device model if supported, or type your command below.', fallback: true, denied: false };
      case 'language-not-supported':
        return { message: 'Selected speech language is not supported by this browser. Try switching to English (US) or typing your command below.', fallback: true, denied: false };
      case 'aborted':
        return { message: 'Listening stopped.', fallback: false, denied: false };
      default:
        return { message: 'Voice recognition hit an unexpected issue. Please retry or type your command below.', fallback: true, denied: false };
    }
  }

  function createRateLimiter(cooldownMs = 900) {
    let last = 0;
    return function allow() {
      const now = Date.now();
      if (now - last < cooldownMs) return false;
      last = now;
      return true;
    };
  }

  global.VoiceScheduler = {
    VOICE_CONSENT_KEY,
    GEMINI_KEY_STORAGE,
    GEMINI_ENDPOINT,
    GEMINI_MODELS,
    VOICE_CONSENT_COPY,
    MAX_TRANSCRIPT_LEN,
    MAX_TITLE_LEN,
    MAX_NOTES_LEN,
    DAY_CODES,
    DAY_NAMES_FULL,
    VALID_PRIORITIES,
    VALID_FREQS,
    VALID_PROJECT_STATUSES,
    VALID_SCHEDULE_CATS,
    stripControlChars,
    clampText,
    isValidISODate,
    isValidTime24,
    parseSpokenNumber,
    normalizePriority,
    normalizeProjectStatus,
    normalizeScheduleCategory,
    normalizeRecurrence,
    applySelfCorrections,
    buildCompanyAliasEntries,
    matchKnownCompany,
    splitMultiVoiceCommands,
    parseCompanyReelBreakdown,
    parseVoiceCommand,
    parseVoiceCommands,
    parseVoiceCommandWithGemini,
    parseVoiceCommandsWithGemini,
    sanitizeParsedTask,
    doesRecurrenceMatchDate,
    recurrenceLabel,
    recurrenceToRRULE,
    buildICSContent,
    buildGoogleCalendarUrl,
    isSecureOriginForMic,
    getSpeechRecognitionCtor,
    checkOnDeviceAvailability,
    installOnDeviceModel,
    mapSpeechError,
    createRateLimiter
  };
})(typeof window !== 'undefined' ? window : globalThis);
