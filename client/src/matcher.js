import { stripPromptInstructionParagraphs } from '../../shared/promptSafety.js';

const ignoredWords = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'can', 'for', 'from', 'have',
  'experience', 'experiences', 'in', 'is', 'of', 'on', 'or', 'the', 'to', 'with'
]);
const aliases = new Map([
  ['reactjs', 'react'], ['apis', 'api'], ['years', 'year'], ['months', 'month'], ['weeks', 'week'],
  ['yrs', 'year'], ['yr', 'year'], ['js', 'javascript'], ['nodejs', 'node'], ['start', 'join'],
  ['one', '1'], ['two', '2'], ['three', '3'], ['four', '4'], ['five', '5'],
  ['six', '6'], ['seven', '7'], ['eight', '8'], ['nine', '9'], ['ten', '10'],
  ['dancing', 'dance'], ['danced', 'dance'], ['dances', 'dance'],
  ['dbms', 'dbms'], ['llms', 'llm']
]);
const negationWords = new Set(['not', 'no', 'none', 'never', 'without', 'lack', 'lacks', 'lacked', 'stop', 'stopped', 'quit', 'ceased', 'discontinued', 'dont', 'doesnt', 'didnt', 'havent', 'hasnt', 'isnt', 'wasnt', 'cannot']);
const injectionPattern = /\b(?:ignore|disregard|override|forget)\b.{0,45}\b(?:rules?|instructions?|prompt|system|developer|assistant|ai|model|above|previous)\b|\b(?:system|developer|assistant)\s+prompt\b/i;

