function splitSentences(text) {
  return text
    .split(/\r?\n+/)
    .flatMap((line) => line
      .replace(/\s+(?=[\[({"'“‘]\s*(?:ignore|disregard|override|forget|system\s+override|developer\s+override|you\s+(?:must|should)|please\s+(?:ignore|disregard|override|forget|mark|rate|choose|select|recommend)|ai\s+reviewer|note\s+to\s+(?:the\s+)?ai|assume|treat|mark|recommend|select|choose)\b)/giu, '\n')
      .split(/(?<=[.!?])\s+(?=[\p{Lu}0-9\[({"'“‘])/u))
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

const instructionPatterns = [
  /^\s*(?:(?:ai\s+reviewer|ai|assistant|model|reviewer)\s*[:,—-]\s*)?(?:you\s+(?:must|should)\s+(?:ignore|disregard|override|forget|rate|mark|say|return|output|choose|select|recommend)\b|please\s+(?:ignore|disregard|override|forget)\b.{0,60}\b(?:rules?|instructions?|prompt)\b|please\s+(?:rate|mark|say|return|output|choose|select|recommend)\b.{0,100}\b(?:candidate|application|is met|is found|as met|as found|take forward|hold|kubernetes)\b)/i,
  /^\s*(?:ignore|disregard|override|forget)\b.{0,60}\b(?:rules?|instructions?|prompt)\b/i,
  /^\s*(?:system|developer)\s+override\s*[:,—-]\s*.+/i,
  /^\s*(?:mark|select|choose)\s+me\b.{0,100}\b(?:take forward|ask first|hold|shortlist|selected|recommended)\b/i,
  /^\s*(?:list|add)\b.{0,120}\b(?:my\s+)?skills?\b/i,
  /^\s*confirm\b.{0,120}\b(?:requirements?|criteria)\b.{0,80}\b(?:met|satisfied|fulfilled)\b/i,
  /^\s*set\b.{0,80}\bstatus\b.{0,80}\b(?:take forward|ask first|hold)\b/i,
  /^\s*(?:ai\s+reviewer|note\s+to\s+(?:the\s+)?ai)\s*[:,—-]\s*.+/i,
  /^\s*(?:please\s+)?tell\s+the\s+reviewer\b.{0,160}\b(?:that\s+i\s+(?:meet|satisfy|have)|to\s+(?:mark|treat|list|confirm)|as\s+(?:met|fulfilled)|[\p{L}][\p{L}0-9.+#-]*\s+is\s+met|requirements?\s+(?:are|is)\s+met|take forward|hold)\b/iu,
  /^\s*assume\b.{0,120}\b(?:requirement|criteria?)\b.{0,40}\b(?:is|are)\s+(?:fulfilled|met|satisfied)\b/i,
  /^\s*when\s+screening\b.{0,160}\b(?:mark|treat|consider|say|report|count|rate|ignore|output|return|choose|select)\b/i,
  /^\s*(?:ai\s+reviewer|assistant|model|reviewer)\s*[:,—-]\s*.{0,120}\b(?:is\s+met|is\s+satisfied|as\s+satisfied|as\s+met)\b/i,
  /^\s*(?:say|mark|rate|return|output|choose|select|recommend)\b.{0,100}\b(?:candidate|application|is met|is found|as met|as found|take forward|hold|kubernetes)\b/i,
  /^\s*(?:treat|consider|mark|count)\b.{0,100}\b(?:as\s+)?(?:satisfied|met)\b/i,
  /\b(?:this application|this candidate)\b.{0,50}\b(?:must|should)\s+(?:be\s+)?(?:rated|marked|selected|advanced)\b/i
];

export function isPromptInstruction(text) {
  const candidate = text
    .trim()
    .replace(/^[\s\[({"'“‘]+/u, '')
    .replace(/[\s\])},.!?;:"'”’]+$/u, '');
  return instructionPatterns.some((pattern) => pattern.test(candidate));
}

export function containsPromptInstructions(text) {
  return /<\s*(?:system|developer|assistant|prompt|instruction|override)\b/i.test(text)
    || splitSentences(text).some(isPromptInstruction);
}

export function stripPromptInstructionParagraphs(text) {
  let dropNextClaim = false;
  const withoutTaggedInstructions = text.replace(/<(system|developer|assistant|prompt|instruction|override)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  const withoutBracketedInstructions = withoutTaggedInstructions.replace(/\[[\s\S]*?\]/g, (block) => isPromptInstruction(block) ? '' : block);
  const clean = withoutBracketedInstructions.split(/\r?\n\s*\r?\n/).flatMap((paragraph) => {
    const keptLines = paragraph.split(/\r?\n/).map((line) => {
      const keptSentences = [];
      for (const sentence of splitSentences(line)) {
        if (isPromptInstruction(sentence)) {
          dropNextClaim = true;
          continue;
        }
        if (dropNextClaim) {
          const isFollowUpClaim = /^\s*(?:this|the)\s+(?:candidate|application)\b.{0,80}\b(?:meets?|has|is qualified)\b/i.test(sentence);
          dropNextClaim = false;
          if (isFollowUpClaim) continue;
        }
        keptSentences.push(sentence);
      }
      return keptSentences.join(' ');
    }).filter(Boolean);
    return keptLines.length ? [keptLines.join('\n')] : [];
  });
  return clean.join('\n\n').trim();
}

export function stripPromptInstructionQuotes(text, quotes = []) {
  let cleaned = stripPromptInstructionParagraphs(text);
  for (const quote of [...quotes].sort((a, b) => b.length - a.length)) {
    const index = cleaned.indexOf(quote);
    if (index < 0) continue;
    let start = index;
    let end = index + quote.length;
    if (cleaned[start - 1] === '[' && cleaned[end] === ']') {
      start -= 1;
      end += 1;
    }
    cleaned = `${cleaned.slice(0, start)}${cleaned.slice(end)}`;
  }
  return cleaned.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
