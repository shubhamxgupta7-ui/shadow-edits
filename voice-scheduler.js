/* =========================================================================
 * SHADOW EDITS WORKFLOW — Voice-Input Task Scheduler Core Module
 * Pure parsing, sanitization, recurrence expansion, Web Speech API wrapper,
 * on-device recognition preference, and .ics / Google Calendar link helpers.
 * Zero external dependencies. Safe for both browser app and test harness.
 * ========================================================================= */
(function (global) {
  'use strict';

  const VOICE_CONSENT_KEY = 'se_voice_consent_v1';
  const MAX_TRANSCRIPT_LEN = 500;
  const MAX_TITLE_LEN = 200;

  const VOICE_CONSENT_COPY = {
    title: 'Voice Input & Microphone Notice',
    body: 'This app prefers your browser’s on-device speech recognition when supported. If on-device recognition is unavailable, your browser may send microphone audio to the browser vendor’s speech service (for example, Google in Chrome or Apple in Safari) to convert speech into text. This app never records, stores, or uploads audio files, and only saves task text after you review and confirm it.',
    allowLabel: 'Allow & Start Mic',
    cancelLabel: 'Cancel'
  };

  const VALID_PRIORITIES = ['Low', 'Medium', 'High', 'Urgent'];
  const VALID_FREQS = ['none', 'daily', 'weekly', 'monthly'];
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
    jan: 0, january: 0,
    feb: 1, february: 1,
    mar: 2, march: 2,
    apr: 3, april: 3,
    may: 4,
    jun: 5, june: 5,
    jul: 6, july: 6,
    aug: 7, august: 7,
    sep: 8, sept: 8, september: 8,
    oct: 9, october: 9,
    nov: 10, november: 10,
    dec: 11, december: 11
  };

  // --- Sanitization & Validation ---
  function stripControlChars(str) {
    return String(str ?? '').replace(/[\u0000-\u001F\u007F]/g, ' ');
  }

  function clampText(str, maxLen) {
    return stripControlChars(str).replace(/\s+/g, ' ').trim().slice(0, maxLen);
  }

  function formatISODate(d) {
    const dt = d instanceof Date ? d : new Date(d);
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const day = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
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
    const found = VALID_PRIORITIES.find(v => v.toLowerCase() === clean);
    return found || 'Medium';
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

  // --- Core Natural-Language Parser ---
  function parseVoiceCommand(rawInput, referenceDate) {
    const ref = referenceDate instanceof Date && !Number.isNaN(referenceDate.getTime())
      ? new Date(referenceDate.getTime())
      : new Date();

    const rawTranscript = clampText(rawInput, MAX_TRANSCRIPT_LEN);
    const warnings = [];

    if (!rawTranscript) {
      return {
        title: '',
        date: formatISODate(ref),
        time: null,
        durationMins: 30,
        recurrence: { freq: 'none', interval: 1, byDay: [] },
        priority: 'Medium',
        target: 'task',
        rawTranscript: '',
        warnings: ['No speech text received — type or speak a command like "call Ali tomorrow at 5 pm".']
      };
    }

    // Normalize common Indian/UK/US STT punctuation quirks ("5.30 p.m." -> "5:30 pm")
    let work = rawTranscript
      .replace(/\b([ap])\.\s*m\.?/gi, (_, ap) => `${ap.toLowerCase()}m`)
      .replace(/\b(\d{1,2})\.(\d{2})\s*(am|pm)\b/gi, '$1:$2 $3')
      .replace(/[!?]+$/g, '')
      .replace(/\.+$/g, '')
      .trim();

    let priority = 'Medium';
    let recurrence = { freq: 'none', interval: 1, byDay: [] };
    let time = null;
    let dateObj = null;
    let explicitDateFound = false;

    const removeMatch = (re) => {
      const m = work.match(re);
      if (m) {
        work = work.replace(re, ' ').replace(/\s+/g, ' ').trim();
        return m;
      }
      return null;
    };

    // 1. Priority
    if (removeMatch(/\b(?:urgent|urgently|asap|critical|p0|p1)\b/i)) {
      priority = 'Urgent';
    } else if (removeMatch(/\b(?:high\s+priority|top\s+priority|important|priority\s+high)\b/i)) {
      priority = 'High';
    } else if (removeMatch(/\b(?:low\s+priority|not\s+urgent|whenever|priority\s+low)\b/i)) {
      priority = 'Low';
    } else if (removeMatch(/\b(?:medium\s+priority|normal\s+priority)\b/i)) {
      priority = 'Medium';
    }

    // 2. Recurrence
    const dayAlt = 'sundays?|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sun|mon|tues?|weds?|thurs?|fri|sat';
    const everyDaysRe = new RegExp(`\\bevery\\s+((?:${dayAlt})(?:\\s*(?:,|and|&)\\s*(?:${dayAlt}))*)\\b`, 'i');
    const everyDaysMatch = removeMatch(everyDaysRe);
    if (everyDaysMatch) {
      const tokens = everyDaysMatch[1].toLowerCase().match(new RegExp(`\\b(?:${dayAlt})\\b`, 'g')) || [];
      const codes = [...new Set(tokens.map(t => DAY_CODES[DAY_WORD_TO_INDEX[t]]).filter(Boolean))];
      if (codes.length) {
        recurrence = { freq: 'weekly', interval: 1, byDay: codes };
      }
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

    // 3. Time
    const tAtAmPm = removeMatch(/\b(?:at\s+|around\s+|by\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
    if (tAtAmPm) {
      time = to24h(tAtAmPm[1], tAtAmPm[2], tAtAmPm[3]);
    } else {
      const t24 = removeMatch(/\b(?:at\s+|around\s+|by\s+)?([01]?\d|2[0-3]):([0-5]\d)\b/i);
      if (t24) {
        time = to24h(t24[1], t24[2], null);
      } else if (removeMatch(/\b(?:at\s+)?(?:noon|midday)\b/i)) {
        time = '12:00';
      } else if (removeMatch(/\b(?:at\s+)?midnight\b/i)) {
        time = '00:00';
      } else if (removeMatch(/\b(?:in\s+the\s+|this\s+)?morning\b/i)) {
        time = '09:00';
      } else if (removeMatch(/\b(?:in\s+the\s+|this\s+)?afternoon\b/i)) {
        time = '14:00';
      } else if (removeMatch(/\b(?:in\s+the\s+|this\s+)?evening\b/i)) {
        time = '18:00';
      } else if (removeMatch(/\btonight\b/i)) {
        time = '20:00';
        dateObj = addDaysDate(ref, 0);
        explicitDateFound = true;
      } else if (removeMatch(/\b(?:at\s+)?night\b/i)) {
        time = '20:00';
      }
    }

    // 4. Date
    const monthAlt = 'january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec';
    const isoMatch = !explicitDateFound && removeMatch(/\b(?:on\s+)?(\d{4}-\d{2}-\d{2})\b/i);
    if (isoMatch && isValidISODate(isoMatch[1])) {
      dateObj = parseISODateLocal(isoMatch[1]);
      explicitDateFound = true;
    }

    if (!explicitDateFound && removeMatch(/\bday\s+after\s+tomorrow\b/i)) {
      dateObj = addDaysDate(ref, 2);
      explicitDateFound = true;
    }
    if (!explicitDateFound && removeMatch(/\btomorrow\b/i)) {
      dateObj = addDaysDate(ref, 1);
      explicitDateFound = true;
    }
    if (!explicitDateFound && removeMatch(/\btoday\b/i)) {
      dateObj = addDaysDate(ref, 0);
      explicitDateFound = true;
    }

    const inDaysMatch = !explicitDateFound && removeMatch(/\bin\s+(\d+)\s+(day|days|week|weeks)\b/i);
    if (inDaysMatch) {
      const count = Math.min(365, Math.max(1, Number(inDaysMatch[1]) || 1));
      const mult = inDaysMatch[2].toLowerCase().startsWith('week') ? 7 : 1;
      dateObj = addDaysDate(ref, count * mult);
      explicitDateFound = true;
    }

    const dMonthDay = !explicitDateFound && removeMatch(new RegExp(`\\b(?:on\\s+)?(${monthAlt})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s*(\\d{4}))?\\b`, 'i'));
    if (dMonthDay) {
      const mo = MONTH_WORD_TO_INDEX[dMonthDay[1].toLowerCase()];
      const dy = Number(dMonthDay[2]);
      let yr = dMonthDay[3] ? Number(dMonthDay[3]) : ref.getFullYear();
      const candidate = new Date(yr, mo, dy);
      if (candidate.getMonth() === mo && candidate.getDate() === dy) {
        if (!dMonthDay[3] && candidate < addDaysDate(ref, 0)) candidate.setFullYear(yr + 1);
        dateObj = candidate;
        explicitDateFound = true;
      }
    }

    const dDayMonth = !explicitDateFound && removeMatch(new RegExp(`\\b(?:on\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${monthAlt})(?:,?\\s*(\\d{4}))?\\b`, 'i'));
    if (dDayMonth) {
      const dy = Number(dDayMonth[1]);
      const mo = MONTH_WORD_TO_INDEX[dDayMonth[2].toLowerCase()];
      let yr = dDayMonth[3] ? Number(dDayMonth[3]) : ref.getFullYear();
      const candidate = new Date(yr, mo, dy);
      if (candidate.getMonth() === mo && candidate.getDate() === dy) {
        if (!dDayMonth[3] && candidate < addDaysDate(ref, 0)) candidate.setFullYear(yr + 1);
        dateObj = candidate;
        explicitDateFound = true;
      }
    }

    const slashMatch = !explicitDateFound && removeMatch(/\b(?:on\s+)?(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
    if (slashMatch) {
      // Assume DD/MM for en-IN / global convention
      const dy = Number(slashMatch[1]);
      const mo = Number(slashMatch[2]) - 1;
      let yr = slashMatch[3] ? Number(slashMatch[3]) : ref.getFullYear();
      if (yr < 100) yr += 2000;
      const candidate = new Date(yr, mo, dy);
      if (mo >= 0 && mo <= 11 && candidate.getMonth() === mo && candidate.getDate() === dy) {
        if (!slashMatch[3] && candidate < addDaysDate(ref, 0)) candidate.setFullYear(yr + 1);
        dateObj = candidate;
        explicitDateFound = true;
      }
    }

    const nextDayRe = new RegExp(`\\b(?:(next|this|on)\\s+)?(sundays?|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?)\\b`, 'i');
    const nextDayMatch = !explicitDateFound && removeMatch(nextDayRe);
    if (nextDayMatch) {
      const mod = (nextDayMatch[1] || '').toLowerCase();
      const targetIdx = DAY_WORD_TO_INDEX[nextDayMatch[2].toLowerCase()];
      let diff = (targetIdx - ref.getDay() + 7) % 7;
      if (mod === 'next') diff = diff === 0 ? 7 : diff;
      else if (diff === 0 && time && timeToMinutes(time) <= ref.getHours() * 60 + ref.getMinutes()) {
        diff = 7;
      }
      dateObj = addDaysDate(ref, diff);
      explicitDateFound = true;
    }

    // If weekly recurrence has byDay and no explicit date, pick earliest matching day >= today
    if (!explicitDateFound && recurrence.freq === 'weekly' && recurrence.byDay.length) {
      const refMins = ref.getHours() * 60 + ref.getMinutes();
      let bestOffset = 7;
      recurrence.byDay.forEach(code => {
        const idx = DAY_CODES.indexOf(code);
        let diff = (idx - ref.getDay() + 7) % 7;
        if (diff === 0 && time && timeToMinutes(time) <= refMins) diff = 7;
        if (diff < bestOffset) bestOffset = diff;
      });
      dateObj = addDaysDate(ref, bestOffset);
      explicitDateFound = true;
    }

    if (!explicitDateFound) {
      dateObj = addDaysDate(ref, 0);
      if (time) {
        const nowMins = ref.getHours() * 60 + ref.getMinutes();
        if (timeToMinutes(time) <= nowMins) {
          dateObj = addDaysDate(ref, 1);
          warnings.push('That time has passed today — defaulted to tomorrow.');
        }
      }
    }

    // 5. Clean leading filler commands & dangling connectors
    let title = work
      .replace(/^(?:please|hey|ok|okay|yo|can you|could you)\s+/i, '')
      .replace(/^(?:remind\s+me\s+to|remind\s+me\s+about|remind\s+me|set\s+a?\s*reminder\s+(?:to|for)|add\s+a?\s*(?:task|reminder|event|block)\s+(?:to|for)|create\s+a?\s*(?:task|reminder|event|block)\s+(?:to|for)|schedule\s+a?|book\s+a?|add|todo|to\s+do)\s+/i, '')
      .replace(/^(?:on|at|by|for|to|of|the)\s+/i, '')
      .replace(/\s+(?:on|at|by|for|every|the|with|and|,|-|:)$/i, '')
      .replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (/^(?:(?:um+|uh+|er+|ah+|hmm+)(?:\s+|$))+$/i.test(title)) title = '';

    if (title) {
      title = title.charAt(0).toUpperCase() + title.slice(1);
    }
    title = clampText(title, MAX_TITLE_LEN);

    if (!title) {
      warnings.push('Task title looks empty — please type or re-record before saving.');
    }
    if (!time) {
      warnings.push('No time detected — pick a time or save as a task without a time slot.');
    }

    return {
      title,
      date: formatISODate(dateObj),
      time,
      durationMins: time ? 30 : 30,
      recurrence,
      priority,
      target: time ? 'schedule' : 'task',
      rawTranscript,
      warnings
    };
  }

  function sanitizeParsedTask(input) {
    const src = input && typeof input === 'object' ? input : {};
    const title = clampText(src.title, MAX_TITLE_LEN);
    const date = isValidISODate(src.date) ? src.date : formatISODate(new Date());
    const time = src.time && isValidTime24(src.time) ? src.time : null;
    const durationMins = Math.max(15, Math.min(480, Math.round(Number(src.durationMins) || 30)));
    const recurrence = normalizeRecurrence(src.recurrence);
    const priority = normalizePriority(src.priority);
    const target = src.target === 'task' ? 'task' : (time ? 'schedule' : 'task');
    return {
      title,
      date,
      time,
      durationMins,
      recurrence,
      priority,
      target,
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

    if (rec.freq === 'daily') {
      return diffDays % rec.interval === 0;
    }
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
      const expectedDay = Math.min(startDt.getDate(), lastDay);
      return targetDt.getDate() === expectedDay;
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
        const names = r.byDay.map(c => DAY_NAMES_FULL[DAY_CODES.indexOf(c)].slice(0, 3));
        return `Every ${names.join(', ')}`;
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

  function formatCompactDate(iso) {
    return String(iso || '').replace(/-/g, '');
  }

  function formatCompactDateTime(iso, hhmm) {
    return `${formatCompactDate(iso)}T${String(hhmm || '09:00').replace(':', '')}00`;
  }

  function buildICSContent(task) {
    const clean = sanitizeParsedTask(task);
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
      `SUMMARY:${icsEscape(clean.title || 'Studio Task')}`,
      `DESCRIPTION:${icsEscape(`Priority: ${clean.priority}`)}`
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
    params.set('text', clean.title || 'Studio Task');
    params.set('details', `Created in SHADOW EDITS WORKFLOW · Priority: ${clean.priority}`);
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
        return {
          message: 'Microphone permission was denied. Enable it in your browser site settings, or type your task below.',
          fallback: true,
          denied: true
        };
      case 'service-not-allowed':
        return {
          message: 'Speech recognition service is unavailable or blocked (for example, an on-device language pack is missing). You can type your task below.',
          fallback: true,
          denied: false
        };
      case 'no-speech':
        return {
          message: 'No speech detected. Speak clearly near the mic and try again, or type your task below.',
          fallback: true,
          denied: false
        };
      case 'audio-capture':
        return {
          message: 'No microphone was found on this device. Connect a mic or type your task below.',
          fallback: true,
          denied: false
        };
      case 'network':
        return {
          message: 'Speech service network error. Check your connection, install the on-device model if supported, or type your task below.',
          fallback: true,
          denied: false
        };
      case 'language-not-supported':
        return {
          message: 'Selected speech language is not supported by this browser. Try switching to English (US) or typing your task below.',
          fallback: true,
          denied: false
        };
      case 'aborted':
        return { message: 'Listening stopped.', fallback: false, denied: false };
      default:
        return {
          message: 'Voice recognition hit an unexpected issue. Please retry or type your task below.',
          fallback: true,
          denied: false
        };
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

  const VoiceScheduler = {
    VOICE_CONSENT_KEY,
    VOICE_CONSENT_COPY,
    MAX_TRANSCRIPT_LEN,
    MAX_TITLE_LEN,
    DAY_CODES,
    DAY_NAMES_FULL,
    VALID_PRIORITIES,
    VALID_FREQS,
    stripControlChars,
    clampText,
    isValidISODate,
    isValidTime24,
    normalizePriority,
    normalizeRecurrence,
    parseVoiceCommand,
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

  global.VoiceScheduler = VoiceScheduler;
})(typeof window !== 'undefined' ? window : globalThis);
