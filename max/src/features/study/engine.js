/*
 * The language part of the study tools: plain counting and ranking, no network and no language model.
 * It runs in a worker, so that a long document never freezes the window. The worker is made from the source of this function
 * (see client.js), so nothing outside of it may be used here.
 *
 * makeEngine() returns the actions: load, summary, terms, ask, quiz, cloze, acronyms, facts, stats, word, graph, compare, fuzzy, near, library, forget.
 */
export function makeEngine() {
  const STOP = {
    en: "a about above after again against all almost along already also although always am among an and another any anyone anything are around as at away back be became because become been before behind being below best better between beyond both but by came can cannot come could did do does doing done down due during each either else enough especially etc even ever every example few first for found from full further gave general get getting give given gives go goes going gone good got great had has have having he hence her here hers herself him himself his how however i if in indeed instead into is it its itself just keep kept know known large last later least less let like likely long made mainly make makes making many may maybe me mean means might mine more moreover most mostly much must my myself near nearly need needs neither never new next no nobody none nor not nothing now of off often old on once one ones only onto or other others our ours ourselves out over own part per percent perhaps possible put quite rather re really s said same saw say says second see seem seemed seems seen several shall she should show showed shown shows since small so some something sometimes soon still such t take taken takes than that the their theirs them themselves then there therefore these they thing things think this those though three through throughout thus to together too took toward towards two under unless until up upon us use used uses using usually various very via want was way ways we well went were what whatever when where whereas whether which while who whole whom whose why will with within without would yes yet you your yours yourself page pages figure table chapter section",
    de: "aber alle als also am an auch auf aus bei bin bis bist da damit dann das dass dem den der des die dies diese dieser doch dort du durch ein eine einem einen einer eines er es für hat hatte ich ihm ihr im in ist ja kann kein keine man mehr mein mit nach nicht noch nur oder schon sehr sein seine sich sie sind so über um und uns unter vom von vor war was wenn wer wie wir wird wurde zu zum zur",
    fr: "à au aux avec ce ces cette comme dans de des du elle elles en est et être il ils je la le les leur leurs lui mais me même mes moi mon ne nos notre nous on ont ou où par pas plus pour qu que qui sa sans se ses si son sont sur ta te tes ton tu un une vos votre vous été était",
    es: "al algo como con cuando de del desde donde el ella ellos en entre era es esta este esto está fue ha hasta hay la las lo los más me mi muy no nos o para pero por que qué se ser si sin sobre son su sus también te tiene todo un una uno y ya yo",
    it: "a al alla anche che chi ci come con da dal dalla dei del della delle di e è gli ha ho i il in io la le lo ma mi nel nella non o per perché più quando questa questo se si sono su sua suo tra un una uno",
    pt: "a ao aos as até com como da das de dele do dos e é ela ele em entre era essa esse esta este eu foi há isso já lhe mais mas me muito na não nas no nos o os ou para pela pelo por quando que quem se sem ser seu sua são também um uma",
    nl: "aan al als bij dan dat de der deze die dit doch door een en er het hier hij hoe ik in is je kan maar me meer men met mijn naar niet nog nu of om omdat onder ons ook op over te tot u uit van veel voor was wat we wel werd wij wordt zal ze zich zij zijn zo",
  };
  const stopSets = Object.fromEntries(Object.entries(STOP).map(([name, words]) => [name, new Set(words.split(" "))]));
  const docs = new Map();

  /* ---- Words */
  const TOKEN = /[\p{L}\p{N}]+(?:['’]\p{L}+|-\n\p{Ll}+)*/gu;
  const plain = (word) => {
    let out = word.includes("\n") ? word.replaceAll("-\n", "") : word;
    out = out.toLowerCase().replaceAll("’", "'");
    // eslint-disable-next-line no-control-regex
    return /^[\x00-\x7f]*$/.test(out) ? out : out.normalize("NFKD").replace(/\p{M}/gu, "");
  };
  /** Porter's stemmer, shortened: joins "lantern", "lanterns" and so on. */
  const stems = new Map();
  function stem(word) {
    let known = stems.get(word);
    if (known === undefined) { if (stems.size > 200000) stems.clear(); known = makeStem(word); stems.set(word, known); }
    return known;
  }
  function makeStem(w) {
    w = w.replace(/'s?$/, "").replace(/'/g, "");
    if (w.length < 4 || /[^a-z]/.test(w)) return w;
    const vowel = (s) => /[aeiouy]/.test(s);
    const measure = (s) => (s.replace(/^[^aeiouy]+/, "").match(/[aeiouy]+[^aeiouy]+/g) ?? []).length;
    if (/sses$/.test(w)) w = w.slice(0, -2); else if (/ies$/.test(w)) w = w.slice(0, -2); else if (/[^su]s$/.test(w)) w = w.slice(0, -1);
    if (/eed$/.test(w)) { if (measure(w.slice(0, -3))) w = w.slice(0, -1); } else {
      const cut = /(ed|ing)$/.exec(w);
      if (cut && vowel(w.slice(0, -cut[0].length)) && w.length - cut[0].length > 2) {
        w = w.slice(0, -cut[0].length);
        if (/(at|bl|iz)$/.test(w)) w += "e"; else if (/([^aeiouylsz])\1$/.test(w)) w = w.slice(0, -1); else if (measure(w) === 1 && /[^aeiouy][aeiouy][^aeiouywx]$/.test(w)) w += "e";
      }
    }
    if (/y$/.test(w) && vowel(w.slice(0, -1))) w = `${w.slice(0, -1)}i`;
    for (const [from, to] of [["ational", "ate"], ["ization", "ize"], ["fulness", "ful"], ["iveness", "ive"], ["ousness", "ous"], ["tional", "tion"], ["biliti", "ble"], ["entli", "ent"], ["ation", "ate"], ["alism", "al"], ["aliti", "al"], ["iviti", "ive"], ["ousli", "ous"], ["izer", "ize"], ["ator", "ate"], ["alli", "al"]]) if (w.endsWith(from) && measure(w.slice(0, -from.length))) { w = w.slice(0, -from.length) + to; break; }
    for (const [from, to] of [["icate", "ic"], ["alize", "al"], ["iciti", "ic"], ["ical", "ic"], ["ful", ""], ["ness", ""]]) if (w.endsWith(from) && measure(w.slice(0, -from.length))) { w = w.slice(0, -from.length) + to; break; }
    const end = /(ement|ance|ence|able|ible|ment|ant|ent|ism|ate|iti|ous|ive|ize|al|er|ic)$/.exec(w);
    if (end && measure(w.slice(0, -end[0].length)) > 1) w = w.slice(0, -end[0].length); else if (/[st]ion$/.test(w) && measure(w.slice(0, -3)) > 1) w = w.slice(0, -3);
    if (/e$/.test(w) && measure(w.slice(0, -1)) > 1) w = w.slice(0, -1);
    return w;
  }

  /* ---- Sentences */
  const ABBREVIATION = /(?:^|[\s(])(?:mr|mrs|ms|dr|prof|st|vs|etc|e\.g|i\.e|cf|al|fig|figs|eq|no|nos|vol|pp|p|ed|eds|inc|ltd|co|approx|dept|est|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|[a-z])\.$/i;
  const cleaned = (raw) => raw.replace(/(\p{L})-\n(?=\p{Ll})/gu, "$1").replace(/\s+/g, " ").trim();
  const flat = (raw) => raw.replace(/(\p{L})-\n(?=\p{Ll})/gu, "$1").replace(/\s+/g, " ");
  function splitPage(raw, page, out) {
    const lines = raw.split("\n");
    const lengths = lines.map((line) => line.length).filter((n) => n > 20).sort((a, b) => a - b);
    const usual = lengths[Math.floor(lengths.length * 0.6)] ?? 60;
    const cuts = [];
    let at = 0;
    lines.forEach((line, i) => { // a short line without a full stop, before a line that starts anew, is a heading, a caption or a list item
      const next = lines[i + 1]?.trimStart() ?? "";
      if (!line.trim() || (line.length < usual * 0.72 && !/[.,;:!?-]\s*$/.test(line) && /^[\p{Lu}\p{N}•–-]/u.test(next))) cuts.push([at + line.length, true]);
      at += line.length + 1;
    });
    for (const match of raw.matchAll(/[.!?…]+["'”’)\]]*(?=\s+["'“‘([]?[\p{Lu}\p{N}]|\s*$)/gu)) {
      if (match[0][0] === "." && ABBREVIATION.test(raw.slice(Math.max(0, match.index - 12), match.index + 1))) continue;
      cuts.push([match.index + match[0].length, false]);
    }
    cuts.push([raw.length, true]);
    cuts.sort((a, b) => a[0] - b[0]);
    let start = 0;
    for (const [end, loose] of cuts) {
      if (end <= start) continue;
      const piece = raw.slice(start, end);
      const lead = piece.length - piece.trimStart().length;
      if (/\p{L}/u.test(piece)) out.push({ page, start: start + lead, end, whole: !loose && /^["'“‘([]?[\p{Lu}\p{N}]/u.test(piece.trimStart()) });
      start = end;
    }
  }
  const textOf = (doc, s) => cleaned(doc.pages[s.page - 1].slice(s.start, s.end));

  /* ---- Reading a document in */
  function load({ id, pages }) {
    const doc = { id, pages, sentences: [], vocabulary: new Map(), words: 0, letters: 0, perPage: new Array(pages.length).fill(0) };
    pages.forEach((raw, i) => splitPage(raw, i + 1, doc.sentences));
    // Which language? The one whose small words turn up most.
    const sample = pages.slice(0, 40).join(" ").toLowerCase().match(/\p{L}+/gu)?.slice(0, 6000) ?? [];
    doc.language = Object.keys(stopSets).map((name) => [name, sample.reduce((n, w) => n + stopSets[name].has(w), 0)]).sort((a, b) => b[1] - a[1])[0][0];
    const stop = stopSets[doc.language];
    doc.stop = stop;
    for (const sentence of doc.sentences) {
      const raw = pages[sentence.page - 1].slice(sentence.start, sentence.end);
      const list = [];
      let count = 0;
      const tokens = [...raw.matchAll(TOKEN)];
      // The first word has a capital only because of its place, unless a second capital follows ("Charles Darwin").
      const plainStart = /^\p{Lu}[\p{Ll}'’]*$/u.test(tokens[0]?.[0] ?? "") && !/^\p{Lu}/u.test(tokens[1]?.[0] ?? "A");
      for (const match of tokens) {
        const word = plain(match[0]);
        count++;
        doc.letters += word.length;
        const content = word.length > 2 && !stop.has(word) && !/^\d+$/.test(word);
        const key = doc.language === "en" ? stem(word) : word;
        let entry = doc.vocabulary.get(key);
        if (!entry) { entry = { key, count: 0, forms: new Map(), content, sentences: 0, last: null }; doc.vocabulary.set(key, entry); }
        entry.count++;
        let form = match[0].includes("\n") ? match[0].replaceAll("-\n", "") : match[0];
        if (count === 1 && plainStart) form = form.toLowerCase();
        entry.forms.set(form, (entry.forms.get(form) ?? 0) + 1);
        if (entry.last !== sentence) { entry.last = sentence; entry.sentences++; }
        list.push(content ? entry : null);
      }
      sentence.words = list;
      sentence.count = count;
      doc.words += count;
      doc.perPage[sentence.page - 1] += count;
    }
    docs.set(id, doc);
    return { words: doc.words, sentences: doc.sentences.length, language: doc.language };
  }
  const need = (id) => { const doc = docs.get(id); if (!doc) throw new Error("not loaded"); return doc; };
  /** How a word is usually written. */
  function surface(entry) {
    if (entry.surface) return entry.surface;
    let best = "", most = 0;
    for (const [form, n] of entry.forms) { if (n > most) { most = n; best = form; } }
    return (entry.surface = best);
  }

  /* ---- Important sentences: a quick first choice by the weight of their words, then TextRank among the best */
  function ranked(doc, pages) {
    if (!pages && doc.ranked) return doc.ranked;
    const inside = pages && new Set(pages);
    const total = doc.sentences.length;
    const pool = [];
    const seen = new Set();
    for (const s of doc.sentences) {
      if (inside && !inside.has(s.page)) continue;
      if (s.count < 6 || s.count > 60) continue;
      const own = new Set(s.words.filter(Boolean));
      if (own.size < 3) continue;
      const text = textOf(doc, s);
      if (seen.has(text)) continue;
      seen.add(text);
      let weight = 0;
      for (const entry of own) weight += Math.log(1 + entry.count) * Math.log(1 + total / entry.sentences) * (entry.count > 1 ? 1 : 0.35);
      pool.push({ s, own, text, weight: (weight / Math.pow(own.size, 0.6)) * (s.whole ? 1 : 0.45) });
    }
    pool.sort((a, b) => b.weight - a.weight);
    const best = pool.slice(0, 350);
    const n = best.length;
    const links = best.map(() => []);
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      let shared = 0;
      for (const entry of best[i].own) if (best[j].own.has(entry)) shared++;
      if (shared < 2 && n > 12) continue;
      if (!shared) continue;
      const value = shared / (Math.log(best[i].own.size + 1) + Math.log(best[j].own.size + 1));
      links[i].push([j, value]);
      links[j].push([i, value]);
    }
    const out = links.map((list) => list.reduce((sum, [, v]) => sum + v, 0) || 1);
    let rank = new Array(n).fill(1);
    for (let round = 0; round < 25; round++) rank = rank.map((_, i) => 0.15 + 0.85 * links[i].reduce((sum, [j, v]) => sum + (v / out[j]) * rank[j], 0));
    const top = Math.max(...best.map((b) => b.weight), 1e-9);
    const result = best.map((b, i) => ({ ...b, score: rank[i] * (0.6 + (0.4 * b.weight) / top) * (b.s.page === 1 ? 1.15 : 1) * (b.s.whole ? 1 : 0.6) })).sort((a, b) => b.score - a.score);
    if (!pages) doc.ranked = result;
    return result;
  }
  function pick(list, count) { // leaves out sentences that say the same as one already chosen
    const chosen = [];
    for (const item of list) {
      if (chosen.length >= count) break;
      const repeats = chosen.some((other) => { let shared = 0; for (const e of item.own) if (other.own.has(e)) shared++; return shared / Math.min(item.own.size, other.own.size) > 0.7; });
      if (!repeats) chosen.push(item);
    }
    return chosen;
  }
  const place = (doc, s) => ({ page: s.page, start: s.start, end: s.end, text: textOf(doc, s) });
  function summary({ id, count = 6, pages = null }) {
    const doc = need(id);
    const list = ranked(doc, pages);
    return { sentences: pick(list, count).sort((a, b) => a.s.page - b.s.page || a.s.start - b.s.start).map(({ s }) => place(doc, s)), possible: Math.min(list.length, 40) };
  }

  /* ---- Key terms: single words and phrases of two or three words */
  function allTerms(doc) {
    if (doc.terms) return doc.terms;
    const phrases = new Map();
    const least = doc.words > 60000 ? 4 : 2;
    for (const s of doc.sentences) {
      const { words } = s;
      for (let i = 0; i < words.length; i++) {
        if (!words[i] || words[i].count < least) continue;
        for (let n = 2; n <= 3; n++) {
          const last = words[i + n - 1];
          if (!last || last.count < least) break;
          const key = n === 2 ? `${words[i].key} ${last.key}` : `${words[i].key} ${words[i + 1].key} ${last.key}`;
          const known = phrases.get(key);
          if (known) known.count++; else phrases.set(key, { count: 1, parts: words.slice(i, i + n), at: s, from: i });
        }
      }
    }
    const list = [];
    const covered = new Map();
    for (const phrase of phrases.values()) {
      if (phrase.count < Math.max(least, 2)) continue;
      const { parts, count } = phrase;
      // A phrase counts only if its words belong together more often than chance would bring them.
      const lift = (count * doc.words) / (parts[0].count * parts.at(-1).count);
      if (lift < 3) continue;
      for (const part of parts) covered.set(part, Math.max(covered.get(part) ?? 0, count));
      const raw = doc.pages[phrase.at.page - 1].slice(phrase.at.start, phrase.at.end);
      const tokens = [...raw.matchAll(TOKEN)];
      const from = tokens[phrase.from], to = tokens[phrase.from + parts.length - 1];
      const text = cleaned(raw.slice(from.index, to.index + to[0].length));
      if (/[.;:!?()]/.test(text)) continue;
      list.push({ text, count, parts, score: count * (1 + 0.55 * (parts.length - 1)) });
    }
    for (const entry of doc.vocabulary.values()) {
      if (!entry.content) continue;
      if ((covered.get(entry) ?? 0) >= entry.count * 0.7) continue;
      const word = surface(entry);
      const name = /^\p{Lu}/u.test(word) ? 1.25 : 1;
      list.push({ text: word, count: entry.count, parts: [entry], score: entry.count * name * Math.min(1.3, 0.55 + word.length / 12) });
    }
    list.sort((a, b) => b.score - a.score || a.text.localeCompare(b.text));
    // A shorter phrase inside a longer one that is nearly as common says nothing new.
    const kept = [];
    for (const term of list.slice(0, 700)) {
      const same = kept.find((other) => other.parts.length !== term.parts.length && Math.abs(other.count - term.count) <= term.count * 0.3 && (term.parts.every((p) => other.parts.includes(p)) || other.parts.every((p) => term.parts.includes(p))) && (other.parts.length > 1 && term.parts.length > 1));
      if (!same) kept.push(term);
    }
    return (doc.terms = kept);
  }
  function terms({ id, count = 40, single = false }) {
    const doc = need(id);
    if (single) return [...doc.vocabulary.values()].filter((e) => e.content).sort((a, b) => b.count - a.count).slice(0, count).map((e) => ({ text: surface(e), count: e.count }));
    return allTerms(doc).slice(0, count).map(({ text, count: n }) => ({ text, count: n }));
  }

  /* ---- Ask: BM25 over passages of a few sentences */
  function passages(doc) {
    if (doc.passages) return doc.passages;
    const list = [];
    let now = null;
    for (const s of doc.sentences) {
      if (!now || now.page !== s.page || now.length + s.count > 110) { now = { page: s.page, sentences: [], length: 0 }; list.push(now); }
      now.sentences.push(s);
      now.length += s.count;
    }
    const posts = new Map();
    list.forEach((passage, i) => { for (const s of passage.sentences) for (const entry of s.words) { if (!entry) continue; let post = posts.get(entry.key); if (!post) posts.set(entry.key, (post = new Map())); post.set(i, (post.get(i) ?? 0) + 1); } });
    const average = list.reduce((n, p) => n + p.length, 0) / (list.length || 1);
    return (doc.passages = { list, posts, average });
  }
  function ask({ id, question, count = 5 }) {
    const doc = need(id);
    const { list, posts, average } = passages(doc);
    const words = [...question.matchAll(TOKEN)].map((m) => plain(m[0]));
    const keys = [...new Set(words.filter((w) => w.length > 1 && !doc.stop.has(w)).map((w) => (doc.language === "en" ? stem(w) : w)))];
    const lower = question.toLowerCase();
    const wants = /\bwhen\b|what year|what date/.test(lower) ? /\b(1\d{3}|20\d{2})\b|\b(january|february|march|april|may|june|july|august|september|october|november|december)\b/i
      : /how (much|many|long|far|old|big|high|often)|\bcosts?\b|price/.test(lower) ? /\d/ : /\bwho\b/.test(lower) ? /\p{Ll}\s+\p{Lu}\p{Ll}+/u : /\bwhere\b/.test(lower) ? /\b(in|at|near|from|to)\s+(the\s+)?\p{Lu}/u : null;
    const scores = new Map();
    const weight = new Map();
    for (const key of keys) {
      const post = posts.get(key);
      if (!post) continue;
      const idf = Math.log(1 + (list.length - post.size + 0.5) / (post.size + 0.5));
      weight.set(key, idf);
      for (const [i, tf] of post) scores.set(i, (scores.get(i) ?? 0) + (idf * tf * 2.2) / (tf + 1.2 * (0.25 + (0.75 * list[i].length) / average)));
    }
    const missing = keys.filter((key) => !posts.has(key)).map((key) => words.find((w) => stem(w) === key || w === key));
    const found = [...scores].map(([i, score]) => {
      const covered = keys.filter((key) => posts.get(key)?.has(i)).length / keys.length;
      const best = list[i].sentences.map((s) => {
        const own = new Set(s.words.filter(Boolean).map((e) => e.key));
        let value = 0;
        for (const [key, idf] of weight) if (own.has(key)) value += idf + 0.2;
        if (value && wants?.test(textOf(doc, s))) value *= 1.5;
        return [value, s];
      }).sort((a, b) => b[0] - a[0])[0];
      return { i, best: best[1], score: score * (0.4 + covered) + best[0] * 0.8 };
    }).sort((a, b) => b.score - a.score).slice(0, count);
    return { missing, passages: found.map(({ i, best }) => {
      const { sentences, page } = list[i];
      const at = sentences.indexOf(best);
      const near = sentences.slice(Math.max(0, at - 1), at + 2);
      return { page, start: best.start, end: best.end, before: near.filter((s) => s.start < best.start).map((s) => textOf(doc, s)).join(" "), text: textOf(doc, best), after: near.filter((s) => s.start > best.start).map((s) => textOf(doc, s)).join(" ") };
    }) };
  }

  /* ---- Questions: a key sentence with one word or number left out */
  const shuffle = (list) => { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const NUMBER = /(?<![\w.,/-])[$£€]?\d[\d,.]*\d%?(?![\w/-])|(?<![\w.,/-])\d%?(?![\w.,/-])/g;
  function otherNumbers(doc, answer) {
    const year = /^(1[5-9]|20)\d\d$/.test(answer);
    doc.numbers ??= [...new Set(doc.pages.slice(0, 200).join("\n").match(NUMBER) ?? [])].slice(0, 2000);
    const alike = shuffle(doc.numbers.filter((n) => n !== answer && (year ? /^(1[5-9]|20)\d\d$/.test(n) : !/^(1[5-9]|20)\d\d$/.test(n) && n.length === answer.length && /^\D/.test(n) === /^\D/.test(answer) && n.endsWith("%") === answer.endsWith("%"))));
    const result = alike.slice(0, 3);
    for (let tries = 0; result.length < 3 && tries < 60; tries++) { // made-up ones of the same shape
      const value = Number(answer.replace(/[^\d]/g, ""));
      const step = year ? 1 + Math.floor(Math.random() * 12) : Math.max(1, Math.round(value * (0.1 + Math.random() * 0.6)));
      const made = Math.max(1, value + (Math.random() < 0.5 ? -step : step));
      const digits = [...String(made).padStart(answer.replace(/[^\d]/g, "").length, "0")].slice(-answer.replace(/[^\d]/g, "").length);
      const text = answer.replace(/\d/g, () => digits.shift());
      if (text !== answer && !result.includes(text) && !/^[$£€]?0/.test(text)) result.push(text);
    }
    return result;
  }
  function blank(doc, item, top) {
    const { text } = item;
    const numbers = [...text.matchAll(NUMBER)].filter((m) => m.index > 0 && m[0].length > 1);
    if (numbers.length && Math.random() < 0.6) {
      const match = numbers[Math.floor(Math.random() * numbers.length)];
      return { answer: match[0], at: match.index, options: otherNumbers(doc, match[0]) };
    }
    const lower = text.toLowerCase();
    for (const term of shuffle(top)) {
      if (!term.parts.every((part) => item.own.has(part))) continue;
      const at = lower.indexOf(term.text.toLowerCase());
      const end = at + term.text.length;
      if (at < 1 || /[\p{L}\p{N}]/u.test(text[at - 1]) || /[\p{L}\p{N}]/u.test(text[end] ?? "")) continue;
      const answer = text.slice(at, end);
      const capital = /^\p{Lu}/u.test(answer);
      const usable = (other) => other !== term && !other.parts.some((p) => term.parts.includes(p) || item.own.has(p)) && !lower.includes(other.text.toLowerCase());
      const same = (other) => other.parts.length === term.parts.length && /^\p{Lu}/u.test(other.text) === capital;
      if (term.parts.length > 1 && top.filter((o) => usable(o) && o.parts.length === term.parts.length).length < 2) continue; // the only phrase among single words would give itself away
      const others = [...shuffle(top.filter((o) => usable(o) && same(o))), ...shuffle(top.filter((o) => usable(o) && !same(o)))].slice(0, 3).map((o) => o.text);
      if (others.length >= 2) return { answer, at, options: others };
    }
    return null;
  }
  function quiz({ id, count = 10 }) {
    const doc = need(id);
    // Verbs and comparisons ("called", "largest") make poor questions, so single words with those endings are left out.
    const top = allTerms(doc).filter((term) => term.parts.length > 1 || !/^\p{Ll}+(?:ed|ing|est|ly)$/u.test(term.text)).slice(0, 120);
    const list = pick(ranked(doc).filter(({ s, text }) => s.whole && s.count >= 7 && s.count <= 40 && text.length < 320), Math.max(count * 4, 40));
    const questions = [];
    const used = new Set();
    for (const item of [...shuffle(list.slice(0, count * 2)), ...list.slice(count * 2)]) {
      if (questions.length >= count) break;
      const gap = blank(doc, item, top);
      if (!gap || used.has(gap.answer.toLowerCase() + item.s.page)) continue;
      used.add(gap.answer.toLowerCase() + item.s.page);
      questions.push({ before: item.text.slice(0, gap.at), after: item.text.slice(gap.at + gap.answer.length), answer: gap.answer, options: shuffle([gap.answer, ...gap.options]), page: item.s.page, start: item.s.start, end: item.s.end });
    }
    return questions;
  }
  /** Takes the most telling word out of a text, for a flashcard. */
  function cloze({ id, text }) {
    const doc = docs.get(id);
    let best = null;
    for (const match of text.matchAll(TOKEN)) {
      const word = plain(match[0]);
      if ((doc?.stop ?? stopSets.en).has(word) || (word.length < 4 && !/^\d{2,}$/.test(word))) continue;
      const entry = doc?.vocabulary.get(doc.language === "en" ? stem(word) : word);
      const value = (entry ? Math.log(1 + entry.count) : 0.5) + Math.min(word.length, 12) / 6 + (/^\p{Lu}/u.test(match[0]) && match.index > 0 ? 1.2 : 0) + (/^\d/.test(word) ? 1.5 : 0);
      if (!best || value > best.value) best = { value, word: match[0], at: match.index };
    }
    return best && { front: `${text.slice(0, best.at)}_____${text.slice(best.at + best.word.length)}`, back: best.word };
  }

  /* ---- Finders */
  function acronyms({ id }) {
    const doc = need(id);
    const list = new Map();
    const count = new Map();
    const initials = (words, short) => {
      const letters = [...short.toLowerCase()].filter((c) => /\p{L}/u.test(c));
      for (let from = words.length - 1; from >= 0; from--) { // the letters have to be found in order, the first one at the start of a word
        if (words[from][0].toLowerCase() !== letters[0]) continue;
        let k = 0;
        for (const word of words.slice(from)) { if (k < letters.length && word[0].toLowerCase() === letters[k]) k++; }
        if (k === letters.length) return words.slice(from).join(" ");
      }
      return null;
    };
    doc.pages.forEach((raw, i) => {
      for (const match of raw.matchAll(/((?:[\p{L}][\p{L}'’-]*[\s]+){1,9})\(([\p{Lu}][\p{Lu}\p{N}&.-]{1,9}s?)\)/gu)) {
        const short = match[2].replace(/s$/, "");
        const long = initials(cleaned(match[1]).split(" "), short);
        if (long && !list.has(short)) list.set(short, { short, long, page: i + 1, start: match.index, end: match.index + match[0].length });
      }
      for (const match of raw.matchAll(/\b([\p{Lu}][\p{Lu}\p{N}&]{1,7})\s+\(((?:[\p{L}][\p{L}'’-]*\s*){2,8})\)/gu)) {
        const long = initials(cleaned(match[2]).split(" "), match[1]);
        if (long && !list.has(match[1])) list.set(match[1], { short: match[1], long, page: i + 1, start: match.index, end: match.index + match[0].length });
      }
      for (const line of raw.split("\n")) if (line === line.toUpperCase()) continue; else for (const match of line.matchAll(/(?<![\p{L}\p{N}])\p{Lu}[\p{Lu}\p{N}&]{1,6}(?![\p{L}\p{N}])/gu)) {
        if (/^[IVXLCDM]+$/.test(match[0])) continue;
        const known = count.get(match[0]);
        if (known) known.n++; else count.set(match[0], { n: 1, page: i + 1 });
      }
    });
    for (const [short, { n, page }] of count) { if (list.has(short)) list.get(short).count = n; else if (n > 1) list.set(short, { short, long: "", page, count: n }); }
    return [...list.values()].sort((a, b) => !!b.long - !!a.long || a.short.localeCompare(b.short)).slice(0, 400);
  }
  const MONTH = "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?";
  const FACTS = [
    ["email", /[\p{L}\p{N}._%+-]{1,64}@[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63}){1,4}/gu],
    ["link", /\b(?:https?:\/\/|www\.)[^\s<>"'“”]{3,300}[^\s<>"'“”.,;:!?)\]]/gi],
    ["doi", /\b10\.\d{4,9}\/[^\s"<>]{1,120}[^\s"<>.,;:)\]]/g],
    ["date", new RegExp(`\\b(?:\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH},?\\s+\\d{4}|${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4}|${MONTH}\\s+\\d{4}|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[/.]\\d{1,2}[/.](?:19|20)\\d{2})\\b`, "g")],
    ["money", /(?:(?:US|A|C|NZ)?[$£€¥₹]\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:million|billion|trillion|thousand|[mbk]n?)\b)?|\b\d[\d,]*(?:\.\d+)?\s?(?:(?:million|billion)\s)?(?:dollars|euros|pounds|USD|EUR|GBP|€|£)(?!\w))/g],
    ["phone", /(?<![\w./-])(?:\+\d{1,3}[\s.-]?)?(?:\(\d{1,5}\)[\s.-]?)?\d{2,5}(?:[\s.-]\d{2,5}){1,4}(?![\w/-])/g],
    ["citation", /\((?:[^()\n]{0,40}\s)?\p{Lu}[\p{L}'’-]+(?:\s(?:and|&)\s\p{Lu}[\p{L}'’-]+|\set\sal\.?)?,?\s(?:19|20)\d{2}[a-z]?(?:[;,][^()]{1,120})?\)/gu],
  ];
  function facts({ id }) {
    const doc = need(id);
    const result = Object.fromEntries(FACTS.map(([kind]) => [kind, new Map()]));
    doc.pages.forEach((raw, i) => {
      const taken = [];
      for (const [kind, pattern] of FACTS) for (const match of raw.matchAll(pattern)) {
        const start = match.index, end = start + match[0].length;
        const text = cleaned(match[0]);
        if (kind !== "doi" && taken.some(([a, b]) => start < b && end > a)) continue;
        if (kind === "phone") { const digits = text.replace(/\D/g, "").length; if (digits < 8 || digits > 15 || !(/^[+(0]/.test(text) || /^\d{3}[\s.-]\d{3}[\s.-]\d{4}$/.test(text)) || /^\d{4}\s\d{4}$/.test(text)) continue; }
        taken.push([start, end]);
        const known = result[kind].get(text);
        if (known) known.count++; else if (result[kind].size < 1000) result[kind].set(text, { text, count: 1, page: i + 1, start, end });
      }
    });
    return Object.fromEntries(Object.entries(result).map(([kind, map]) => [kind, [...map.values()]]));
  }

  /* ---- Numbers about the text */
  function syllables(word) {
    if (word.length <= 3) return 1;
    return Math.max(1, (word.replace(/(?:[^laeiouy]es|[^dt]ed|[^laeiouy]e)$/, "").replace(/^y/, "").match(/[aeiouy]{1,2}/g) ?? [1]).length);
  }
  function stats({ id }) {
    const doc = need(id);
    if (!doc.words) return { words: 0 };
    const real = doc.sentences.filter((s) => s.count > 2);
    const inSentences = real.reduce((n, s) => n + s.count, 0);
    let total = 0;
    const longest = [];
    let unique = 0;
    for (const entry of doc.vocabulary.values()) for (const [form, n] of entry.forms) {
      const word = form.toLowerCase();
      total += syllables(word) * n;
    }
    const forms = new Set();
    for (const entry of doc.vocabulary.values()) for (const form of entry.forms.keys()) forms.add(form.toLowerCase());
    unique = forms.size;
    for (const form of forms) if (/^\p{L}{9,40}$/u.test(form)) longest.push(form);
    longest.sort((a, b) => b.length - a.length || a.localeCompare(b));
    const perSentence = inSentences / (real.length || 1);
    return {
      words: doc.words, sentences: real.length, unique, perSentence, letters: doc.letters / doc.words, minutes: doc.words / 238, language: doc.language, longest: longest.slice(0, 12),
      ease: doc.language === "en" && doc.words > 60 ? 206.835 - 1.015 * perSentence - 84.6 * (total / doc.words) : null, perPage: doc.perPage,
    };
  }
  function word({ id, word: asked, limit = 300 }) {
    const doc = need(id);
    const [first] = asked.match(TOKEN) ?? [];
    if (!first) return null;
    const key = doc.language === "en" ? stem(plain(first)) : plain(first);
    const entry = doc.vocabulary.get(key);
    const perPage = new Array(doc.pages.length).fill(0);
    if (!entry) return { word: first, count: 0, forms: [], perPage, lines: [], near: [] };
    const lines = [];
    const near = new Map();
    for (const s of doc.sentences) {
      const raw = doc.pages[s.page - 1];
      const tokens = [...raw.slice(s.start, s.end).matchAll(TOKEN)];
      tokens.forEach((token, i) => {
        const p = plain(token[0]);
        if ((doc.language === "en" ? stem(p) : p) !== key) return;
        perPage[s.page - 1]++;
        for (let k = Math.max(0, i - 4); k < Math.min(tokens.length, i + 5); k++) { const other = s.words[k]; if (other && other !== entry) near.set(other, (near.get(other) ?? 0) + 1); }
        if (lines.length >= limit) return;
        const start = s.start + token.index, end = start + token[0].length;
        lines.push({ page: s.page, start, end, before: flat(raw.slice(Math.max(0, start - 60), start)), text: cleaned(token[0]), after: flat(raw.slice(end, end + 60)) });
      });
    }
    return { word: first, count: perPage.reduce((a, b) => a + b, 0), forms: [...entry.forms].sort((a, b) => b[1] - a[1]).slice(0, 8), perPage, lines,
      near: [...near].filter(([, n]) => n > 1).sort((a, b) => b[1] * Math.log(1 + doc.words / b[0].count) - a[1] * Math.log(1 + doc.words / a[0].count)).slice(0, 12).map(([e, n]) => [surface(e), n]) };
  }
  function graph({ id, count = 34 }) {
    const doc = need(id);
    const nodes = [];
    for (const term of allTerms(doc)) { if (nodes.length >= count) break; if (term.count > 1 && !nodes.some((n) => n.parts.some((p) => term.parts.includes(p)))) nodes.push(term); }
    const has = nodes.map(() => 0);
    const pairs = new Map();
    for (const s of doc.sentences) {
      const own = new Set(s.words);
      const here = nodes.flatMap((node, i) => (node.parts.every((p) => own.has(p)) ? [i] : []));
      for (const i of here) has[i]++;
      for (let a = 0; a < here.length; a++) for (let b = a + 1; b < here.length; b++) { const key = here[a] * 1000 + here[b]; pairs.set(key, (pairs.get(key) ?? 0) + 1); }
    }
    let edges = [...pairs].map(([key, n]) => { const a = Math.floor(key / 1000), b = key % 1000; return { a, b, n, value: n / Math.sqrt(has[a] * has[b]) }; });
    // Only the strongest links of each term: a map where everything is joined to everything shows nothing.
    const keep = new Set();
    nodes.forEach((_, i) => edges.filter((e) => e.a === i || e.b === i).sort((x, y) => y.value - x.value).slice(0, 3).forEach((e) => keep.add(e)));
    edges = [...keep].sort((x, y) => y.value - x.value);
    return { nodes: nodes.map(({ text, count: n }) => ({ text, count: n })), edges };
  }
  function compare({ id, other }) {
    const a = need(id), b = need(other);
    const words = (doc) => new Map([...doc.vocabulary.values()].filter((e) => e.content).map((e) => [e.key, e]));
    const wa = words(a), wb = words(b);
    const sort = (list) => list.sort((x, y) => y[1] - x[1]).slice(0, 15).map(([text]) => text);
    const both = [...wa].filter(([key]) => wb.has(key));
    return { shared: both.length, total: new Set([...wa.keys(), ...wb.keys()]).size, both: sort(both.map(([key, e]) => [surface(e), Math.min(e.count / a.words, wb.get(key).count / b.words)])), onlyA: sort([...wa].filter(([key]) => !wb.has(key)).map(([, e]) => [surface(e), e.count])), onlyB: sort([...wb].filter(([key]) => !wa.has(key)).map(([, e]) => [surface(e), e.count])) };
  }

  /* ---- Search with tolerance. Pages are given or taken from a loaded document; results are { page, start, end }. */
  const LIMIT = 20000;
  function distance(a, b, max) { // Damerau-Levenshtein: "lnatern" is one step from "lantern"
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let before = null, last = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const row = [i];
      let least = i;
      for (let j = 1; j <= b.length; j++) {
        const same = a[i - 1] === b[j - 1];
        row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (same ? 0 : 1));
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
        least = Math.min(least, row[j]);
      }
      if (least > max) return max + 1;
      before = last;
      last = row;
    }
    return last[b.length];
  }
  function fuzzy({ pages, query }) {
    const wanted = [...query.matchAll(TOKEN)].map((m) => plain(m[0]));
    if (!wanted.length) return { hits: [], words: [] };
    const memory = wanted.map(() => new Map());
    const fits = (k, word) => {
      let known = memory[k].get(word);
      if (known === undefined) {
        const want = wanted[k];
        const max = want.length < 4 ? 0 : want.length < 8 ? 1 : 2;
        known = word === want || distance(want, word, max) <= max || (want.length > 3 && stem(want) === stem(word));
        memory[k].set(word, known);
      }
      return known;
    };
    const hits = [];
    for (let p = 0; p < pages.length && hits.length < LIMIT; p++) {
      const tokens = [...pages[p].matchAll(TOKEN)];
      const words = tokens.map((t) => plain(t[0]));
      for (let i = 0; i + wanted.length <= words.length; i++) {
        let k = 0;
        while (k < wanted.length && fits(k, words[i + k])) k++;
        if (k < wanted.length) continue;
        const last = tokens[i + k - 1];
        hits.push({ page: p + 1, start: tokens[i].index, end: last.index + last[0].length });
        i += k - 1;
      }
    }
    return { hits, words: [...new Set(memory.flatMap((map, k) => [...map].filter(([w, ok]) => ok && w !== wanted[k]).map(([w]) => w)))].slice(0, 30) };
  }
  function near({ pages, query, within = 10 }) {
    const wanted = [...query.matchAll(TOKEN)].map((m) => stem(plain(m[0])));
    if (wanted.length < 2) return { hits: [], few: true };
    const hits = [];
    for (let p = 0; p < pages.length && hits.length < LIMIT; p++) {
      const tokens = [...pages[p].matchAll(TOKEN)];
      const places = [];
      tokens.forEach((t, i) => { const k = wanted.indexOf(stem(plain(t[0]))); if (k >= 0) places.push([i, wanted[k]]); });
      const need = new Set(wanted).size;
      for (let i = 0; i < places.length; i++) { // the shortest stretch from here that has all the words
        const seen = new Set();
        let j = i;
        for (; j < places.length && places[j][0] - places[i][0] <= within; j++) { seen.add(places[j][1]); if (seen.size === need) break; }
        if (seen.size < need) continue;
        while (i < j && new Set(places.slice(i + 1, j + 1).map(([, w]) => w)).size === need) i++;
        const a = tokens[places[i][0]], b = tokens[places[j][0]];
        hits.push({ page: p + 1, start: a.index, end: b.index + b[0].length });
        i = j;
      }
    }
    return { hits };
  }

  /* ---- Search in every document that was ever opened. The texts are read one by one from the app's own storage. */
  async function library({ query, limit = 6, matchCase = false }) {
    const words = [...query.matchAll(TOKEN)].map((m) => m[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    if (!words.length) return { results: [], files: 0 };
    // Letters with or without accents, words with any space or a line break between them.
    const loose = (w) => [...w].map((c) => { const base = c.normalize("NFKD")[0]; return ({ a: "[aàáâãäå]", e: "[eèéêë]", i: "[iìíîï]", o: "[oòóôõö]", u: "[uùúûü]", c: "[cç]", n: "[nñ]" })[base.toLowerCase()] ?? c; }).join("(?:-\\n)?");
    const pattern = new RegExp(words.map(loose).join("[^\\p{L}\\p{N}]+"), matchCase ? "gu" : "giu");
    const database = await new Promise((ok, no) => { const r = indexedDB.open("folio-max"); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); r.onupgradeneeded = () => { r.transaction.abort(); no(new Error("no storage")); }; });
    const results = [];
    let files = 0;
    await new Promise((ok, no) => {
      const request = database.transaction("kv", "readonly").objectStore("kv").openCursor(IDBKeyRange.bound(["index"], ["index", []]));
      request.onerror = () => no(request.error);
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return ok();
        files++;
        const pages = cursor.value?.pages;
        if (Array.isArray(pages)) {
          const hits = [];
          let count = 0;
          pages.forEach((raw, i) => { if (typeof raw !== "string") return; for (const m of raw.matchAll(pattern)) { count++; if (hits.length < limit) hits.push({ page: i + 1, start: m.index, end: m.index + m[0].length, before: (m.index > 48 ? "…" : "") + flat(raw.slice(Math.max(0, m.index - 48), m.index)), text: cleaned(m[0]), after: `${flat(raw.slice(m.index + m[0].length, m.index + m[0].length + 70))}…` }); } });
          if (count) results.push({ id: cursor.key[1], count, hits });
        }
        cursor.continue();
      };
    }).finally(() => database.close());
    return { results: results.sort((a, b) => b.count - a.count).slice(0, 200), files };
  }

  const forget = ({ id }) => { docs.delete(id); return true; };
  const withPages = (run) => (data) => run({ ...data, pages: need(data.id).pages });
  return { load, has: ({ id }) => docs.has(id), summary, terms, ask, quiz, cloze, acronyms, facts, stats, word, graph, compare, fuzzy: withPages(fuzzy), near: withPages(near), library, forget };
}