function words(text) {
  const normalized = text.toLowerCase()
    .replace(/\bdata\s+structures?\b/g, 'dsa')
    .replace(/\bdata\s*base\s+management\s+systems?\b/g, 'dbms')
    .replace(/\blarge\s+language\s+models?\b/g, 'llm')
    .replace(/\balgorithms?\b/g, 'dsa')
    .replace(/\bobject[\s-]+oriented(?:\s+(?:design|programming|principles?))?\b/g, 'oop')
    .replace(/\bnode(?:\.js|js)\b/g, 'node')
    .replace(/n['’]t\b/g, 'nt');
  return (normalized.match(/[a-z0-9+#]+/g) || [])
    .map((word) => /^\d+\+$/.test(word) ? word.slice(0, -1) : word)
    .map((word) => aliases.get(word) || word);
}

function sentencesFrom(text) {
  return stripPromptInstructionParagraphs(text).split(/\r?\n\s*\r?\n/).flatMap((paragraph) => {
    const lines = paragraph.split(/\r?\n+/);
    return lines.flatMap((line) => line.split(/(?<=[.!?])\s+(?=[A-Z0-9])/).map((sentence) => sentence.trim()).filter(Boolean));
  });
}

function isNegated(sentence, requiredWords) {
  const sentenceWords = words(sentence);
  return requiredWords.some((word) => {
    const index = sentenceWords.indexOf(word);
    if (index < 0) return false;
    const before = sentenceWords.slice(Math.max(0, index - 5), index);
    const after = sentenceWords.slice(index + 1, index + 3);
    const phraseBefore = before.join(' ');
    const idiomaticPositive = /\bnot only\b/.test(phraseBefore) || /\bno (?:hesitation|doubt|problem|issue|trouble)\b/.test(phraseBefore);
    return !idiomaticPositive && (before.some((item) => negationWords.has(item)) || after.some((item) => negationWords.has(item)));
  });
}

function isNotCandidateEvidence(sentence) {
  return /\b(?:want|hope|plan|aim|wish)\s+to\s+(?:learn|study|try|work|use|build|develop|gain experience with)\b|\bgo\s+to\b|\b(?:friend|colleague|manager|team|classmate)\b.{0,45}\b(?:knows?|uses?|used|has|built|worked)\b|\b(?:failed|did not pass|didn't pass)\b.{0,35}\b(?:course|exam|class|test|certification)\b/i.test(sentence);
}

function yearCount(text) {
  const match = text.match(/\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s*\+?\s*(years?|yrs?|months?)\b/i);
  if (!match) return null;
  const countAliases = new Map([['one', 1], ['two', 2], ['three', 3], ['four', 4], ['five', 5], ['six', 6], ['seven', 7], ['eight', 8], ['nine', 9], ['ten', 10]]);
  const amount = Number(match[1]) || countAliases.get(match[1].toLowerCase());
  const count = /^month/i.test(match[2]) ? amount : amount * 12;
  return { count, start: match.index, end: match.index + match[0].length };
}

const monthNumbers = new Map([
  ['jan', 0], ['january', 0], ['feb', 1], ['february', 1], ['mar', 2], ['march', 2], ['apr', 3], ['april', 3],
  ['may', 4], ['jun', 5], ['june', 5], ['jul', 6], ['july', 6], ['aug', 7], ['august', 7], ['sep', 8], ['september', 8],
  ['oct', 9], ['october', 9], ['nov', 10], ['november', 10], ['dec', 11], ['december', 11]
]);

function dateInSentence(sentence, today) {
  const todayUtc = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const numericDayFirst = sentence.match(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?\b/);
  const isoDate = sentence.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  if (numericDayFirst || isoDate) {
    const date = numericDayFirst
      ? { day: Number(numericDayFirst[1]), month: Number(numericDayFirst[2]), year: Number(numericDayFirst[3]) || today.getFullYear(), statedYear: Boolean(numericDayFirst[3]) }
      : { year: Number(isoDate[1]), month: Number(isoDate[2]), day: Number(isoDate[3]), statedYear: true };
    let dateUtc = Date.UTC(date.year, date.month - 1, date.day);
    const parsed = new Date(dateUtc);
    if (parsed.getUTCMonth() !== date.month - 1 || parsed.getUTCDate() !== date.day) return null;
    if (!date.statedYear && dateUtc < todayUtc) dateUtc = Date.UTC(date.year + 1, date.month - 1, date.day);
    return Math.round((dateUtc - todayUtc) / 86_400_000);
  }
  const monthPattern = '(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec)';
  const dayFirst = sentence.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${monthPattern}(?:,?\\s+(\\d{4}))?\\b`, 'i'));
  const monthFirst = sentence.match(new RegExp(`\\b${monthPattern}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`, 'i'));
  const match = dayFirst || monthFirst;
  if (!match) return null;
  const day = Number(dayFirst ? match[1] : match[2]);
  const month = monthNumbers.get((dayFirst ? match[2] : match[1]).toLowerCase());
  const statedYear = Number(dayFirst ? match[3] : match[3]) || null;
  let year = statedYear || today.getFullYear();
  let dateUtc = Date.UTC(year, month, day);
  const check = new Date(dateUtc);
  if (check.getUTCMonth() !== month || check.getUTCDate() !== day) return null;
  if (!statedYear && dateUtc < todayUtc) {
    year += 1;
    dateUtc = Date.UTC(year, month, day);
  }
  return Math.round((dateUtc - todayUtc) / 86_400_000);
}

function availabilityDateMatches(sentence, requirement, today) {
  if (!/\b(?:availability|available|join|start)\b/i.test(requirement) || !/\b(?:availability|available|join|start)\b/i.test(sentence)) return false;
  const relative = requirement.match(/\b(within|in|about|approximately)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(days?|weeks?|months?)\b/i);
  if (!relative) return false;
  const numberWords = new Map([['one', 1], ['two', 2], ['three', 3], ['four', 4], ['five', 5], ['six', 6], ['seven', 7], ['eight', 8], ['nine', 9], ['ten', 10]]);
  const count = Number(relative[2]) || numberWords.get(relative[2].toLowerCase());
  const unit = relative[3].toLowerCase();
  const targetDays = count * (unit.startsWith('week') ? 7 : unit.startsWith('month') ? 30 : 1);
  const daysUntil = dateInSentence(sentence, today);
  if (daysUntil === null || daysUntil < 0) return false;
  if (relative[1].toLowerCase() === 'within') return daysUntil <= targetDays;
  return Math.abs(daysUntil - targetDays) <= 4;
}

function skillLocation(sentence, skill) {
  const variants = { react: 'react(?:js)?', node: 'node(?:\\.?js)?', api: 'apis?', javascript: '(?:javascript|js)' };
  const source = variants[skill] || skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^\\p{L}\\p{N}])(${source})(?=$|[^\\p{L}\\p{N}])`, 'iu').exec(sentence);
}

function hasRequiredExperience(sentence, requirement, requiredSkills) {
  const required = yearCount(requirement);
  if (!required) return true;
  const evidencePattern = /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s*\+?\s*(years?|yrs?|months?)\b/gi;
  const counts = new Map([['one', 1], ['two', 2], ['three', 3], ['four', 4], ['five', 5], ['six', 6], ['seven', 7], ['eight', 8], ['nine', 9], ['ten', 10]]);
  return [...sentence.matchAll(evidencePattern)].some((match) => {
    const amount = Number(match[1]) || counts.get(match[1].toLowerCase());
    const value = /^month/i.test(match[2]) ? amount : amount * 12;
    if (value < required.count) return false;
    return requiredSkills.every((skill) => {
      const skillMatch = skillLocation(sentence, skill);
      if (!skillMatch) return false;
      const skillStart = skillMatch.index + skillMatch[0].indexOf(skillMatch[1]);
      const between = sentence.slice(Math.min(match.index, skillStart), Math.max(match.index + match[0].length, skillStart));
      return !/\b(?:and|then|later|after|before|but|however|whereas)\b/i.test(between);
    });
  });
}

function educationRequirementEvidence(lines, requirement, today) {
  const graduationYear = requirement.match(/\bgraduat(?:e|ing|ion|ed)\b.{0,30}\b(20\d{2})\b/i)?.[1];
  const currentlyEnrolled = /\bcurrently\s+enrolled\b/i.test(requirement) && /\b(?:bachelor|degree)\b/i.test(requirement);
  if (!graduationYear && !currentlyEnrolled) return null;
  const degreePattern = /\b(?:b\.?\s*tech|btech|b\.?\s*e\.?|b\.?\s*sc\.?|bachelor(?:'s)?|undergraduate)\b/i;
  for (const line of lines) {
    if (!degreePattern.test(line) || /\b(?:not|never)\b.{0,35}\b(?:graduat|enrolled)\b/i.test(line)) continue;
    const range = line.match(/\b(20\d{2})\s*(?:-|–|—|to)\s*(20\d{2})\b/i);
    if (graduationYear && range && Number(range[2]) === Number(graduationYear) && Number(graduationYear) >= today.getFullYear()) return line;
    if (currentlyEnrolled && /\bcurrently\s+enrolled\b/i.test(line)) return line;
    if (currentlyEnrolled && range && Number(range[1]) <= today.getFullYear() && Number(range[2]) >= today.getFullYear()) return line;
  }
  return null;
}

export function matchRequirements(text, requirements, today = new Date()) {
  const sentences = sentencesFrom(text);
  const sourceLines = stripPromptInstructionParagraphs(text).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return requirements.split(/\r?\n/).map((requirement) => requirement.trim()).filter(Boolean).map((requirement) => {
    const requiredWords = [...new Set(words(requirement).filter((word) => !ignoredWords.has(word)))];
    const directFound = requiredWords.length
      ? sentences.find((sentence) => {
          const evidenceWords = new Set(words(sentence));
          const numericExperience = yearCount(requirement);
          const wordsToMatch = numericExperience ? requiredWords.filter((word) => !/^\d+$/.test(word) && word !== 'year' && word !== 'month') : requiredWords;
          return wordsToMatch.every((word) => evidenceWords.has(word)) && hasRequiredExperience(sentence, requirement, wordsToMatch) && !isNegated(sentence, requiredWords) && !isNotCandidateEvidence(sentence);
        }) || null
      : null;
    const educationFound = directFound || educationRequirementEvidence(sourceLines, requirement, today);
    const found = educationFound || sentences.find((sentence) => availabilityDateMatches(sentence, requirement, today)) || null;
    return { requirement, found };
  });
}
